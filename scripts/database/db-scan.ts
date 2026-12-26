#!/usr/bin/env bun
/**
 * Scans the TypeScript source of a project for breaks of the rules of the
 * topic database: SQL built from strings, an async callback in a
 * synchronous SQLite transaction, values inside a CHECK, float money,
 * Postgres timestamps without a time zone, queries in loops, OFFSET pages,
 * migrations at import, a domain that imports the database, `drizzle-kit
 * push` in package scripts and SQLite without its pragmas.
 *
 *   bun db-scan.ts [<dir> | --root <dir>] [--rules <file>] [--skip <rule>]... [--strict] [--json]
 *
 * It reads the rules from assets/database/scan-rules.json (next to this
 * script in the skill), every .ts, .tsx, .mts, .cts, .js and .mjs file
 * under the root (node_modules, dist, build, coverage, out and hidden
 * folders are skipped) and the package.json of the root. --skip leaves a rule
 * out, for a project that chose otherwise; it may be given several times, an unknown
 * rule is an input error, and stderr and `skipped` in the JSON name what was left out.
 *
 * Statements (the contract):
 *   1. Comments and regular expression literals never change what is
 *      reported, except the marker below. JSX text is not parsed: only the text
 *      before a closing tag is known as text. The text of string and template
 *      literals is read only by a rule marked `"reads": "strings"` (a column name, a
 *      module name); the code inside `${ }` of a template literal is always code.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules.
 *   3. SQL built from strings, float money and queries in loops are not
 *      reported in test files and their helpers (*.test.*, *.spec.*, folders
 *      test, tests, e2e, __tests__, __mocks__).
 *      A substitution in SQL text is judged by where it comes from:
 *      a. A constant in capitals (`${TABLE_NAME}`) is not reported, also an imported
 *         one. It is no constant when this file fills it from a parameter or a call.
 *         Calls that only convert to a number, read a file, or join and change what
 *         is no parameter itself do not count.
 *      b. A call that quotes for SQL (`quoteIdentifier(name)`, `pg.escapeLiteral(v)`),
 *         also through one constant that holds its result, is not reported in a
 *         plain place. Inside quotes of the SQL text it is an error, since the quotes end
 *         there, and inside a $tag$ body or a comment of SQL too, since a value may end
 *         them; in these two only a literal of the file is accepted. The same holds where the place
 *         cannot be told: the quotes of the whole text do not close, or a literal before the
 *         call opens quotes that another text closes. Comments nest, and in
 *         E'...' a backslash keeps a quote inside, as in Postgres. The argument of the call is
 *         judged as a statement where Postgres runs it: after CREATE FUNCTION ... AS or DO, in
 *         cron.schedule() and dblink(), and behind a substitution when it reads like one.
 *         Anywhere else it is data; another function that runs its text is not known. The
 *         quoting function is known by its name.
 *      c. Literals of the file are a text, a constant, a loop over a constant list, a field
 *         or a key of a constant object that nothing changes, a template, a sum, a
 *         list or a choice of these, and a helper of the file that returns nothing else.
 *         sql.raw() of literals is not reported. A change of the object is seen by its name and
 *         by a second name for it (`const b = a; b[0] = v`), not through a function that gets
 *         it, a field taken out of it or a cast. For a rule with `names` they
 *         count in the place of a name (a table, a column, a sort order, a PRAGMA), which
 *         cannot be a parameter; a name from elsewhere is reported under the rule it names there.
 *         A substitution in any other place, or inside quotes of SQL text, stays a
 *         finding of the rule itself, also beside a name.
 *      d. `$${n}`, the number of a parameter, is no value.
 *   4. A loop whose query names the item as its table (`for (const table of
 *      tables) db.delete(table)`) is no N+1 and is not reported. A loop over chunks
 *      or batches (`i += CHUNK_SIZE`, `const batch of`) is not reported as a query in a
 *      loop, and a query in two nested loops is reported once. A rule marked `"perFile"` gives one finding per file
 *      with the number of places.
 *   5. No source file under the root is an input error, never a pass. What is
 *      not read is listed as `not read` (`notRead` with --json): a linked
 *      folder, and the rest of a file after a comment or template that does
 *      not close.
 *
 * A finding is accepted on purpose with a comment on its line or, alone, on the
 * line above: `db-scan-ignore <rule-id>: <reason>`. The reason is required.
 * A comment after a brace of the code is not alone; the pair around a comment in JSX is no code.
 * A marker without a rule or a reason is itself an error (rule
 * `ignore-without-reason`) and silences nothing. The bare word counts as one when it is all
 * that stands on its line; beside code or in a sentence it is prose. A marker that silences no
 * finding is an error too (rule `ignore-unused`), unless --skip leaves its rule out: the
 * exception it records no longer applies. The line is the one that the finding names; of a
 * rule that reports once per file, each place has its own marker. A marker covers
 * no finding about the whole project (kit-push-in-scripts, sqlite-pragmas-missing).
 *
 * A finding is a question to answer, not a verdict: the scan reads text
 * with patterns and cannot see types. Read the reference a finding names.
 * A statement that is built elsewhere and passed in by name is not seen: a quoted value is
 * followed through one constant, a statement is not. A constant that
 * another file exports is not read, so in small letters it stays a finding. Not seen is also a
 * statement built in a file that gets its client from another module of the
 * project and imports no database package itself. It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, unknown rule, missing root, no source file, a source
 *      file, package.json or rule list that cannot be read)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import {
  InputError,
  isRecord,
  isTestFile,
  skippedRules,
  tellSkipped,
} from "../architecture/source.ts";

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
  /** A text whose substitutions are all literals of the file, or quoted, is not reported. */
  readonly literals?: boolean;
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
  readonly markers: readonly Marker[];
}

