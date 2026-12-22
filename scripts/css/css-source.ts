/**
 * The CSS reader shared by the scripts of the topic `css`. It is a module,
 * not a tool: the scripts import it, an agent never runs it.
 *
 * It does what the scripts need and no more: it blanks comments, strings and
 * unquoted url() bodies (keeping every line and column), then walks the
 * braces and reports each declaration and each block with the chain of
 * blocks around it. It does not validate CSS. A file with unbalanced braces
 * is read as far as it goes and reported through `unbalanced`.
 *
 * Laws the scripts rely on (tests/css-scripts.test.ts):
 * 1. Text inside a comment or a string never becomes a declaration, a
 *    selector or a value.
 * 2. Adding a comment between two declarations changes no declaration.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

export interface Position {
  readonly line: number;
  readonly column: number;
}

export interface Block extends Position {
  /** The text before `{`, trimmed, with blanked comments and strings. */
  readonly prelude: string;
  /** `at` for `@media ...`, `@layer x`, `@scope ...`; `rule` for a selector. */
  readonly kind: "at" | "rule";
  /** The at-rule name in lower case without `@`, or "" for a rule. */
  readonly atName: string;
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
  /** An at-rule without a block: `@layer a, b;`, `@import ...;`. */
  readonly text: string;
  readonly atName: string;
  readonly context: readonly Block[];
}

export interface Comment extends Position {
  readonly text: string;
}

export interface Sheet {
  readonly blocks: readonly (Block & { readonly context: readonly Block[] })[];
  readonly declarations: readonly Declaration[];
  readonly statements: readonly Statement[];
  readonly comments: readonly Comment[];
  /** True when a `}` had no matching `{` or a block was never closed. */
  readonly unbalanced: boolean;
}

/**
 * Comments, strings and unquoted url() bodies replaced by spaces. Line
 * breaks stay, so a position in the result is the position in the source.
 * The quotes of a string stay, so `content: ""` keeps its shape.
 */
