/**
 * The reader of stylesheets and scripts shared by the scripts of the topic
 * `css`. It is a module, not a tool: the scripts import it, an agent never
 * runs it.
 *
 * It does what the scripts need and no more: it blanks comments, strings,
 * escaped characters and unquoted url() bodies (keeping every offset), then
 * walks the braces and reports each declaration and each block with the
 * chain of blocks around it. It does not validate CSS. A file with
 * unbalanced braces is read as far as it goes and reported through
 * `unbalanced`. A script (`readCode`) is blanked the same way: comments,
 * strings, regular expressions and JSX text are no code.
 *
 * Laws the scripts rely on (tests/css-scripts.test.ts):
 * 1. Text inside a comment or a string never becomes a declaration, a
 *    selector or a value.
 * 2. Adding a comment between two declarations changes no declaration.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";

/** Input that cannot be read: the scripts print the message and exit 2. */
export class InputError extends Error {}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface Block extends Position {
  /** Where the prelude starts in the source. */
  readonly offset: number;
  /** The text before `{`, trimmed, with blanked comments and strings. */
  readonly prelude: string;
  /** `at` for `@media ...`, `@layer x`, `@scope ...`; `rule` for a selector. */
  readonly kind: "at" | "rule";
  /** The at-rule name in lower case without `@`, or "" for a rule. */
  readonly atName: string;
  /** The blocks around this one, outermost first. */
  readonly context: readonly Block[];
}

export interface Declaration extends Position {
  /** The property in lower case; custom properties keep their case. */
  readonly property: string;
  /** The value without `!important`, trimmed. Strings are blanked. */
  readonly value: string;
  /** The value as written in the source, strings included. */
  readonly rawValue: string;
  readonly important: boolean;
  /** The blocks around the declaration, outermost first. */
  readonly context: readonly Block[];
}

export interface Statement extends Position {
  readonly offset: number;
  /** An at-rule without a block: `@layer a, b;`, `@import ...;`. */
  readonly text: string;
  readonly atName: string;
  readonly context: readonly Block[];
}

export interface Comment extends Position {
  /** The line the comment ends on; line comments on lines that follow count as one. */
  readonly endLine: number;
  readonly text: string;
}

export interface Sheet {
  readonly blocks: readonly Block[];
  readonly declarations: readonly Declaration[];
  readonly statements: readonly Statement[];
  readonly comments: readonly Comment[];
  /** True when a `}` had no matching `{` or a block was never closed. */
  readonly unbalanced: boolean;
}

/** Line and column of an offset, from a table of line starts. */
export function locator(source: string): (offset: number) => Position {
  const starts = [0];
  for (let at = source.indexOf("\n"); at !== -1; at = source.indexOf("\n", at + 1))
    starts.push(at + 1);
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if ((starts[middle] ?? 0) <= offset) low = middle;
      else high = middle - 1;
    }
    return { line: low + 1, column: offset - (starts[low] ?? 0) + 1 };
  };
}

const spaces = (text: string): string => text.replace(/[^\n]/g, " ");

// A string ends at the line, as in CSS and in JavaScript, when it is not closed.
const STRING = String.raw`"[^"\\\n]*(?:\\[\s\S][^"\\\n]*)*"?|'[^'\\\n]*(?:\\[\s\S][^'\\\n]*)*'?`;
const BLOCK_COMMENT = String.raw`\/\*[\s\S]*?(?:\*\/|$)`;

/** A string with its quotes and blanked contents. */
function blankString(text: string): string {
  const closed = text.length > 1 && text.endsWith(text[0] ?? "");
  return (
    text.slice(0, 1) + spaces(text.slice(1, closed ? -1 : undefined)) + (closed ? text[0] : "")
  );
}

/**
 * Comments, strings and unquoted url() bodies replaced by spaces, and an
 * escape (`\:`, `\31 `) by `_`, a letter of a name. Every offset stays.
 */
export function blank(source: string): { readonly code: string; readonly comments: Comment[] } {
  const comments: Comment[] = [];
  const locate = locator(source);
  const token = new RegExp(
    String.raw`${BLOCK_COMMENT}|${STRING}|(?<![\w-])url\(\s*(?!["'\s])[^)\\]*(?:\\[\s\S][^)\\]*)*|\\(?:[0-9a-f]{1,6}\s?|[^\n])`,
    "gi",
  );
  const code = source.replace(token, (text, offset: number) => {
    if (text.startsWith("/*")) {
      const inner = text.slice(2).replace(/\*\/$/, "");
      comments.push({
        ...locate(offset),
        endLine: locate(offset + text.length - 1).line,
        text: inner,
      });
      return spaces(text);
    }
    if (text.startsWith("\\")) return text.replace(/[^\n]/g, "_");
    if (/^url/i.test(text)) return text.slice(0, 4) + spaces(text.slice(4));
    return blankString(text);
  });
  return { code, comments };
}