/** An accepted finding: `db-scan-ignore <rule-id>: <reason>` in a comment. */
interface Marker {
  readonly line: number;
  /** The last line it covers: that of the comment, and the next one when it stands alone. */
  readonly last: number;
  readonly rule: string;
  readonly isComplete: boolean;
}
const IGNORE_WITHOUT_REASON = {
  rule: "ignore-without-reason",
  message: "An ignore marker without a rule or a reason",
  fix: "Write db-scan-ignore <rule-id>: <the fact that makes this line right>",
};
const IGNORE_UNUSED = {
  rule: "ignore-unused",
  message: "An ignore marker that silences no finding on its line or the next",
  fix: "Remove it: the exception it records no longer applies",
};

const USAGE = `Usage: bun db-scan.ts [<dir>] [options]

Scans a project for breaks of the rules of the topic database. Changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  another rule list (default: assets/database/scan-rules.json of the skill)
  --skip <rule>   leave a rule out, repeatable; stderr names what was left out
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

One line is accepted with a comment on it or above it: db-scan-ignore <rule>: <reason>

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
  const skip: string[] = [];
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
    else if (arg === "--skip") skip.push(value());
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  options.root = onlyFolder(argv, folders) ?? options.root;
  return { ...options, skip };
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
    optionalFlag("literals") &&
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
 * gets the position of a comment or template that hides the rest of the text,
 * `comment` the place of every comment.
 */
export function blank(
  text: string,
  keepStrings = false,
  unclosed: (index: number) => void = () => undefined,
  comment: (from: number, to: number) => void = () => undefined,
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
      comment(i, stop);
      i = stop;
    } else if (ch === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      if (end === -1) unclosed(i);
      const stop = end === -1 ? text.length : end + 2;
      hide(i, stop);
      comment(i, stop);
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

/** The markers in the comments of a file, given as places in its text. */
function markersIn(
  source: string,
  comments: readonly (readonly [from: number, to: number])[],
): Marker[] {
  return comments.flatMap(([from, to]) => {
    const text = source.slice(from, to);
    const start = lineOf(source, from);
    const lineStart = source.lastIndexOf("\n", from - 1) + 1;
    const lineEnd = source.indexOf("\n", to);
    const before = source.slice(lineStart, from).trim();
    const after = source.slice(to, lineEnd === -1 ? source.length : lineEnd).trim();
    // Braces belong to the comment only as a pair around it, as in JSX.
    const isAlone = before + after === "" || (before === "{" && after === "}");
    const last = lineOf(source, to) + (isAlone ? 1 : 0);
    const isBare = isAlone && /^[/*\s]*db-scan-ignore[*/\s]*$/.test(text);
    const found = text.matchAll(
      /db-scan-ignore\b[ \t]*([\w-]*)\s*(?::((?:(?!db-scan-ignore)[^])*))?/g,
    );
    return [...found].flatMap(({ 1: rule = "", 2: reason, index }) => {
      // Prose that names the marker.
      if (rule === "" && reason === undefined && !isBare) return [];
      const isComplete = rule !== "" && /[\p{L}\p{N}]/u.test(reason ?? "");
      return [{ line: start + lineOf(text, index) - 1, last, rule, isComplete }];
    });
  });
}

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

/** A substitution of a rule without `names` or `literals` that is trusted by its spelling. */
const SAFE_PART =
  /\$\{\s*(?:[A-Z][A-Z\d_]*|(?:[\w$]+\.)*(?:quote|escape)_?Ident\w*\([^(){}]*\))\s*\}/g;
const CONSTANT = /^\s*([A-Z][A-Z\d_]*)\s*$/;
/** A call that quotes for SQL text: `escapeIdentifier(n)`, `pg.escapeLiteral(v)`. */
const QUOTER = /^(?:[\w$]+\s*\.\s*)*(?:quote|escape)_?(?:Ident\w*|Literal)\s*\(/i;

// Names from literals ---------------------------------------------------------

type Place = readonly [from: number, to: number];

/** Where a name gets its value: the text it covers and the expression, if there is one to read. */
interface Binding {
  readonly from: number;
  readonly to: number;
  /** The place of the value, or of the list whose items it takes. Undefined: not readable. */
  readonly value?: Place;
  /** The first value of a `let`, which is not the only one. */
  readonly first?: Place;
  readonly isParameter?: boolean;
}

const wordOf = (name: string): string => `(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$])`;

/** The index of the bracket that closes the one at `open`. */
const closing = (code: string, open: number): number | undefined => {
  const inside = argumentsText(code, open);
  return inside === undefined ? undefined : open + inside.length + 1;
};

/** The index of the bracket that the one before `end` closes. */
function opening(code: string, end: number): number | undefined {
  let depth = 0;
  for (let i = end - 1; i >= 0; i--) {
    if (/[)\]}]/.test(code[i]!)) depth++;
    else if (/[([{]/.test(code[i]!) && --depth === 0) return i;
  }
  return undefined;
}

/** The index of the backtick that closes the template at `open`, at most `limit`. */
function templateEnd(code: string, open: number, limit: number): number {
  let end = open + 1;
  while (end < limit && code[end] !== "`")
    end = code.startsWith("${", end) ? (closing(code, end + 1) ?? limit) + 1 : end + 1;
  return end;
}

