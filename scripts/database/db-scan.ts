#!/usr/bin/env bun
/**
 * Scans the TypeScript source of a project for breaks of the rules of the
 * topic database: SQL built from strings, an async callback in a
 * synchronous SQLite transaction, values inside a CHECK, float money,
 * Postgres timestamps without a time zone, queries in loops, OFFSET pages,
 * migrations at import, a domain that imports the database, `drizzle-kit
 * push` in package scripts and SQLite without its pragmas.
 *
 *   bun db-scan.ts [<dir> | --root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/database/scan-rules.json (next to this
 * script in the skill), every .ts, .tsx, .mts, .cts, .js and .mjs file
 * under the root (node_modules, dist, build, coverage, out and hidden
 * folders are skipped) and the package.json of the root.
 *
 * Statements (the contract):
 *   1. Comments and regular expression literals never change what is
 *      reported. JSX text is not parsed: only the text before a closing tag
 *      is known as text. The text of string and template literals is read only by
 *      a rule marked `"reads": "strings"` (a column name, a module name);
 *      the code inside `${ }` of a template literal is always code.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules.
 *   3. SQL built from strings, float money and queries in loops are not
 *      reported in test files and their helpers (*.test.*, *.spec.*, folders
 *      test, tests, e2e, __tests__, __mocks__). A statement whose only
 *      substitutions are constants (`${TABLE_NAME}`) or calls of a function
 *      that quotes an identifier (`${quoteIdentifier(name)}`) is not reported.
 *      A rule with `names` reports a substitution in the place of a name (a table,
 *      a column, a sort order, a PRAGMA), which cannot be a parameter, under the
 *      rule it names there, and not at all when the name comes from literals
 *      in the same file: a constant, a loop over a constant list, a field or a key
 *      of a constant object that nothing changes. A substitution in any other
 *      place, or inside quotes of SQL text, stays a finding of the rule itself, also
 *      beside a name. `$${n}`, the number of a parameter, is no value.
 *   4. A loop whose query names the item as its table (`for (const table of
 *      tables) db.delete(table)`) is no N+1 and is not reported. A loop over chunks or batches (`i += CHUNK_SIZE`, `const batch of`) is
 *      not reported as a query in a loop, and a query in two nested loops is
 *      reported once. A rule marked `"perFile"` gives one finding per file
 *      with the number of places.
 *   5. No source file under the root is an input error, never a pass. What is
 *      not read is listed as `not read` (`notRead` with --json): a linked
 *      folder, and the rest of a file after a comment or template that does
 *      not close.
 *
 * A finding is a question to answer, not a verdict: the scan reads text
 * with patterns and cannot see types. Read the reference a finding names.
 * A value that is built elsewhere and passed in by name is not seen, nor is a
 * statement built in a file that gets its client from another module of the
 * project and imports no database package itself. It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source file, a source
 *      file, package.json or rule list that cannot be read)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { isTestFile } from "../architecture/source.ts";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "call" | "line" | "loop" | "project" | "name";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly callee?: string;
  readonly pattern?: string;
  readonly pathPattern?: string;
  readonly forbid?: readonly string[];
  readonly requireAll?: readonly string[];
  readonly onlyIfImports?: readonly string[];
  /** "strings": the rule reads the text of string literals too (a column name, a module name). */
  readonly reads?: "code" | "strings";
  /** The first argument is a column name; when it is missing, the key before the call stands in. */
  readonly named?: boolean;
  /** Paths that the rule leaves out. */
  readonly exceptPath?: string;
  /** False: test files and their helpers are left out. */
  readonly tests?: boolean;
  /** The rule for a substitution that stands in the place of a name and not of a value. */
  readonly names?: string;
  /** One finding per file, with the number of places. */
  readonly perFile?: boolean;
}

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface SourceFile {
  readonly shown: string;
  /** Comments, string text and regex literals blanked; template `${ }` kept. Lines kept. */
  readonly code: string;
  /** Only comments and regex literals blanked. */
  readonly withStrings: string;
  readonly imports: ReadonlySet<string>;
}

class InputError extends Error {}

const USAGE = `Usage: bun db-scan.ts [<dir>] [options]

Scans a project for breaks of the rules of the topic database. Changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  another rule list (default: assets/database/scan-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, db-scan.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const options = {
    root: process.cwd(),
    rules: join(import.meta.dir, "../../assets/database/scan-rules.json"),
    strict: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--root") options.root = resolve(value());
    else if (arg === "--rules") options.rules = resolve(value());
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  options.root = onlyFolder(argv, folders) ?? options.root;
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isStringList = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { id, severity, kind, message, fix, reference } = value;
  const optionalString = (key: string) =>
    value[key] === undefined || typeof value[key] === "string";
  const optionalFlag = (key: string) => value[key] === undefined || typeof value[key] === "boolean";
  const optionalList = (key: string) => value[key] === undefined || isStringList(value[key]);
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    ["call", "line", "loop", "project", "name"].includes(String(kind)) &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    optionalString("callee") &&
    optionalString("pattern") &&
    optionalString("pathPattern") &&
    optionalList("forbid") &&
    optionalList("requireAll") &&
    optionalList("onlyIfImports") &&
    optionalString("exceptPath") &&
    optionalString("names") &&
    optionalFlag("named") &&
    optionalFlag("tests") &&
    optionalFlag("perFile") &&
    (value["reads"] === undefined || value["reads"] === "code" || value["reads"] === "strings")
  );
}

function loadRules(file: string): Rule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rule list ${file}: ${String(error)}`);
  }
  const rules = isRecord(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(rules) || rules.length === 0) throw new InputError(`${file}: no "rules" list`);
  return rules.map((rule: unknown) => {
    if (!isRule(rule))
      throw new InputError(`${file}: malformed rule ${JSON.stringify(rule).slice(0, 80)}`);
    const { callee, pattern, pathPattern, exceptPath, forbid = [], requireAll = [] } = rule;
    for (const source of [callee, pattern, pathPattern, exceptPath, ...forbid, ...requireAll]) {
      try {
        if (source !== undefined) RegExp(source);
      } catch (error) {
        throw new InputError(`${file}: rule ${rule.id}: ${String(error)}`);
      }
    }
    return rule;
  });
}