const atNameOf = (text: string): string => /^@([\w-]+)/.exec(text)?.[1]?.toLowerCase() ?? "";

/** Reads a stylesheet into blocks, declarations and statements. */
export function parse(source: string): Sheet {
  const { code, comments } = blank(source);
  const locate = locator(source);
  const blocks: Block[] = [];
  const declarations: Declaration[] = [];
  const statements: Statement[] = [];
  let context: readonly Block[] = [];
  let unbalanced = false;
  let parens = 0;
  let start = 0;

  /** The trimmed text since the last brace or semicolon, and where it starts. */
  const pending = (end: number): { text: string; offset: number } => {
    const text = code.slice(start, end);
    const lead = text.search(/\S/);
    return { text: text.trim(), offset: lead === -1 ? end : start + lead };
  };
  const flush = (end: number): void => {
    const { text, offset } = pending(end);
    if (text === "") return;
    if (text.startsWith("@")) {
      statements.push({ ...locate(offset), offset, text, atName: atNameOf(text), context });
      return;
    }
    const colon = text.indexOf(":");
    const property = text.slice(0, colon).trim();
    if (colon <= 0 || !/^(--[^\s,;:(){}]+|-?[a-zA-Z][\w-]*)$/.test(property)) return;
    const important = /!\s*important$/i.exec(text);
    const valueEnd = important?.index ?? text.length;
    declarations.push({
      ...locate(offset),
      property: property.startsWith("--") ? property : property.toLowerCase(),
      value: text.slice(colon + 1, valueEnd).trim(),
      rawValue: source.slice(offset + colon + 1, offset + valueEnd).trim(),
      important: important !== null,
      context,
    });
  };

  for (const match of code.matchAll(/[(){};]/g)) {
    const [char] = match;
    if (char === "(") parens += 1;
    else if (char === ")") parens = Math.max(0, parens - 1);
    if (parens > 0 || char === ")") continue;
    if (char === "{") {
      const { text: prelude, offset } = pending(match.index);
      const block: Block = {
        ...locate(offset),
        offset,
        prelude,
        kind: prelude.startsWith("@") ? "at" : "rule",
        atName: atNameOf(prelude),
        context,
      };
      blocks.push(block);
      context = [...context, block];
    } else {
      flush(match.index);
      if (char === "}") {
        if (context.length === 0) unbalanced = true;
        context = context.at(-1)?.context ?? [];
      }
    }
    start = match.index + 1;
  }
  flush(code.length);
  if (context.length > 0 || parens > 0) unbalanced = true;
  return { blocks, declarations, statements, comments, unbalanced };
}

export interface Code {
  /** The source with comments, string contents, regular expressions and JSX text blanked. */
  readonly code: string;
  readonly comments: readonly Comment[];
  /** The offset of the `{` of every JSX attribute `style={...}`. */
  readonly styles: readonly number[];
  /** False when the file ends inside an element or a brace: the reader lost its place. */
  readonly complete: boolean;
}