/** The places where a sign stands in the expression itself, in no bracket and no template. */
function signsIn(code: string, from: number, to: number, sign: RegExp): number[] {
  const found: number[] = [];
  const at = new RegExp(sign.source, "y");
  for (let i = from; i < to; i++) {
    at.lastIndex = i;
    if (at.test(code)) {
      found.push(i);
      i = at.lastIndex - 1;
    } else if (/[([{]/.test(code[i]!)) i = closing(code, i) ?? to;
    else if (code[i] === "`") i = templateEnd(code, i, to);
  }
  return found;
}

/** The place of the expression before `end`: a name, a call of Object, a list in brackets. */
function listBefore(code: string, end: number): Place | undefined {
  const last = code.slice(0, end).trimEnd().length;
  if (!/[)\]]/.test(code[last - 1] ?? "")) {
    const name = /[\w$]+(?:\s*\.\s*[\w$]+)*$/.exec(code.slice(Math.max(0, last - 200), last))?.[0];
    return name === undefined ? undefined : [last - name.length, last];
  }
  const open = opening(code, last);
  if (open === undefined) return undefined;
  const callee = /\bObject\s*\.\s*\w+\s*$/.exec(code.slice(Math.max(0, open - 80), open))?.[0];
  return [open - (callee?.length ?? 0), last];
}

/** Every place in the code that gives the name a value. */
function bindingsOf(code: string, name: string): Binding[] {
  const found: Binding[] = [];
  const word = wordOf(name);
  const blockAround = (index: number): Place => {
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
    const key = match[1] === "const" ? "value" : "first";
    if (head !== null) {
      const open = code.lastIndexOf("(", match.index);
      const close = closing(code, open) ?? open;
      const of = /^\s*of\s+/.exec(code.slice(end, close));
      const list = of === null ? undefined : ([end + of[0].length, close] as const);
      found.push({ from: open, to: bodyEnd(code, close + 1), ...(list && { [key]: list }) });
      continue;
    }
    const [from, to] = blockAround(match.index);
    const equals = /^\s*(?::[^=;]*)?=(?![=>])\s*/.exec(code.slice(end, end + 400));
    const start = end + (equals?.[0].length ?? 0);
    found.push({ from, to, ...(equals && { [key]: [start, bodyEndOf(code, start)] }) });
  }
  // Parameters: `(name) =>`, `function f(name) {`, `name =>`. The first one of a callback takes the items of its list.
  for (const { index } of code.matchAll(new RegExp(word, "g"))) {
    // `(sort: keyof typeof COLUMNS)` names a type and `(sort = COLUMNS.a)` a default, not a parameter.
    const isLone = /^\s*=>/.test(code.slice(index + name.length, index + name.length + 40));
    if (!isLone && /(?:\btypeof\s|=)\s*$/.test(code.slice(Math.max(0, index - 40), index)))
      continue;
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
        found.push({ from, to: bodyEnd(code, arrow), isParameter: true, ...(value && { value }) });
        break;
      }
    }
  }
  return found;
}

/** The binding that a name means at a place: the innermost one around it. */
const bindingAt = (code: string, name: string, at: number): Binding | undefined =>
  bindingsOf(code, name)
    .filter((it) => it.from <= at && at <= it.to)
    .toSorted((a, b) => a.to - a.from - (b.to - b.from))[0];

/** The end of the value of a declaration that begins at `start`. */
const bodyEndOf = (code: string, start: number): number => {
  if (code[start] !== "{") return bodyEnd(code, start);
  const close = closing(code, start) ?? code.length;
  return /^\s*(?:as|satisfies)\b/.test(code.slice(close + 1, close + 40))
    ? bodyEnd(code, close + 1)
    : close + 1;
};

/** Something in the file changes the object or the list behind the name, also under a second name. */
function isMutated(code: string, name: string, seen: readonly string[] = []): boolean {
  if (seen.includes(name)) return false;
  const word = wordOf(name);
  const step = String.raw`(?:\s*[?!]?\.\s*[\w$]+|\s*!?(?:\?\.)?\[[^\]]*\])`;
  const grows = String.raw`\s*[?!]?\.\s*(?:push|unshift|splice|fill|copyWithin)\s*\(`;
  const isWritten = new RegExp(
    String.raw`${word}(?:${step}*${grows}|${step}+\s*[-+*/|&?]{0,2}=(?![=>]))|\bObject\s*\.\s*assign\s*\(\s*${word}`,
  );
  if (isWritten.test(code)) return true;
  const alias = new RegExp(
    String.raw`(?<![\w$.])([\w$]+)\s*(?::[^=;,(){}]*)?=\s*${word}(?!\s*[?!]?[.([])`,
    "g",
  );
  return [...code.matchAll(alias)].some((it) => isMutated(code, it[1]!, [...seen, name]));
}