export function blank(source: string): { readonly code: string; readonly comments: Comment[] } {
  const out: string[] = [];
  const comments: Comment[] = [];
  let line = 1;
  let column = 1;
  let index = 0;
  const push = (char: string, keep: boolean): void => {
    out.push(keep || char === "\n" ? char : " ");
    if (char === "\n") {
      line += 1;
      column = 1;
    } else column += 1;
  };
  while (index < source.length) {
    const char = source[index] ?? "";
    const next = source[index + 1] ?? "";
    if (char === "/" && next === "*") {
      const start = { line, column };
      const end = source.indexOf("*/", index + 2);
      const stop = end === -1 ? source.length : end + 2;
      comments.push({ ...start, text: source.slice(index + 2, end === -1 ? source.length : end) });
      for (let i = index; i < stop; i += 1) push(source[i] ?? "", false);
      index = stop;
      continue;
    }
    if (char === '"' || char === "'") {
      push(char, true);
      index += 1;
      while (index < source.length) {
        const inner = source[index] ?? "";
        if (inner === "\\") {
          push(inner, false);
          push(source[index + 1] ?? "", false);
          index += 2;
          continue;
        }
        if (inner === char) {
          push(inner, true);
          index += 1;
          break;
        }
        if (inner === "\n") break; // an unclosed string ends at the line, as in CSS
        push(inner, false);
        index += 1;
      }
      continue;
    }
    if (/^url\(/i.test(source.slice(index, index + 4))) {
      // Keep `url(`, blank an unquoted body; a quoted body is a string above.
      for (let i = 0; i < 4; i += 1) push(source[index + i] ?? "", true);
      index += 4;
      let probe = index;
      while (/\s/.test(source[probe] ?? "")) probe += 1;
      const first = source[probe] ?? "";
      if (first !== '"' && first !== "'") {
        while (index < source.length && source[index] !== ")") {
          push(source[index] ?? "", false);
          index += 1;
        }
      }
      continue;
    }
    push(char, true);
    index += 1;
  }
  return { code: out.join(""), comments };
}

function atNameOf(text: string): string {
  const match = /^@([\w-]+)/.exec(text);
  return match?.[1]?.toLowerCase() ?? "";
}

/** Reads a stylesheet into blocks, declarations and statements. */
export function parse(source: string): Sheet {
  const { code, comments } = blank(source);
  const blocks: (Block & { context: readonly Block[] })[] = [];
  const declarations: Declaration[] = [];
  const statements: Statement[] = [];
  const stack: Block[] = [];
  let unbalanced = false;
  let buffer = "";
  let bufferStart: Position | null = null;
  let parens = 0;
  let line = 1;
  let column = 1;

  const positionOf = (offsetInBuffer: number): Position => {
    // Walk from the start of the buffer to the first non-space character.
    let l = bufferStart?.line ?? line;
    let c = bufferStart?.column ?? column;
    for (let i = 0; i < offsetInBuffer; i += 1) {
      if (buffer[i] === "\n") {
        l += 1;
        c = 1;
      } else c += 1;
    }
    return { line: l, column: c };
  };

  const flush = (): void => {
    const lead = buffer.search(/\S/);
    if (lead === -1) return;
    const text = buffer.trim();
    const at = positionOf(lead);
    if (text.startsWith("@")) {
      statements.push({ ...at, text, atName: atNameOf(text), context: [...stack] });
      return;
    }
    const colon = text.indexOf(":");
    if (colon <= 0) return;
    const property = text.slice(0, colon).trim();
    if (!/^(--[\w-]+|-?[a-zA-Z][\w-]*)$/.test(property)) return;
    let value = text.slice(colon + 1).trim();
    const important = /!\s*important\s*$/i.test(value);
    if (important) value = value.replace(/!\s*important\s*$/i, "").trim();
    const startOffset = lead + buffer.slice(lead).indexOf(":") + 1;
    const startPos = positionOf(startOffset);
    const rawStart = offsetOf(source, startPos);
    const rawEnd = rawStart + (text.length - colon - 1);
    let rawValue = source.slice(rawStart, rawEnd).trim();
    if (important) rawValue = rawValue.replace(/!\s*important\s*$/i, "").trim();
    declarations.push({
      ...at,
      property: property.startsWith("--") ? property : property.toLowerCase(),
      value,
      rawValue,
      important,
      context: [...stack],
    });
  };

  for (let index = 0; index < code.length; index += 1) {
    const char = code[index] ?? "";
    if (char === "(") parens += 1;
    if (char === ")" && parens > 0) parens -= 1;
    if (parens === 0 && (char === "{" || char === ";" || char === "}")) {
      if (char === "{") {
        const lead = buffer.search(/\S/);
        const prelude = buffer.trim();
        const at = lead === -1 ? { line, column } : positionOf(lead);
        const block: Block = {
          ...at,
          prelude,
          kind: prelude.startsWith("@") ? "at" : "rule",
          atName: atNameOf(prelude),
        };
        blocks.push({ ...block, context: [...stack] });
        stack.push(block);
      } else if (char === ";") flush();
      else {
        flush();
        if (stack.length === 0) unbalanced = true;
        else stack.pop();
      }
      buffer = "";
      bufferStart = null;
    } else {
      if (bufferStart === null) bufferStart = { line, column };
      buffer += char;
    }
    if (char === "\n") {
      line += 1;
      column = 1;
    } else column += 1;
  }
  flush();
  if (stack.length > 0) unbalanced = true;
  return { blocks, declarations, statements, comments, unbalanced };
}

function offsetOf(source: string, position: Position): number {
  let line = 1;
  let index = 0;
  while (line < position.line && index < source.length) {
    if (source[index] === "\n") line += 1;
    index += 1;
  }
  return index + position.column - 1;
}

/** The selector a declaration applies to, nesting resolved loosely: the
 * innermost rule prelude, joined with its outer rule preludes. */
export function selectorOf(context: readonly Block[]): string {
  return context
    .filter((block) => block.kind === "rule")
    .map((block) => block.prelude)
    .join(" ");
}

/** True when any block in the chain is an at-rule whose prelude matches. */
export function inside(context: readonly Block[], atName: string, prelude?: RegExp): boolean {
  return context.some(
    (block) =>
      block.kind === "at" &&
      block.atName === atName &&
      (prelude === undefined || prelude.test(block.prelude)),
  );
}

/** Files under the given paths with one of the extensions, skipping
 * dependency, build and hidden folders. */
export function collectFiles(paths: readonly string[], extensions: readonly string[]): string[] {
  const skip = new Set(["node_modules", "dist", "build", "coverage", "out"]);
  const found: string[] = [];
  const walk = (path: string): void => {
    const stat = statSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).toSorted()) {
        if (skip.has(name) || name.startsWith(".")) continue;
        walk(join(path, name));
      }
    } else if (extensions.some((extension) => path.endsWith(extension))) found.push(path);
  };
  for (const path of paths) {
    if (!existsSync(path)) throw new Error(`${path} does not exist`);
    walk(path);
  }
  return found;
}