/**
 * Blanks what is not code, keeping every line break and position:
 * comments, the text of string and template literals, regex literals. The
 * expressions inside `${ }` stay code, and the backticks and `${` `}` stay,
 * so a rule can still see that a template has a substitution. `unclosed`
 * gets the position of a comment or template that hides the rest of the text.
 */
export function blank(
  text: string,
  keepStrings = false,
  unclosed: (index: number) => void = () => undefined,
): string {
  const out = text.split("");
  const hide = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const hideText = (from: number, to: number) => {
    if (!keepStrings) hide(from, to);
  };
  // A stack of open template literals and the brace depth inside each `${ }`.
  const templates: number[] = [];
  let lastTemplate = 0;
  // For each open "(": whether it is the head of a statement, so a regex may follow its ")".
  const heads: boolean[] = [];
  let i = 0;
  let previous = "";
  const regexMayStart = () =>
    previous === "" ||
    /[(,=:[!&|?{};+\-*%<>~^]$/.test(previous) ||
    /\b(return|typeof|case|do|else|in|of|void|yield|await)$/.test(previous);

  const scanTemplateText = (): void => {
    // At the character after ` or after the } that closes a substitution.
    while (i < text.length) {
      const ch = text[i];
      if (ch === "\\") {
        hideText(i, i + 2);
        i += 2;
      } else if (ch === "`") {
        i++;
        templates.pop();
        previous = "`";
        return;
      } else if (ch === "$" && text[i + 1] === "{") {
        i += 2;
        templates[templates.length - 1] = 1;
        previous = "{";
        return;
      } else {
        hideText(i, i + 1);
        i++;
      }
    }
  };

  while (i < text.length) {
    const ch = text[i]!;
    const next = text[i + 1];
    if (ch === "/" && next === "/") {
      const end = text.indexOf("\n", i);
      const stop = end === -1 ? text.length : end;
      hide(i, stop);
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) unclosed(i);
      const stop = end === -1 ? text.length : end + 2;
      hide(i, stop);
      i = stop;
    } else if (ch === '"' || ch === "'") {
      let j = i + 1;
      while (j < text.length && text[j] !== ch && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
      hideText(i + 1, j);
      i = j + 1;
      previous = ch;
    } else if (ch === "`") {
      templates.push(0);
      lastTemplate = i;
      i++;
      scanTemplateText();
    } else if (ch === "/" && regexMayStart()) {
      let j = i + 1;
      let inClass = false;
      while (j < text.length && text[j] !== "\n") {
        if (text[j] === "\\") j += 2;
        else {
          if (text[j] === "[") inClass = true;
          else if (text[j] === "]") inClass = false;
          else if (text[j] === "/" && !inClass) break;
          j++;
        }
      }
      hide(i + 1, j);
      i = j + 1;
      while (i < text.length && /[a-z]/i.test(text[i]!)) i++;
      previous = "/";
    } else if (templates.length > 0 && (ch === "{" || ch === "}")) {
      const depth = templates[templates.length - 1]!;
      i++;
      if (ch === "{") {
        templates[templates.length - 1] = depth + 1;
        previous = "{";
      } else if (depth <= 1) {
        templates[templates.length - 1] = 0;
        scanTemplateText();
      } else {
        templates[templates.length - 1] = depth - 1;
        previous = "}";
      }
    } else {
      if (!/\s/.test(ch)) {
        const word = /^[\w$]+/.exec(text.slice(i, i + 40));
        if (word !== null) {
          previous = word[0];
          i += word[0].length;
          continue;
        }
        if (ch === "(") heads.push(/^(if|while|for|with)$/.test(previous));
        previous = ch === ")" && heads.pop() === true ? ";" : ch;
      }
      i++;
    }
  }
  if (templates.length > 0) unclosed(lastTemplate);
  return out.join("");
}

/** The text of an element before its closing tag, without the characters that open a literal. */
const plainJsxText = (text: string): string =>
  text.replaceAll(/(?<=[^=]>)[^<>{}]*(?=<\/)|(?<=\})[^<>{};=\n]*(?=<\/)/g, (part) =>
    part.replaceAll(/["'`/]/g, " "),
  );

/** Runs a read; a file or folder that cannot be read is an input error. */
function reading<T>(path: string, read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${String(error)}`);
  }
}

function listFiles(root: string, notRead: string[]): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of reading(dir, () => readdirSync(dir, { withFileTypes: true }))) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      const linked = entry.isSymbolicLink() && statSync(path, { throwIfNoEntry: false });
      if (linked === undefined || (linked !== false && linked.isDirectory()))
        notRead.push(`${relative(root, path)} (symbolic link)`);
      else if (entry.isDirectory()) walk(path);
      else if (CODE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
    }
  };
  walk(root);
  return found.toSorted();
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split("\n").length;

/** The text of the arguments of the call whose "(" is at `open`, or undefined if unclosed. */
function argumentsText(code: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return code.slice(open + 1, i);
    }
  }
  return undefined;
}

/** Code after a line break that goes on with the expression before it. */
const GOES_ON = /^\s*(?:[.?:,)\]}*/%&|^<>=+-]|(?:in|of|instanceof|as|satisfies)\b)/;
/** Code before a line break that is not complete. */
const IS_OPEN = /(?:[=(,:?.*/%&|^<+[{-]|=>|\b(?:return|await|new|typeof|void|in|of|else))\s*$/;

/**
 * The index after the block, statement or expression that follows position
 * `from` (a loop body). An expression ends at a semicolon, at a comma or a
 * closing bracket of its own level, or at the line break that ends the statement.
 */
function bodyEnd(code: string, from: number): number {
  let i = from;
  while (i < code.length && /\s/.test(code[i]!)) i++;
  if (code[i] !== "{") {
    for (let depth = 0, at = i; at < code.length; at++) {
      const ch = code[at]!;
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch) && depth-- === 0) return at;
      else if (depth === 0 && (ch === ";" || ch === ",")) return at;
      else if (
        depth === 0 &&
        ch === "\n" &&
        !IS_OPEN.test(code.slice(Math.max(i, at - 40), at)) &&
        !GOES_ON.test(code.slice(at, at + 400))
      )
        return at;
    }
    return code.length;
  }
  let depth = 0;
  for (; i < code.length; i++) {
    if (code[i] === "{") depth++;
    else if (code[i] === "}" && --depth === 0) return i;
  }
  return code.length;
}

function importsOf(code: string, raw: string): Set<string> {
  const modules = new Set<string>();
  // Module names are string text, blanked in `code`: read them from the raw text at the same places.
  for (const match of code.matchAll(/\b(?:from|import)\s*\(?\s*(["'])/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf(match[1]!, start);
    if (end > start) modules.add(raw.slice(start, end));
  }
  return modules;
}

/** The names that stand before a column function: `import * as p`, `pgTable("t", (t) => ...)`. */
const builderNames = (code: string): string =>
  [...code.matchAll(/\*\s*as\s+([\w$]+)|Table\w*\s*\([^()]*,\s*\(?\s*([\w$]+)\s*\)?\s*=>/g)]
    .map((match) => (match[1] ?? match[2] ?? "").replaceAll("$", "\\$"))
    .join("|");

/** A substitution that cannot carry a value from outside: a constant, or a quoted identifier. */
const SAFE_PART =
  /\$\{\s*(?:[A-Z][A-Z\d_]*|(?:[\w$]+\.)*(?:quote|escape)_?Ident\w*\([^(){}]*\))\s*\}/g;
// Names from literals ---------------------------------------------------------

/** Where a name gets its value: the text it covers and the expression, if there is one to read. */
interface Binding {
  readonly from: number;
  readonly to: number;
  /** The place of the value, or of the list whose items it takes. Undefined: not readable. */
  readonly value?: readonly [from: number, to: number];
}

const wordOf = (name: string): string => `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`;

/** The index of the bracket that closes the one at `open`. */
const closing = (code: string, open: number): number | undefined => {
  const inside = argumentsText(code, open);
  return inside === undefined ? undefined : open + inside.length + 1;
};

/** The place of the expression before `end`: a name, a call of Object, a list in brackets. */
function listBefore(code: string, end: number): readonly [number, number] | undefined {
  const last = code.slice(0, end).trimEnd().length;
  if (!/[)\]]/.test(code[last - 1] ?? "")) {
    const name = /[\w$]+(?:\s*\.\s*[\w$]+)*$/.exec(code.slice(Math.max(0, last - 200), last))?.[0];
    return name === undefined ? undefined : [last - name.length, last];
  }
  let depth = 0;
  for (let i = last - 1; i >= 0; i--) {
    if (/[)\]}]/.test(code[i]!)) depth++;
    else if (/[([{]/.test(code[i]!) && --depth === 0) {
      const callee = /\bObject\s*\.\s*\w+\s*$/.exec(code.slice(Math.max(0, i - 80), i))?.[0];
      return [i - (callee?.length ?? 0), last];
    }
  }
  return undefined;
}

/** Every place in the code that gives the name a value. */
function bindingsOf(code: string, name: string): Binding[] {
  const found: Binding[] = [];
  const word = wordOf(name);
  const blockAround = (index: number): readonly [number, number] => {
    let depth = 0;
    for (let i = index - 1; i >= 0; i--) {
      if (code[i] === "}") depth++;
      else if (code[i] === "{" && depth-- === 0) return [i, closing(code, i) ?? code.length];
    }
    return [0, code.length];
  };
  for (const match of code.matchAll(/\b(const|let|var)\s+(?=([\w$]+|[[{]))/g)) {
    const at = match.index + match[0].length;
    const isPattern = /[[{]/.test(match[2]!);
    const end = isPattern ? (closing(code, at) ?? at) + 1 : at + match[2]!.length;
    if (!new RegExp(isPattern ? word : `^${word}$`).test(code.slice(at, end))) continue;
    const head = /\bfor\s*(?:await\s*)?\(\s*$/.exec(code.slice(0, match.index));
    if (head !== null) {
      const open = code.lastIndexOf("(", match.index);
      const close = closing(code, open) ?? open;
      const of = /^\s*of\s+/.exec(code.slice(end, close));
      const value =
        of === null || match[1] !== "const" ? undefined : ([end + of[0].length, close] as const);
      found.push({ from: open, to: bodyEnd(code, close + 1), ...(value && { value }) });
      continue;
    }
    const [from, to] = blockAround(match.index);
    const equals = /^\s*(?::[^=;]*)?=(?![=>])\s*/.exec(code.slice(end, end + 400));
    const start = end + (equals?.[0].length ?? 0);
    const isRead = match[1] === "const" && equals !== null;
    found.push({ from, to, ...(isRead && { value: [start, bodyEndOf(code, start)] as const }) });
  }
  // Parameters: `(name) =>`, `function f(name) {`, `name =>`. The first one of a callback takes the items of its list.
  for (const { index } of code.matchAll(new RegExp(word, "g"))) {
    const isLone = /^\s*=>/.test(code.slice(index + name.length, index + name.length + 40));
    let depth = 0;
    for (let open = index - 1; open >= 0; open--) {
      if (/[)\]}]/.test(code[open]!)) depth++;
      else if (/[[{(]/.test(code[open]!) && depth-- === 0) {
        depth = 0;
        if (code[open] !== "(") continue;
        const close = closing(code, open) ?? code.length;
        const after = /^\s*(?::[^;={}]*)?(?:=>\s*|(?=\{))/.exec(code.slice(close + 1, close + 400));
        const before = code.slice(Math.max(0, open - 200), open);
        if (!isLone && (after === null || /\b(?:if|while|switch|for|with)\s*$/.test(before))) {
          // A bracket of an expression: the parameters may stand further out.
          if (/\{/.test(code.slice(open, index))) break;
          continue;
        }
        const callback = isLone ? open : code.slice(0, open).search(/\(\s*(?:async\s*)?$/);
        const isFirst = !/,/.test(code.slice(open + 1, index).replace(/^\s*[[{][^\]}]*$/, ""));
        const method = /\.\s*(?:forEach|map|flatMap|filter|some|every)\s*$/.exec(
          callback === -1 ? "" : code.slice(0, callback),
        );
        const value = method === null || !isFirst ? undefined : listBefore(code, method.index);
        const from = isLone ? index : open;
        const arrow = isLone ? code.indexOf("=>", index) + 2 : close + 1 + (after?.[0].length ?? 0);
        found.push({ from, to: bodyEnd(code, arrow), ...(value && { value }) });
        break;
      }
    }
  }
  return found;
}

/** The end of the value of a declaration that begins at `start`. */
const bodyEndOf = (code: string, start: number): number => {
  if (code[start] !== "{") return bodyEnd(code, start);
  const close = closing(code, start) ?? code.length;
  return /^\s*(?:as|satisfies)\b/.test(code.slice(close + 1, close + 40))
    ? bodyEnd(code, close + 1)
    : close + 1;
};

/** Something in the file gives the name another value, or changes the object or the list behind it. */
const isChanged = (code: string, name: string): boolean =>
  new RegExp(`(?<!\\b(?:const|let|var)\\s+)${wordOf(name)}\\s*=(?![=>])`).test(code) ||
  new RegExp(
    `${wordOf(name)}\\s*(?:\\.\\s*(?:push|unshift|splice|fill|copyWithin)\\s*\\(|(?:\\.\\s*[\\w$]+|\\[[^\\]]*\\])+\\s*(?:[-+*/|&?]{0,2}=)(?![=>]))|\\bObject\\s*\\.\\s*assign\\s*\\(\\s*${wordOf(name)}`,
  ).test(code);

/**
 * Whether the expression at a place can only be a text (or a list or an object of texts) that is
 * written out in this file. `code` has the text of strings blanked: a quote pair is a literal.
 */
function isLiteral(code: string, from: number, to: number, seen: readonly string[] = []): boolean {
  let start = from;
  let end = to;
  for (;;) {
    while (start < end && /\s/.test(code[start]!)) start++;
    while (end > start && /[\s;!]/.test(code[end - 1]!)) end--;
    const cast = /\s(?:as|satisfies)\s+[\w$.<>[\]|,\s]+$/.exec(code.slice(start, end));
    if (cast !== null) end = start + cast.index;
    else if (code[start] === "(" && closing(code, start) === end - 1) {
      start++;
      end--;
    } else break;
  }
  const text = code.slice(start, end);
  // Literals alone, also as items and fields: what is left holds no name and no substitution.
  const rest = text
    .replaceAll(/(["'`])\s*\1/g, "0")
    .replaceAll(/(?<=[{,]\s*)[\w$]+(?=\s*:)/g, "")
    .replaceAll(/\b(?:\d[\w.]*|true|false|null|undefined|as\s+const)\b/g, "");
  if (text !== "" && /^[\s,:[\]{}]*$/.test(rest)) return true;
  const { index: question = -1 } = /(?<!\?)\?(?![?.])/.exec(text) ?? {};
  if (question !== -1) {
    let depth = 0;
    for (let i = question + 1; i < text.length; i++) {
      if (/[([{?]/.test(text[i]!)) depth++;
      else if (/[)\]}]/.test(text[i]!)) depth--;
      else if (text[i] === ":" && depth-- === 0)
        return (
          isLiteral(code, start + question + 1, start + i, seen) &&
          isLiteral(code, start + i + 1, end, seen)
        );
    }
    return false;
  }
  const listed = /^Object\s*\.\s*(?:keys|values|entries|freeze)\s*\(/.exec(text);
  if (listed !== null && closing(code, start + listed[0].length - 1) === end - 1)
    return isLiteral(code, start + listed[0].length, end - 1, seen);
  // `name`, `spec.table`, `COLUMNS[sort]`: what a literal object holds is a literal.
  const name = /^([\w$]+)(?:\s*[?!]?\.\s*[\w$]+|\s*!?(?:\?\.)?\[[^[\]]*\])*$/.exec(text)?.[1];
  if (name === undefined || seen.includes(name) || isChanged(code, name)) return false;
  const nearest = bindingsOf(code, name)
    .filter((it) => it.from <= start && start <= it.to)
    .toSorted((a, b) => a.to - a.from - (b.to - b.from))[0];
  if (nearest?.value === undefined) return false;
  return isLiteral(code, nearest.value[0], nearest.value[1], [...seen, name]);
}

// The place of a substitution ---------------------------------------------------

/** Stands for a substitution in the text of a statement. */
const HOLE = "\uE000";
const CLAUSE =
  /\b(?:SELECT|FROM|WHERE|SET|VALUES|HAVING|LIMIT|OFFSET|FETCH|ORDER\s+BY|GROUP\s+BY|PARTITION\s+BY|ON|USING|RETURNING|JOIN)\b/gi;
/** A comparison with something that is no column: what stands before it is one. */
const COMPARED = new RegExp(
  String.raw`^\s*(?:=|<>|!=|<=?|>=?|~\*?|(?:NOT\s+)?(?:IN|I?LIKE|BETWEEN)\b|IS\b)\s*(?:(?:ANY|ALL|SOME)\s*)?\(?\s*(?:[$?:@'\d${HOLE}]|NOT\b|NULL\b|TRUE\b|FALSE\b|DISTINCT\b|SELECT\b|\w+\(\s*[)$?:@${HOLE}])`,
  "i",
);
const BEFORE_NAME = new RegExp(
  String.raw`(?:(?<!\bDISTINCT\s+)\bFROM|\b(?:JOIN|INTO|(?<!FOR\s+)UPDATE|TABLE|VIEW|INDEX|TRIGGER|COLUMN|SCHEMA|REFERENCES|TRUNCATE|VACUUM|ANALYZE|REINDEX|SAVEPOINT|RELEASE|COLLATE|CALL|LISTEN|UNLISTEN|NOTIFY|ONLY|RETURNING|(?:ORDER|GROUP|PARTITION)\s+BY|IF\s+(?:NOT\s+)?EXISTS|ROLLBACK\s+TO|SEARCH_PATH\s+TO))\s*$`,
  "i",
);

/** Whether a substitution between the two texts of a statement is a name, which no parameter can be. */
function isNamePlace(textBefore: string, textAfter: string): boolean {
  let quote = "";
  let before = "";
  for (const ch of textBefore) {
    if (quote === "") {
      if (/["'`]/.test(ch)) quote = ch;
      before += ch;
    } else if (ch === quote) {
      quote = "";
      before += ch;
    }
  }
  if (quote !== "") return quote !== "'";
  if (/^\s*PRAGMA\b/i.test(before)) return true;
  // A part of a name: `log_${year}`, `t.${column}`, `${table}.id`.
  if (/(?:[\w"`]|\uE000)\s*\.\s*$/.test(before) && !/\d\.$/.test(before)) return true;
  if (/^\.\s*[A-Za-z_"*\uE000]/.test(textAfter)) return true;
  before = before.replace(/[A-Za-z_][\w\uE000]*$/, (word) =>
    /\s/.test(textBefore.at(-1) ?? " ") ? word : "",
  );
  const after = textAfter.replace(/^[\w\uE000]+/, "");

  let open = -1;
  let inner = "";
  for (let i = before.length - 1, depth = 0; i >= 0; i--) {
    if (before[i] === ")") depth++;
    else if (before[i] === "(" && depth-- === 0) {
      open = i;
      break;
    }
    if (depth === 0 && before[i] !== "(") inner = before[i] + inner;
  }
  const head = open === -1 ? "" : before.slice(0, open);
  if (/\b(?:extract|substring|trim|overlay|position)\s*$/i.test(head)) return false;
  if (BEFORE_NAME.test(before)) return true;
  const isDefinition = /^\s*(?:CREATE|ALTER|DROP|TRUNCATE|REINDEX|VACUUM|ANALYZE|GRANT|REVOKE)\b/i;
  // No statement that defines something takes a parameter for a name; a default is a value.
  if (isDefinition.test(before) && !/\bSELECT\b/i.test(before))
    return !/(?:\bDEFAULT|\bVALUES|\bIN|\bLIKE|\b(?:THEN|ELSE|WHEN)|[=<>+*/|-])\s*\(?\s*$/i.test(
      before,
    );
  if (inner.trim() === "" || /^\s*[^()]*,\s*$/.test(inner)) {
    if (/\b(?:INTO\s+[\w".`\uE000]+|ON\s+CONFLICT|USING)\s*$/i.test(head) && !CLAUSE_IN(inner))
      return true;
  }
  if (/^\s*(?:DISTINCT\s+)?$/i.test(inner)) {
    if (/\b(?:count|sum|min|max|avg)\s*$/i.test(head)) return true;
    if (/\w\s*$/.test(head) && !CONDITION.test(head) && COMPARED.test(after.replace(/^\s*\)/, "")))
      return !/\b(?:IN|VALUES|ANY|ALL|SOME)\s*$/i.test(head);
  }
  const clause =
    [...inner.matchAll(CLAUSE)].at(-1)?.[0].toUpperCase().replaceAll(/\s+/g, " ") ?? "";
  if (clause.endsWith(" BY"))
    return !/(?:[=<>+*/|-]|\b(?:WHEN|THEN|ELSE|CASE|IN|LIKE|AND|OR))\s*$/i.test(inner);
  if (/^(?:FROM|RETURNING)$/.test(clause) && /,\s*$/.test(inner)) return true;
  if (clause === "SELECT" && /(?:\bSELECT|\bDISTINCT|\bALL|,)\s*$/i.test(inner))
    return /^\s*(?:,|FROM\b|AS\b)/i.test(after) && /\bFROM\b/i.test(after);
  if (/\bWITH(?:\s+RECURSIVE)?\s*$/i.test(before)) return true;
  const mayCompare =
    CONDITION.test(inner) ||
    (clause === "SET" && /(?:\bSET|,)\s*$/i.test(inner)) ||
    (inner.trim() === "" && CONDITION.test(head));
  return mayCompare && COMPARED.test(after);
}
const CONDITION = /\b(?:WHERE|AND|OR|NOT|ON|HAVING|WHEN)\s*$/i;
const CLAUSE_IN = (text: string): boolean => text.search(CLAUSE) !== -1;

interface Part {
  /** The text of a literal, or undefined for a substitution. */
  readonly text?: string;
  readonly from: number;
  readonly to: number;
}

/** The first argument from `from` as texts and substitutions; undefined when it is something else. */
function partsOf(file: SourceFile, from: number, limit: number): Part[] | undefined {
  const { code, withStrings } = file;
  const parts: Part[] = [];
  const operand = (start: number, end: number): boolean => {
    let a = start;
    let b = end;
    while (a < b && /\s/.test(code[a]!)) a++;
    while (b > a && /\s/.test(code[b - 1]!)) b--;
    if (a === b) return false;
    if (/["']/.test(code[a]!)) {
      if (code.indexOf(code[a]!, a + 1) !== b - 1) return false;
      parts.push({ text: withStrings.slice(a + 1, b - 1), from: a, to: b });
    } else if (code[a] === "`") {
      let text = a + 1;
      for (let i = a + 1; i < b; i++) {
        if (code[i] === "`") {
          if (i !== b - 1) return false;
          parts.push({ text: withStrings.slice(text, i), from: text, to: i });
        } else if (code.startsWith("${", i)) {
          const close = closing(code, i + 1);
          if (close === undefined) return false;
          parts.push({ text: withStrings.slice(text, i), from: text, to: i });
          parts.push({ from: i + 2, to: close });
          i = close;
          text = close + 1;
        }
      }
    } else parts.push({ from: a, to: b });
    return true;
  };
  let start = from;
  for (let i = from, depth = 0; i <= limit; i++) {
    const ch = code[i]!;
    if (i === limit || (depth === 0 && (ch === "," || ch === "+"))) {
      if (!operand(start, i)) return undefined;
      if (ch !== "+") break;
      start = i + 1;
    } else if (/[([{]/.test(ch)) depth++;
    else if (/[)\]}]/.test(ch)) depth--;
    else if (ch === "`") {
      // Over a whole template, whose text may hold a plus.
      let end = i + 1;
      while (end < limit && code[end] !== "`")
        end = code.startsWith("${", end) ? (closing(code, end + 1) ?? limit) + 1 : end + 1;
      i = end;
    }
  }
  return parts;
}

/** A list of `?`, as long as the values: `ids.map(() => "?").join(", ")`. */
const PLACEHOLDERS =
  /^\s*[^;"'`]*\.\s*(?:map\s*\(\s*\(?[\w\s,]*\)?\s*=>|fill\s*\()\s*(["'`])\?\1\s*\)\s*\.\s*join\s*\(\s*(["'`])[\s,]*\2\s*\)\s*$/;

const textOf = (parts: readonly Part[]): string => parts.map((part) => part.text ?? HOLE).join("");

/** What the substitutions of a built statement are: at least one value, at least one open name. */
function substitutionsOf(
  file: SourceFile,
  from: number,
  limit: number,
): { readonly value: boolean; readonly name: boolean } {
  const parts = partsOf(file, from, limit);
  if (parts === undefined) return { value: true, name: false };
  let value = false;
  let name = false;
  for (const [i, part] of parts.entries()) {
    if (part.text !== undefined) continue;
    const written = file.withStrings.slice(part.from, part.to);
    if (new RegExp(`^${SAFE_PART.source}$`).test(`\${${written}}`)) continue;
    const before = textOf(parts.slice(0, i));
    // `$${values.length}` numbers a parameter.
    if (before.endsWith("$") && /^[\w$.\s+*-]+$/.test(written)) continue;
    if (PLACEHOLDERS.test(written) || PLACEHOLDERS.test(constantText(file, written, part.from)))
      continue;
    if (!isNamePlace(before, textOf(parts.slice(i + 1)))) value = true;
    else if (!isLiteral(file.code, part.from, part.to)) name = true;
  }
  return { value, name };
}

/** The text of the constant with this name, or nothing. */
function constantText({ code, withStrings }: SourceFile, written: string, at: number): string {
  if (!/^\s*[\w$]+\s*$/.test(written)) return "";
  const [nearest] = bindingsOf(code, written.trim())
    .filter((it) => it.from <= at && at <= it.to)
    .toSorted((a, b) => a.to - a.from - (b.to - b.from));
  return nearest?.value === undefined ? "" : withStrings.slice(...nearest.value);
}

/** The names that the head of a loop or a callback gives to the item. */
function itemNames(head: string): string[] {
  const bound =
    /\b(?:const|let|var)\s+([\w$]+|[[{][^\]}]*[\]}])\s*(?:of|in)\b/.exec(head)?.[1] ??
    /(?:\(\s*(?:async\s*)?\(?|\basync\s+)\s*([\w$]+|[[{][^\]}]*[\]}])[^(]*$/.exec(head)?.[1] ??
    "";
  return [...bound.matchAll(/([\w$]+)\s*(?=[,}\]=]|$)/g)].map(([, name = ""]) => name);
}

/** Whether the query uses the item of the loop as its table. */
function isPerTable(query: string, names: readonly string[]): boolean {
  if (names.length === 0) return false;
  const item = `(?:${names.map((name) => name.replaceAll("$", "\\$")).join("|")})(?:\\s*[?!]?\\.\\s*[\\w$]+)*`;
  const table = /\.\s*(?:from|insert|update|delete)\s*\(\s*([^(),]*)/.exec(query)?.[1];
  if (table !== undefined && table.trim() !== "")
    return new RegExp(`^${item}(?:\\s+as\\s[^]*)?\\s*$`).test(table);
  return new RegExp(
    `\\.\\s*query\\s*\\[\\s*${item}|\\b(?:FROM|INTO|UPDATE|TABLE|JOIN|TRUNCATE|EXISTS)\\s+["\`\\\\]*\\$\\{\\s*(?:[\\w$.]+\\(\\s*)?${item}\\s*\\)?\\s*\\}`,
    "i",
  ).test(query);
}

/** The head of a loop that sends its items in groups. */
const IN_CHUNKS = /\+=\s*[\w$.]*(?:chunk|batch|size|limit)|(?:chunk|batch)\s+of\b/i;

function checkFile(file: SourceFile, rules: readonly Rule[], findings: Finding[]): void {
  const isTest = isTestFile(file.shown.replaceAll("\\", "/"));
  const places = new Map<Rule, number[]>();
  const report = (rule: Rule, line: number) =>
    places.set(rule, [...(places.get(rule) ?? []), line]);
  const imported = (prefixes: readonly string[]) =>
    [...file.imports].some((name) =>
      prefixes.some((prefix) => name === prefix || name.startsWith(`${prefix}/`)),
    );

  for (const rule of rules) {
    const code = rule.reads === "strings" ? file.withStrings : file.code;
    if (rule.onlyIfImports !== undefined && !imported(rule.onlyIfImports)) continue;
    if (isTest && rule.tests === false) continue;
    if (rule.exceptPath !== undefined && new RegExp(rule.exceptPath).test(file.shown)) continue;
    if (rule.pathPattern !== undefined && !new RegExp(rule.pathPattern).test(file.shown)) continue;
    if (rule.kind === "line" && rule.pattern !== undefined) {
      // Over the whole text: a formatter breaks a statement over several lines.
      for (const match of code.matchAll(new RegExp(rule.pattern, "gm"))) {
        const start = match.index + match[0].search(/\S/);
        if (file.code[start] === code[start]) report(rule, lineOf(code, start));
      }
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const prefix = rule.named === true ? `(?:(?:${builderNames(file.code)})\\.)?` : "";
      const call = new RegExp(`(?<![\\w.$])${prefix}(?:${rule.callee})(?:<[^();]*>)?\\s*\\(`, "g");
      for (const match of code.matchAll(call)) {
        const open = match.index + match[0].length - 1;
        // Brackets count in code only: a string may hold a call, or half of a pair.
        const length = argumentsText(file.code, open)?.length;
        if (file.code[open] !== "(" || length === undefined) continue;
        const written = code.slice(open + 1, open + 1 + length);
        const after = code.slice(open + length + 2, open + length + 40);
        // A method of a type or a class, not a call.
        if (!match[0].includes(".") && /^\s*[:{]/.test(after)) continue;
        const key = /([\w$]*)["']?\s*:\s*$/.exec(
          code.slice(Math.max(0, match.index - 80), match.index),
        )?.[1];
        const args =
          rule.named !== true
            ? written.replaceAll(SAFE_PART, "")
            : /^\s*["'`]/.test(written)
              ? written
              : `"${key ?? ""}", ${written}`;
        const conditions = (rule.forbid ?? []).length + (rule.requireAll ?? []).length;
        const forbidden = (rule.forbid ?? []).some((pattern) => new RegExp(pattern).test(args));
        const missing = (rule.requireAll ?? []).some((pattern) => !new RegExp(pattern).test(args));
        if (conditions > 0 && !forbidden && !missing) continue;
        const line = lineOf(code, match.index);
        const { value, name } =
          rule.names === undefined
            ? { value: true, name: false }
            : substitutionsOf(file, open + 1, open + 1 + length);
        if (value) report(rule, line);
        const named = rules.find((it) => it.id === rule.names);
        if (name && named !== undefined) report(named, line);
      }
    } else if (rule.kind === "loop" && rule.pattern !== undefined) {
      const query = new RegExp(rule.pattern, "g");
      const loops =
        /\b(?:for(?:\s+await)?|while)\s*\(|\bdo\s*(?=\{)|\.(?:forEach|map|flatMap)(?:<[^();]*>)?\s*\(\s*(?:async\s*)?(?:(?:\([^)]*\)|[\w$]+)\s*(?::[^=;]*)?=>|function\b[^(]*\([^)]*\)[^{;]*(?=\{))/g;
      for (const match of file.code.matchAll(loops)) {
        let start = match.index + match[0].length;
        if (match[0].startsWith("for") || match[0].startsWith("while")) {
          const head = argumentsText(file.code, match.index + match[0].length - 1);
          if (head === undefined || IN_CHUNKS.test(head)) continue;
          start = match.index + match[0].length + head.length + 1;
        }
        const body = file.code.slice(start, bodyEnd(file.code, start));
        const items = itemNames(file.code.slice(match.index, start));
        const hit = [...body.matchAll(query)].find(({ index }) => {
          const at = start + index;
          return !isPerTable(file.withStrings.slice(at, bodyEnd(file.code, at)), items);
        });
        if (hit === undefined) continue;
        const line = lineOf(file.code, start + hit.index);
        if (places.get(rule)?.includes(line) !== true) report(rule, line);
      }
    }
  }
  for (const [rule, lines] of places) {
    const isOne = rule.perFile === true && lines.length > 1;
    const message = isOne ? `${rule.message} ${lines.length} places in this file.` : rule.message;
    const { id, severity, fix, reference } = rule;
    for (const line of isOne ? lines.toSorted((a, b) => a - b).slice(0, 1) : lines)
      findings.push({ rule: id, severity, file: file.shown, line, message, fix, reference });
  }
}

function checkProject(
  root: string,
  files: readonly SourceFile[],
  rules: readonly Rule[],
  findings: Finding[],
): void {
  const byId = new Map(
    rules.filter((rule) => rule.kind === "project").map((rule) => [rule.id, rule]),
  );
  const report = (id: string, file: string, line: number, detail = "") => {
    const rule = byId.get(id);
    if (rule !== undefined)
      findings.push({
        rule: id,
        severity: rule.severity,
        file,
        line,
        message: `${rule.message}${detail}`,
        fix: rule.fix,
        reference: rule.reference,
      });
  };

  const manifest = join(root, "package.json");
  if (existsSync(manifest)) {
    const parsed = reading(
      manifest,
      (): unknown => JSON.parse(readFileSync(manifest, "utf8")) as unknown,
    );
    const scripts = isRecord(parsed) ? parsed["scripts"] : undefined;
    // A version and options with their values may stand before the command.
    const push = /\bdrizzle-kit(?:@\S+)?(?:\s+-\S+(?:\s+(?!push\b)[^-\s&|;]\S*)?)*\s+push\b/;
    if (isRecord(scripts))
      for (const [name, command] of Object.entries(scripts))
        if (typeof command === "string" && push.test(command))
          report("kit-push-in-scripts", `package.json (${name})`, 0);
  }

  const opener = files.find(
    (file) => file.imports.has("bun:sqlite") || file.imports.has("drizzle-orm/bun-sqlite"),
  );
  if (opener !== undefined) {
    // Pragma names live in strings: read the text that keeps them and blanks the comments.
    const text = files.map((file) => file.withStrings).join("\n");
    const missing = ["foreign_keys", "busy_timeout", "journal_mode"].filter(
      (name) => !new RegExp(`PRAGMA\\s+${name}`, "i").test(text),
    );
    if (missing.length > 0)
      report("sqlite-pragmas-missing", opener.shown, 0, ` ${missing.join(", ")}.`);
  }
}

function main(): number {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`db-scan: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    if (!existsSync(options.root) || !statSync(options.root).isDirectory())
      throw new InputError(`not a folder: ${options.root}`);
    const rules = loadRules(options.rules);
    const notRead: string[] = [];
    const files: SourceFile[] = listFiles(options.root, notRead).map((path) => {
      const text = reading(path, () => readFileSync(path, "utf8"));
      const raw = path.endsWith("x") ? plainJsxText(text) : text;
      const shown = relative(options.root, path);
      const code = blank(raw, false, (index) =>
        notRead.push(`${shown}:${lineOf(raw, index)} to the end (does not close)`),
      );
      return {
        shown,
        code,
        withStrings: blank(raw, true),
        imports: importsOf(code, raw),
      };
    });
    if (files.length === 0) throw new InputError(`no source file under ${options.root}`);

    const findings: Finding[] = [];
    for (const file of files) checkFile(file, rules, findings);
    checkProject(options.root, files, rules, findings);
    findings.sort((a, b) =>
      a.severity === b.severity
        ? a.file.localeCompare(b.file) || a.line - b.line
        : a.severity === "error"
          ? -1
          : 1,
    );

    const errors = findings.filter((finding) => finding.severity === "error").length;
    const warnings = findings.length - errors;
    if (options.json)
      console.log(
        JSON.stringify(
          { root: options.root, files: files.length, errors, warnings, notRead, findings },
          null,
          2,
        ),
      );
    else {
      for (const f of findings)
        console.log(
          `${f.line > 0 ? `${f.file}:${f.line}` : f.file}  ${f.severity}  ${f.rule}\n  ${f.message}\n  fix: ${f.fix} (${f.reference})`,
        );
      for (const place of notRead) console.log(`not read: ${place}`);
      const rest = notRead.length > 0 ? `, ${notRead.length} not read` : "";
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings${rest}`);
    }
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`db-scan: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