// After one of these a `/` starts a regular expression and a `<` starts an element.
const BEFORE_VALUE =
  /(?:^|[=([{},;:?!&|+\-*%~^>]|(?<![\w$.])(?:return|typeof|case|do|else|in|of|void|await|yield|default|throw|new|delete))\s*$/;
const REGEX = /\/(?![*/])(?:[^\\/[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y;
const TAG = /<(?:(?=>)|(?!const\s)([A-Za-z_$][\w$.:-]*)(?![\w$.:-])(?!\s*(?:[,=]|extends\b)))/y;
const TYPE_ARGUMENTS = /<[^<>]*(?:<[^<>]*>[^<>]*)*>/y;
const PLAIN = /[\w$.\s]+/y;

/** Blanks a script. `jsx`: the file may hold elements (every ending but .ts). */
export function readCode(source: string, jsx: boolean): Code {
  const locate = locator(source);
  const comments: Comment[] = [];
  const styles: number[] = [];
  const token = new RegExp(String.raw`${BLOCK_COMMENT}|\/\/[^\n]*|${STRING}`, "y");
  // js: code between braces. tag: inside `<a ...>`. text: between two tags. template: `...`.
  const stack: ("js" | "tag" | "text" | "template")[] = ["js"];
  const out: string[] = [];
  let index = 0;
  let recent = ""; // the end of the output, enough to see what stands before a character
  const emit = (text: string): void => {
    out.push(text);
    index += text.length;
    if (text.trim() !== "" || !/\s$/.test(recent)) recent = (recent + text).slice(-40);
  };
  const skip = (length: number): void => emit(spaces(source.slice(index, index + length)));
  const matchAt = (pattern: RegExp): RegExpExecArray | null => {
    pattern.lastIndex = index;
    return pattern.exec(source);
  };
  let afterLineComment = false;
  const comment = (text: string): void => {
    const at = locate(index);
    const isLine = text.startsWith("//");
    const body = isLine ? text.slice(2) : text.slice(2).replace(/\*\/$/, "");
    const endLine = locate(index + text.length - 1).line;
    const before = comments.at(-1);
    const own = source.slice(index - at.column + 1, index).trim() === "";
    if (isLine && own && afterLineComment && before?.endLine === at.line - 1)
      comments[comments.length - 1] = { ...before, endLine, text: `${before.text}\n${body}` };
    else comments.push({ ...at, endLine, text: body });
    afterLineComment = isLine;
  };
  /** An element starts here, and not a comparison or the type parameters of a function type. */
  const elementStarts = (): boolean => {
    const tag = jsx && BEFORE_VALUE.test(recent) ? matchAt(TAG) : null;
    if (tag === null) return false;
    const [text, name = ""] = tag;
    return source[index + text.length] !== ">" || source.includes(`</${name}`, index);
  };

  while (index < source.length) {
    const mode = stack.at(-1);
    const char = source[index] ?? "";
    if (mode === "template") {
      if (char === "\\") skip(2);
      else if (char === "`") {
        stack.pop();
        emit(char);
      } else if (source.startsWith("${", index)) {
        stack.push("js");
        emit("${");
      } else skip(1);
      continue;
    }
    if (mode === "text") {
      if (source.startsWith("</", index)) {
        stack.pop();
        const end = source.indexOf(">", index);
        emit(source.slice(index, end === -1 ? undefined : end + 1));
      } else if (char === "<" || char === "{") {
        stack.push(char === "<" ? "tag" : "js");
        emit(char);
      } else skip(1);
      continue;
    }
    const plain = matchAt(PLAIN) ?? matchAt(token);
    if (plain !== null) {
      const [text] = plain;
      // An attribute string may span lines and knows no escapes.
      const end = mode === "tag" && /^["']/.test(text) ? source.indexOf(char, index + 1) : -1;
      if (end !== -1) emit(blankString(source.slice(index, end + 1)));
      else if (/^["']/.test(text)) emit(blankString(text));
      else if (text.startsWith("/")) {
        comment(text);
        skip(text.length);
      } else emit(text);
      continue;
    }
    if (mode === "tag") {
      const types = char === "<" ? matchAt(TYPE_ARGUMENTS) : null;
      if (types !== null) {
        skip(types[0].length);
        continue;
      }
      if (char === "{") {
        if (/\sstyle\s*=\s*$/.test(recent)) styles.push(index);
        stack.push("js");
      } else if (char === ">") {
        stack.pop();
        if (!recent.endsWith("/")) stack.push("text");
      }
    } else if (char === "{") stack.push("js");
    else if (char === "}" && stack.length > 1) stack.pop();
    else if (char === "`") stack.push("template");
    else if (char === "<" && elementStarts()) stack.push("tag");
    else if (char === "/" && BEFORE_VALUE.test(recent)) {
      const regex = matchAt(REGEX);
      if (regex !== null) {
        // A digit stands for it: a `/` after it divides.
        emit(`0${spaces(regex[0].slice(1))}`);
        continue;
      }
    }
    emit(char);
  }
  return { code: out.join(""), comments, styles, complete: stack.length === 1 };
}

/** True when any block in the chain is an at-rule whose prelude matches. */
export function inside(context: readonly Block[], atName: string, prelude?: RegExp): boolean {
  return context.some(
    (block) => block.atName === atName && (prelude === undefined || prelude.test(block.prelude)),
  );
}

/** Splits at a separator outside parentheses; empty parts are left out. */
export function splitTop(text: string, separator: RegExp): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const match of text.matchAll(new RegExp(`[()]|${separator.source}`, "gi"))) {
    if (match[0] === "(") depth += 1;
    else if (match[0] === ")") depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      parts.push(text.slice(start, match.index).trim());
      start = match.index + match[0].length;
    }
  }
  parts.push(text.slice(start).trim());
  return parts.filter((part) => part !== "");
}

/** Files under the given paths with one of the extensions, each once,
 * skipping dependency, build and hidden folders. */
export function collectFiles(paths: readonly string[], extensions: readonly string[]): string[] {
  const skip = new Set(["node_modules", "dist", "build", "coverage", "out"]);
  const seen = new Set<string>();
  const found: string[] = [];
  const walk = (path: string): void => {
    const real = realpathSync(path);
    if (seen.has(real)) return;
    seen.add(real);
    if (statSync(path).isDirectory()) {
      for (const name of readdirSync(path).toSorted()) {
        if (skip.has(name) || name.startsWith(".")) continue;
        walk(join(path, name));
      }
    } else if (extensions.some((extension) => path.endsWith(extension))) found.push(path);
  };
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    try {
      walk(path);
    } catch (error) {
      throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
    }
  }
  return found;
}

export function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}