/** Something in the file gives the name another value, or changes what is behind it. */
const isChanged = (code: string, name: string): boolean =>
  new RegExp(`(?<!\\b(?:const|let|var)\\s+)${wordOf(name)}\\s*=(?![=>])`).test(code) ||
  isMutated(code, name);

/** Methods of a text or a list whose result holds nothing new; `map` and `join` bring an argument in. */
const KEEPS =
  /^(?:map|join|concat|filter|slice|flat|reverse|toReversed|sort|toSorted|trim|toUpperCase|toLowerCase)$/;

/** The answers of isLiteral for the places of one file: a chain of constants is read once. */
let answers = { code: "", literal: new Map<string, boolean>() };

/**
 * Whether the expression at a place can only be a text (or a list or an object of texts) that is
 * written out in this file. `code` has the text of strings blanked: a quote pair is a literal.
 */
function isLiteral(code: string, from: number, to: number): boolean {
  if (answers.code !== code) answers = { code, literal: new Map() };
  const { literal } = answers;
  const place = `${from}:${to}`;
  const known = literal.get(place);
  if (known !== undefined) return known;
  // What leads back to itself is no literal.
  literal.set(place, false);
  const answer = readsAsLiteral(code, from, to);
  literal.set(place, answer);
  return answer;
}

/** Whether every item between two brackets is a literal. */
function areLiterals(code: string, from: number, to: number): boolean {
  const commas = signsIn(code, from, to, /,/);
  return [from - 1, ...commas]
    .map((at, i) => [at + 1, commas[i] ?? to] as const)
    .filter(([a, b]) => code.slice(a, b).trim() !== "")
    .every(([a, b]) =>
      isLiteral(code, a + (/^\s*\.{3}/.exec(code.slice(a, b))?.[0].length ?? 0), b),
    );
}

function readsAsLiteral(code: string, from: number, to: number): boolean {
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
  const all = (places: readonly Place[]): boolean =>
    places.every(([a, b]) => isLiteral(code, a, b));
  // Literals alone, also as items and fields: what is left holds no name and no substitution.
  const rest = text
    .replaceAll(/(["'`])\s*\1/g, "0")
    .replaceAll(/(?<=[{,]\s*)[\w$]+(?=\s*:)/g, "")
    .replaceAll(/\b(?:\d[\w.]*|true|false|null|undefined|as\s+const)\b/g, "");
  if (text !== "" && /^[\s,:[\]{}]*$/.test(rest)) return true;
  const [question, ...signs] = signsIn(code, start, end, /(?<!\?)\?(?![?.])|:/);
  if (question !== undefined && code[question] === "?") {
    let depth = 1;
    const colon = signs.find((at) => (depth += code[at] === "?" ? 1 : -1) === 0);
    if (colon === undefined) return false;
    return all([
      [question + 1, colon],
      [colon + 1, end],
    ]);
  }
  const [either] = signsIn(code, start, end, /\?\?|\|\|/);
  if (either !== undefined)
    return all([
      [start, either],
      [either + 2, end],
    ]);
  // A template or a sum.
  const parts = partsOf({ code, withStrings: code }, start, end);
  if (parts !== undefined && parts.length > 1 && parts.at(-1)!.to >= end - 1)
    return all(parts.filter((it) => it.text === undefined).map((it) => [it.from, it.to] as const));
  // A list with names in it.
  if (code[start] === "[" && closing(code, start) === end - 1)
    return areLiterals(code, start + 1, end - 1);
  if (code[end - 1] === ")") return isLiteralCall(code, start, end);
  // `name`, `spec.table`, `COLUMNS[sort]`: what a literal object holds is a literal.
  const name = /^([\w$]+)(?:\s*[?!]?\.\s*[\w$]+|\s*!?(?:\?\.)?\[[^[\]]*\])*$/.exec(text)?.[1];
  if (name === undefined || isChanged(code, name)) return false;
  const value = bindingAt(code, name, start)?.value;
  return value !== undefined && isLiteral(code, ...value);
}

/** Whether a call can only give literals: `Object.keys(MAP)`, `LIST.join(", ")`, a helper of the file. */
function isLiteralCall(code: string, start: number, end: number): boolean {
  const open = opening(code, end) ?? start;
  const callee = code.slice(start, open);
  if (/^Object\s*\.\s*(?:keys|values|entries|freeze)\s*$/.test(callee))
    return areLiterals(code, open + 1, end - 1);
  const method = /\s*\??\.\s*(\w+)\s*$/.exec(callee);
  if (method !== null) {
    const word = method[1]!;
    if (!KEEPS.test(word) || !isLiteral(code, start, start + method.index)) return false;
    if (word === "join" || word === "concat") return areLiterals(code, open + 1, end - 1);
    if (word !== "map") return true;
    const arrow = /^\s*(?:\([^()]*\)|[\w$]+)\s*=>\s*(?!\{)/.exec(code.slice(open + 1, end - 1));
    return arrow !== null && isLiteral(code, open + 1 + arrow[0].length, end - 1);
  }
  const helper = /^([\w$]+)\s*$/.exec(callee)?.[1];
  if (helper === undefined || isChanged(code, helper)) return false;
  const returned = returnsOf(code, helper, start);
  return returned.length > 0 && returned.every((it) => isLiteral(code, ...it));
}

/** The places of what the function with this name returns; empty when that cannot be read. */
function returnsOf(code: string, name: string, at: number): Place[] {
  const word = name.replaceAll("$", "\\$");
  const generic = String.raw`(?:<[^()]*>\s*)?(?=\()`;
  const pattern = String.raw`\bfunction\s+${word}\s*${generic}|\bconst\s+${word}\s*=\s*${generic}`;
  const [head, ...others] = code.matchAll(new RegExp(pattern, "g"));
  if (head === undefined || others.length > 0) return [];
  const open = head.index + head[0].length;
  // The name may mean something else here, a parameter for example.
  const bound = bindingAt(code, name, at);
  if (bound !== undefined && !head[0].startsWith("const")) return [];
  if (bound !== undefined && (bound.value?.[0] ?? open + 1) > open) return [];
  const close = closing(code, open);
  if (close === undefined) return [];
  const after = /^\s*(?::[^;={}]*)?(=>\s*)?/.exec(code.slice(close + 1, close + 400))!;
  const start = close + 1 + after[0].length;
  if (code[start] !== "{") return after[1] === undefined ? [] : [[start, bodyEnd(code, start)]];
  const end = closing(code, start) ?? start;
  const body = code.slice(start, end);
  // The return of a function inside counts too: it can only add a finding.
  return [...body.matchAll(/\breturn\b[ \t]*/g)].map((found) => {
    const from = start + found.index + found[0].length;
    return [from, bodyEnd(code, from)] as const;
  });
}

/** The argument of the quoting call at a place, also through one constant that holds its result. */
function quotedAt(code: string, from: number, to: number): Place | undefined {
  const start = from + /^\s*/.exec(code.slice(from, to))![0].length;
  const end = from + code.slice(from, to).trimEnd().length;
  const text = code.slice(start, end);
  const call = QUOTER.exec(text);
  if (call !== null) {
    const open = start + call[0].length - 1;
    return closing(code, open) === end - 1 ? [open + 1, end - 1] : undefined;
  }
  if (!/^[\w$]+$/.test(text)) return undefined;
  const bound = bindingAt(code, text, start);
  if (bound?.value === undefined || bound.isParameter === true) return undefined;
  const [first, last] = bound.value;
  return QUOTER.test(code.slice(first, last)) ? quotedAt(code, first, last) : undefined;
}

/** Calls that bring no text from outside: a number, or a file of the project. */
const GIVES_NUMBER = /^(?:Number|BigInt|parseInt|parseFloat|Math\.\w+|Date\.now|performance\.now)$/;
/** Calls that hold no more than their arguments. */
const HOLDS_ARGUMENTS =
  /^(?:Object\.\w+|Array\.\w+|String|Set|Map|URL|Date|require|import|(?:\w+\.)?(?:join|resolve|dirname|fileURLToPath|readFileSync|getTableName))$/;
/** Methods whose callback chooses or orders the items of a list and adds no text to them. */
const ONLY_CHOOSES = /\.\s*(?:filter|sort|toSorted)\s*\(/g;

/**
 * Whether the file itself fills a name from a parameter or from a call, so that its
 * spelling as a constant promises nothing. A name that is imported is not filled here.
 */
function isFilled(code: string, name: string, at: number, seen = new Set<string>()): boolean {
  const bound = bindingAt(code, name, at);
  if (bound === undefined) return false;
  // One visit is enough: any place that fills it answers for the whole chain.
  const visit = `${name}:${bound.from}:${bound.to}`;
  if (seen.has(visit)) return false;
  seen.add(visit);
  const places = [bound.value ?? bound.first].filter((it) => it !== undefined);
  if (bound.isParameter === true && places.length === 0) return true;
  if (bound.first !== undefined || places.length === 0)
    for (const it of code.matchAll(
      new RegExp(`${wordOf(name)}\\s*(?:\\?\\?|\\|\\||\\+)?=(?![=>])\\s*`, "g"),
    ))
      places.push([it.index + it[0].length, bodyEnd(code, it.index + it[0].length)]);
  return places.some(([from, to]) => comesFromOutside(code, from, to, seen));
}

/** Whether an expression takes in a parameter around it or the result of a call. */
function comesFromOutside(code: string, from: number, to: number, seen: Set<string>): boolean {
  if (isLiteral(code, from, to)) return false;
  const chosen = [...code.slice(from, to).matchAll(ONLY_CHOOSES)].map((it): Place => {
    const open = from + it.index + it[0].length - 1;
    return [open, closing(code, open) ?? open];
  });
  const root = /(?<![\w$.]|\.\s)[A-Za-z_$][\w$]*/g;
  root.lastIndex = from;
  for (let match = root.exec(code); match !== null && match.index < to; match = root.exec(code)) {
    const { 0: name, index } = match;
    if (/^(?:await|new|typeof|async|as|satisfies|in|of|instanceof)$/.test(name)) continue;
    if (chosen.some(([open, close]) => open < index && index < close)) continue;
    // The key of an object.
    if (/[{,]\s*$/.test(code.slice(from, index)) && /^\s*:/.test(code.slice(root.lastIndex)))
      continue;
    const path = /^[\w$]+(?:\s*[?!]?\.\s*[\w$]+)*/.exec(code.slice(index, to))?.[0] ?? name;
    const generic = /^\s*(?:<[^<>()]*>)?\s*\(/.exec(code.slice(index + path.length, to));
    if (generic !== null) {
      const callee = path.replaceAll(/[\s?!]/g, "");
      const open = index + path.length + generic[0].length - 1;
      const close = closing(code, open) ?? to;
      if (GIVES_NUMBER.test(callee) || isLiteral(code, index, close + 1)) {
        root.lastIndex = close;
        continue;
      }
      const isMethod =
        callee.includes(".") && KEEPS.test(callee.slice(callee.lastIndexOf(".") + 1));
      if (!isMethod && !HOLDS_ARGUMENTS.test(callee)) return true;
    }
    const bound = bindingAt(code, name, index);
    // The parameter of a callback inside the expression takes items of a list that is judged itself.
    if (bound?.isParameter === true && bound.from >= from) continue;
    if (isFilled(code, name, index, seen)) return true;
  }
  return false;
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

/** The two texts of a file that keep its places. */
type Text = Pick<SourceFile, "code" | "withStrings">;

/** The first argument from `from` as texts and substitutions; undefined when it is something else. */
function partsOf(file: Text, from: number, limit: number): Part[] | undefined {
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
    // Over a whole template, whose text may hold a plus.
    else if (ch === "`") i = templateEnd(code, i, limit);
  }
  return parts;
}

/** A list of `?`, as long as the values: `ids.map(() => "?").join(", ")`. */
const PLACEHOLDERS =
  /^\s*[^;"'`]*\.\s*(?:map\s*\(\s*\(?[\w\s,]*\)?\s*=>|fill\s*\()\s*(["'`])\?\1\s*\)\s*\.\s*join\s*\(\s*(["'`])[\s,]*\2\s*\)\s*$/;

/** The text that the source of a literal stands for: `\\n` is a line break, `\\'` and `\\x27` a quote. */
const unescaped = (source: string): string =>
  source.replaceAll(
    /\\(?:x([\dA-Fa-f]{2})|u([\dA-Fa-f]{4})|u\{0*([\dA-Fa-f]{1,5})\}|([0-3]?[0-7]{1,2})|(\r?\n)|([^]))/g,
    (
      _,
      byte?: string,
      unit?: string,
      point?: string,
      octal?: string,
      joined?: string,
      ch?: string,
    ) => {
      const hex = byte ?? unit ?? point;
      if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16));
      if (octal !== undefined) return String.fromCodePoint(Number.parseInt(octal, 8));
      if (joined !== undefined) return "";
      return ch === undefined || /[nr]/.test(ch) ? "\n" : /[bftv]/.test(ch) ? " " : ch;
    },
  );

/** The text of a statement as the driver gets it, with a sign for each substitution. */
const textOf = (parts: readonly Part[]): string =>
  parts.map((part) => (part.text === undefined ? HOLE : unescaped(part.text))).join("");

interface Origin {
  /** At least one value stands in the text. */
  readonly value: boolean;
  /** At least one name comes from outside the file. */
  readonly name: boolean;
}
const NOTHING: Origin = { value: false, name: false };

/** The place at the end of a SQL text: inside quotes, a comment, a $tag$ body, or "" for none of them. */
type SqlPlace = "" | "'" | '"' | "comment" | "body";

/** The mark of a body: Postgres takes every letter that is not ASCII, and any length. */
const TAG = /\$(?:[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$/y;
/** A character of a name, after which a dollar goes on with the name. */
const IN_NAME = /[\w$\u0080-\uDFFF\uE001-\uFFFF]/;

function openIn(sql: string): SqlPlace {
  let quote: "" | "'" | '"' = "";
  let isEscapeString = false;
  let isLineComment = false;
  let depth = 0;
  let body = "";
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const two = sql.slice(i, i + 2);
    TAG.lastIndex = i;
    const tag = TAG.exec(sql)?.[0];
    const isPlain = quote === "" && !isLineComment && depth === 0;
    const opens = body === "" && isPlain && !IN_NAME.test(sql[i - 1] ?? "");
    // The tag ends the body wherever it stands, also inside quotes and comments.
    if (tag !== undefined && (body === "" ? opens : tag === body)) {
      body = body === "" ? tag : "";
      quote = "";
      isLineComment = false;
      depth = 0;
      i += tag.length - 1;
    } else if (isLineComment) isLineComment = ch !== "\n";
    else if (depth > 0) {
      if (two === "*/" || two === "/*") {
        depth += two === "/*" ? 1 : -1;
        i++;
      }
    } else if (quote !== "") {
      if ((isEscapeString && ch === "\\") || two === quote + quote) i++;
      else if (ch === quote) quote = "";
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      isEscapeString = ch === "'" && /(?:^|[^\w$])e$/i.test(sql.slice(Math.max(0, i - 2), i));
    } else if (two === "--") isLineComment = true;
    else if (two === "/*") {
      depth = 1;
      i++;
    }
  }
  if (quote !== "") return quote;
  if (isLineComment || depth > 0) return "comment";
  return body === "" ? "" : "body";
}

/** Statements in a text, for a call that stands behind a substitution, where the place is not known. */
const HOLDS_STATEMENT = /\b(?:BEGIN|RETURN|SELECT|INSERT|UPDATE|DELETE)\b[^]*;|^\s*SELECT\b/i;
/** Before a text that Postgres runs: the body of a function or of DO, a job, a query on another server. */
const RUNS_NEXT =
  /\bCREATE\b[^;]*\b(?:FUNCTION|PROCEDURE)\b[^;]*\bAS\s*$|\bDO\s*(?:\bLANGUAGE\s+\w+\s*)?$|\b(?:cron\s*\.\s*schedule\w*|dblink\w*)\s*\([^()]*$/i;

/**
 * Whether a text of the file behind an expression opens quotes, a comment or a body and leaves the
 * end to another text: what follows the expression then stands in a place that is not known.
 */
function leavesOpen(file: Text, from: number, to: number, seen = new Set<string>()): boolean {
  const { code } = file;
  const word = /(?<![\w$.])[A-Za-z_$][\w$]*/y;
  for (let i = from; i < to; i++) {
    const ch = code[i]!;
    if (/["'`]/.test(ch)) {
      const end = ch === "`" ? templateEnd(code, i, to) : code.indexOf(ch, i + 1);
      if (end === -1) return false;
      const parts = partsOf(file, i, end + 1) ?? [];
      if (openIn(textOf(parts)) !== "") return true;
      if (parts.some((it) => it.text === undefined && leavesOpen(file, it.from, it.to, seen)))
        return true;
      i = end;
      continue;
    }
    word.lastIndex = i;
    const name = word.exec(code)?.[0];
    if (name === undefined) continue;
    const bound = bindingAt(code, name, i);
    const value = bound?.value ?? bound?.first;
    const visit = `${name}:${value?.[0]}`;
    if (!seen.has(visit)) {
      seen.add(visit);
      const places = value === undefined ? returnsOf(code, name, i) : [value];
      if (places.some((it) => leavesOpen(file, ...it, seen))) return true;
    }
    i += name.length - 1;
  }
  return false;
}

/** What a constant in capitals or a quoting call brings into its place; undefined for anything else. */
function quotedOrigin(file: SourceFile, all: readonly Part[], index: number): Origin | undefined {
  const { from, to } = all[index]!;
  const name = CONSTANT.exec(file.code.slice(from, to))?.[1];
  if (name !== undefined && !isFilled(file.code, name, from)) return NOTHING;
  const argument = quotedAt(file.code, from, to);
  if (argument === undefined) return undefined;
  const earlier = all.slice(0, index);
  const before = textOf(earlier);
  const place = openIn(before);
  if (place === "'" || place === '"') return { value: true, name: false };
  // Quotes that do not close in the whole text open or close in a substitution.
  const isUnsure =
    /^(?:['"]|body)$/.test(openIn(textOf(all))) ||
    earlier.some(
      (it) =>
        it.text === undefined &&
        quotedAt(file.code, it.from, it.to) === undefined &&
        leavesOpen(file, it.from, it.to),
    );
  if ((place !== "" || isUnsure) && !areLiterals(file.code, ...argument))
    return { value: true, name: false };
  const parts = partsOf(file, ...argument) ?? [];
  const isRun =
    RUNS_NEXT.test(before) ||
    (before.trimEnd().endsWith(HOLE) && HOLDS_STATEMENT.test(textOf(parts)));
  return parts.length > 1 && isRun ? substitutionsOf(file, ...argument) : NOTHING;
}

/** What the substitutions of a built statement are: at least one value, at least one open name. */
function substitutionsOf(file: SourceFile, from: number, limit: number): Origin {
  const parts = partsOf(file, from, limit);
  if (parts === undefined) return { value: true, name: false };
  let value = false;
  let name = false;
  for (const [i, part] of parts.entries()) {
    if (part.text !== undefined) continue;
    const written = file.withStrings.slice(part.from, part.to);
    const before = textOf(parts.slice(0, i));
    const quoted = quotedOrigin(file, parts, i);
    if (quoted !== undefined) {
      value ||= quoted.value;
      name ||= quoted.name;
      continue;
    }
    // `$${values.length}` numbers a parameter.
    if (before.endsWith("$") && /^[\w$.\s+*-]+$/.test(written)) continue;
    if (PLACEHOLDERS.test(written) || PLACEHOLDERS.test(constantText(file, written, part.from)))
      continue;
    if (!isNamePlace(before, textOf(parts.slice(i + 1)))) value = true;
    else if (!isLiteral(file.code, part.from, part.to)) name = true;
  }
  return { value, name };
}

/** Whether every substitution of a text is a literal of the file, a constant, or quoted for its place. */
function isWrittenOut(file: SourceFile, from: number, limit: number): boolean {
  const parts = partsOf(file, from, limit);
  return (
    parts?.every((part, i) => {
      if (part.text !== undefined || isLiteral(file.code, part.from, part.to)) return true;
      const quoted = quotedOrigin(file, parts, i);
      return quoted !== undefined && !quoted.value && !quoted.name;
    }) === true
  );
}

/** The text of the constant with this name, or nothing. */
function constantText({ code, withStrings }: SourceFile, written: string, at: number): string {
  if (!/^\s*[\w$]+\s*$/.test(written)) return "";
  const value = bindingAt(code, written.trim(), at)?.value;
  return value === undefined ? "" : withStrings.slice(...value);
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

function checkFile(
  file: SourceFile,
  rules: readonly Rule[],
  skipped: ReadonlySet<string>,
  findings: Finding[],
): void {
  const isTest = isTestFile(file.shown.replaceAll("\\", "/"));
  const places = new Map<Rule, number[]>();
  const report = (rule: Rule, line: number) =>
    places.set(rule, [...(places.get(rule) ?? []), line]);
  const imported = (prefixes: readonly string[]) =>
    [...file.imports].some((name) =>
      prefixes.some((prefix) => name === prefix || name.startsWith(`${prefix}/`)),
    );

  const isLeftOut = (id: string | undefined) => id === undefined || skipped.has(id);
  for (const rule of rules) {
    if (isLeftOut(rule.id) && isLeftOut(rule.names)) continue;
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
            ? rule.names !== undefined || rule.literals === true
              ? written
              : written.replaceAll(SAFE_PART, "")
            : /^\s*["'`]/.test(written)
              ? written
              : `"${key ?? ""}", ${written}`;
        const conditions = (rule.forbid ?? []).length + (rule.requireAll ?? []).length;
        const forbidden = (rule.forbid ?? []).some((pattern) => new RegExp(pattern).test(args));
        const missing = (rule.requireAll ?? []).some((pattern) => !new RegExp(pattern).test(args));
        if (conditions > 0 && !forbidden && !missing) continue;
        if (rule.literals === true && isWrittenOut(file, open + 1, open + 1 + length)) continue;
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
  const used = new Set<Marker>();
  for (const [rule, all] of places) {
    if (skipped.has(rule.id)) continue;
    const lines = all.filter((line) => {
      const marker = file.markers.find(
        (it) => it.isComplete && it.rule === rule.id && it.line <= line && line <= it.last,
      );
      if (marker !== undefined) used.add(marker);
      return marker === undefined;
    });
    const isOne = rule.perFile === true && lines.length > 1;
    const message = isOne ? `${rule.message} ${lines.length} places in this file.` : rule.message;
    const { id, severity, fix, reference } = rule;
    for (const line of isOne ? lines.toSorted((a, b) => a - b).slice(0, 1) : lines)
      findings.push({ rule: id, severity, file: file.shown, line, message, fix, reference });
  }
  for (const marker of file.markers) {
    if (used.has(marker) || (marker.isComplete && skipped.has(marker.rule))) continue;
    const { rule, message, fix } = marker.isComplete ? IGNORE_UNUSED : IGNORE_WITHOUT_REASON;
    findings.push({
      rule,
      severity: "error",
      file: file.shown,
      line: marker.line,
      message: `${message}: db-scan-ignore ${marker.rule}`,
      fix,
      reference: "references/quality-gates/exceptions-and-ratchets.md",
    });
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
    const skipped = skippedRules(
      options.skip,
      rules.map((rule) => rule.id),
    );
    const notRead: string[] = [];
    const files: SourceFile[] = listFiles(options.root, notRead).map((path) => {
      const text = reading(path, () => readFileSync(path, "utf8"));
      const raw = path.endsWith("x") ? plainJsxText(text) : text;
      const shown = relative(options.root, path);
      const comments: [from: number, to: number][] = [];
      const code = blank(
        raw,
        false,
        (index) => notRead.push(`${shown}:${lineOf(raw, index)} to the end (does not close)`),
        (from, to) => comments.push([from, to]),
      );
      return {
        shown,
        code,
        withStrings: blank(raw, true),
        imports: importsOf(code, raw),
        markers: markersIn(raw, comments),
      };
    });
    if (files.length === 0) throw new InputError(`no source file under ${options.root}`);

    const findings: Finding[] = [];
    for (const file of files) checkFile(file, rules, skipped, findings);
    const kept = rules.filter((rule) => !skipped.has(rule.id));
    checkProject(options.root, files, kept, findings);
    tellSkipped("db-scan", skipped);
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
          {
            root: options.root,
            files: files.length,
            errors,
            warnings,
            skipped: [...skipped],
            notRead,
            findings,
          },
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
