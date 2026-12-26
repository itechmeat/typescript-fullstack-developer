#!/usr/bin/env bun
/**
 * Audits authentication in a TypeScript project: protections that are
 * switched off, session cookies without flags, tokens where a script can
 * read them, defaults of Better Auth that keep a thief signed in or tell
 * who has an account, a policy nobody tests.
 *
 *   bun auth-audit.ts [<dir> | --root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/auth/audit-rules.json (next to this script
 * in the skill), every .ts, .tsx, .js and .jsx file under the root and every
 * package.json. Skipped: node_modules, dist, build, coverage, out, hidden
 * folders, and a linked folder whose target is outside the root (named on
 * stderr). Tests (*.test.*, *.journey.*, folders test, tests and e2e, and
 * what imports Playwright or Puppeteer) are read only to see which policy they
 * import, also through a file named fixture, helper or harness. As text, a rule is printed once for each file, with every line;
 * --json prints each finding. In a workspace, name its root:
 * a policy and its test may live in different packages.
 *
 * Statements (the contract):
 *   1. Comments and the text of JSX never change what is reported. The text
 *      of strings is read only by a rule marked `"reads": "strings"`. An
 *      option may have its name in quotes.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules or a path below it; a rule with `when` only to a call
 *      whose arguments match it. A function that is imported under another
 *      name or through a namespace is the same function.
 *   3. No file that imports Better Auth or Hono under the root is an input
 *      error, never a pass.
 *
 * A finding is accepted on purpose with a comment on its line or, alone, on the
 * line above: `auth-audit-ignore <rule-id>: <reason>`. The reason is required.
 * A marker without a rule or a reason is itself an error (rule
 * `ignore-without-reason`) and silences nothing. A marker that silences no
 * finding is an error too (rule `ignore-unused`): the exception it records no
 * longer applies. The line is the one that the finding names. A marker covers
 * no finding about a whole file (policy-without-test) and none in a
 * package.json, and in a test it is not read.
 *
 * The audit reads text with patterns. In the options of betterAuth() it reads
 * a const object of the same file in its place, also through `satisfies`, `as
 * const` and a spread. Options that come from an import, a function or a
 * parameter are not read: where a rule would say that one is missing, the call
 * is named on stderr as not read. A finding is a question to answer. What
 * a running application does is the question of auth-probe.ts. It changes
 * nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source to audit,
 *      unreadable source file or rule list)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "call" | "text" | "project";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly callee?: string;
  readonly pattern?: string;
  readonly when?: string;
  readonly forbid?: readonly string[];
  readonly requireAll?: readonly string[];
  /** Arguments that hide a value (a spread, a variable): what is missing there is a warning. */
  readonly unreadable?: string;
  /**
   * The object of the options that holds the option, as a dotted path ("" for the options
   * themselves). Const objects are read in place. Without `unreadable`, a call whose
   * object cannot be read is named as not read and is no finding.
   */
  readonly within?: string;
  /** A name of tables: a read compared with their organization column is the check itself. */
  readonly exceptComparedIn?: string;
  /** The fault needs this in the arguments too; without it the finding is a warning. */
  readonly certainWith?: string;
  readonly onlyIfImports?: readonly string[];
  readonly reads?: "code" | "strings";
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

interface Manifest {
  readonly shown: string;
  readonly text: string;
  readonly name: unknown;
  /** Names and versions, of every kind of dependency. */
  readonly dependencies: readonly (readonly [string, unknown])[];
  readonly scripts: readonly unknown[];
}

interface SourceFile {
  readonly shown: string;
  /** Comments, JSX text, string text and regex literals blanked; template `${ }` kept. Lines kept. */
  readonly code: string;
  /** The same with the text of strings. */
  readonly withStrings: string;
  /** Each module, and whether something else than types is imported from it. */
  readonly imports: ReadonlyMap<string, boolean>;
  readonly markers: readonly Marker[];
}

/** An accepted finding: `auth-audit-ignore <rule-id>: <reason>` in a comment. */
interface Marker {
  readonly line: number;
  /** The last line it covers: the one after its comment only when no code stands beside the comment. */
  readonly last: number;
  readonly rule: string;
  /** Without a rule and a reason it accepts nothing. */
  readonly isComplete: boolean;
}

const IGNORE_WITHOUT_REASON = {
  id: "ignore-without-reason",
  message: "An ignore marker without a rule or a reason",
  fix: "Write auth-audit-ignore <rule-id>: <the fact that makes this line right>",
};
const IGNORE_UNUSED = {
  id: "ignore-unused",
  message: "An ignore marker that silences no finding on its line or the next",
  fix: "Remove the marker: the exception it records no longer applies",
};

class InputError extends Error {}

const CONCERNS_AUTH = /^(?:better-auth|@better-auth|hono)(?:\/|$)/;
const POLICY = /^(?:policy|policies|authorization|abac|rbac)$/;
/** What drives a browser is a test, wherever it stands. */
const BROWSER_DRIVER = /^(?:@playwright\/test|playwright(?:-core)?|puppeteer(?:-core)?)$/;
const OLD_CLI = "@better-auth/cli";

const USAGE = `Usage: bun auth-audit.ts [<dir>] [options]

Audits authentication in a TypeScript project. Changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  another rule list (default: assets/auth/audit-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const DEPENDENCIES = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;
const CODE_FILE = /\.[jt]sx?$/;
const GENERATED = /\.gen\.|\.d\.ts$/;
const TEST_FILE = /\.(?:test|test-d|spec|journey)\.|(?:^|\/)(?:tests?|e2e|__tests__)\//;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, auth-audit.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const options = {
    root: process.cwd(),
    rules: join(import.meta.dir, "../../assets/auth/audit-rules.json"),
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
  const { id, severity, kind, message, fix, reference, callee, pattern, reads } = value;
  const optionalText = (key: string) => value[key] === undefined || typeof value[key] === "string";
  const optionalList = (key: string) => value[key] === undefined || isStringList(value[key]);
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    ((kind === "call" && typeof callee === "string") ||
      (kind === "text" && typeof pattern === "string") ||
      kind === "project") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    ["when", "unreadable", "certainWith", "within", "exceptComparedIn"].every(optionalText) &&
    optionalList("forbid") &&
    optionalList("requireAll") &&
    optionalList("onlyIfImports") &&
    (reads === undefined || reads === "code" || reads === "strings")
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
    const { callee, pattern, when, unreadable, certainWith, forbid = [], requireAll = [] } = rule;
    const { exceptComparedIn } = rule;
    for (const source of [
      callee,
      pattern,
      when,
      unreadable,
      certainWith,
      exceptComparedIn,
      ...forbid,
      ...requireAll,
    ]) {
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
 * Blanks what is not code, keeping every line break and position: comments,
 * the text of JSX, of string and template literals, regex literals. The
 * expressions inside `${ }` and `{ }` stay code, and the backticks and `${`
 * `}` stay, so a rule can still see that a template has a substitution. The
 * name of an option in quotes loses the quotes: `"a": 1` is `a: 1`.
 */
export function blank(
  text: string,
  {
    jsx = false,
    keepStrings = false,
    onComment = (_from: number, _to: number): void => undefined,
  } = {},
): string {
  const out = text.split("");
  let i = 0;
  let previous = "";
  const hide = (from: number, to: number) => {
    for (let k = from; k < Math.min(to, out.length); k++) if (out[k] !== "\n") out[k] = " ";
  };
  const hideText = (from: number, to: number) => {
    if (!keepStrings) hide(from, to);
  };
  /** Whether a value can begin here, so that a slash starts a regex and `<` an element. */
  const valueMayStart = () =>
    previous === "" ||
    /[(,=:[!&|?{};+\-*%>~^]$/.test(previous) ||
    /\b(return|typeof|case|do|else|in|of|void|yield|await|default)$/.test(previous);

  const skipComment = (): boolean => {
    const line = text.startsWith("//", i);
    if (!line && !text.startsWith("/*", i)) return false;
    const end = text.indexOf(line ? "\n" : "*/", i + 2);
    const stop = end === -1 ? text.length : end + (line ? 0 : 2);
    hide(i, stop);
    onComment(i, stop);
    i = stop;
    return true;
  };

  const scanString = (quote: string): void => {
    let j = i + 1;
    while (j < text.length && text[j] !== quote && text[j] !== "\n") j += text[j] === "\\" ? 2 : 1;
    const isName = /^[\w$]+$/.test(text.slice(i + 1, j)) && /^\s*:/.test(text.slice(j + 1, j + 80));
    if (isName && (previous === "{" || previous === ",")) out[i] = out[j] = " ";
    else hideText(i + 1, j);
    i = j + 1;
    previous = quote;
  };

  const scanTemplate = (): void => {
    i++;
    while (i < text.length && text[i] !== "`") {
      if (text.startsWith("${", i)) scanBraces(2);
      else {
        const length = text[i] === "\\" ? 2 : 1;
        hideText(i, i + length);
        i += length;
      }
    }
    i++;
    previous = "`";
  };

  const scanRegex = (): void => {
    let j = i + 1;
    let inClass = false;
    while (j < text.length && text[j] !== "\n" && (inClass || text[j] !== "/")) {
      if (text[j] === "[") inClass = true;
      else if (text[j] === "]") inClass = false;
      j += text[j] === "\\" ? 2 : 1;
    }
    hide(i + 1, j);
    i = j + 1;
    while (i < text.length && /[a-z]/i.test(text[i]!)) i++;
    previous = "/";
  };

  /** `<T,>`, `<T extends X>` and a `<T>` that nothing closes are type parameters. */
  const elementStarts = (): boolean => {
    const [, name = "", after = ""] =
      /^<([A-Za-z][\w$.:-]*)?\s*(,|=|>|extends\b)?/.exec(text.slice(i, i + 200)) ?? [];
    if (name === "" && after !== ">") return false;
    if (after === ">") return text.includes(`</${name}`, i);
    return after === "" && name !== "const";
  };

  const scanElement = (): void => {
    i++;
    let types = 0;
    while (i < text.length) {
      const ch = text[i]!;
      if (skipComment()) continue;
      if (ch === '"' || ch === "'") {
        const end = text.indexOf(ch, i + 1);
        const stop = end === -1 ? text.length : end;
        hideText(i + 1, stop);
        i = stop + 1;
      } else if (ch === "{") scanBraces(1);
      else {
        i++;
        if (ch === "<") types++;
        else if (ch === ">" && types > 0) types--;
        else if (ch === ">") {
          if (text[i - 2] !== "/") scanChildren();
          previous = ")";
          return;
        }
      }
    }
  };

  const scanChildren = (): void => {
    while (i < text.length) {
      if (text.startsWith("</", i)) {
        const end = text.indexOf(">", i);
        i = end === -1 ? text.length : end + 1;
        return;
      }
      if (text[i] === "{") scanBraces(1);
      else if (text[i] === "<") scanElement();
      else hide(i, ++i);
    }
  };

  /** Code up to the brace that closes the one that begins here. */
  const scanBraces = (length: number): void => {
    i += length;
    previous = "{";
    scanCode(true);
  };

  const scanCode = (nested: boolean): void => {
    let depth = 0;
    while (i < text.length) {
      if (skipComment()) continue;
      const ch = text[i]!;
      if (ch === '"' || ch === "'") scanString(ch);
      else if (ch === "`") scanTemplate();
      else if (ch === "/" && valueMayStart()) scanRegex();
      else if (jsx && ch === "<" && valueMayStart() && elementStarts()) scanElement();
      else {
        const word = /^[\w$]+/.exec(text.slice(i, i + 200))?.[0] ?? ch;
        i += word.length;
        if (/\S/.test(word)) previous = word;
        if (ch === "{") depth++;
        else if (ch === "}" && depth-- === 0 && nested) return;
      }
    }
  };
  while (i < text.length) scanCode(false);
  return out.join("");
}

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
    const beside =
      source.slice(lineStart, from) + source.slice(to, lineEnd === -1 ? source.length : lineEnd);
    const last = lineOf(source, to) + (/^\s*(?:\{\s*\}\s*)?$/.test(beside) ? 1 : 0);
    // The word alone is a marker that somebody did not finish, and no sentence about it.
    const isBare = /^[\s/*]*auth-audit-ignore[\s*/]*$/.test(text);
    const found = text.matchAll(
      /auth-audit-ignore\b[ \t]*([\w-]*)\s*(?::((?:(?!auth-audit-ignore)[^])*))?/g,
    );
    return [...found].flatMap(({ 1: rule = "", 2: reason, index }) => {
      // Prose that names the marker.
      if (rule === "" && reason === undefined && !isBare) return [];
      const isComplete = rule !== "" && /[\p{L}\p{N}]/u.test(reason ?? "");
      return [{ line: start + lineOf(text, index) - 1, last, rule, isComplete }];
    });
  });
}

/** Drops the findings that a marker accepts, and reports the markers that accept nothing. */
function accepted(findings: readonly Finding[], files: readonly SourceFile[]): Finding[] {
  const byFile = new Map(files.map(({ shown, markers }) => [shown, markers]));
  const used = new Set<Marker>();
  const left = findings.filter(({ file, line, rule }) => {
    const marker = byFile
      .get(file)
      ?.find((it) => it.isComplete && it.rule === rule && it.line <= line && line <= it.last);
    if (marker !== undefined) used.add(marker);
    return marker === undefined;
  });
  for (const { shown, markers } of files)
    for (const marker of markers) {
      if (used.has(marker)) continue;
      const { id, message, fix } = marker.isComplete ? IGNORE_UNUSED : IGNORE_WITHOUT_REASON;
      left.push({
        rule: id,
        severity: "error",
        file: shown,
        line: marker.line,
        message: `${message}: auth-audit-ignore ${marker.rule}`,
        fix,
        reference: "references/quality-gates/exceptions-and-ratchets.md",
      });
    }
  return left;
}

/** The sources and manifests under the root, and what looks like one and was not read. */
function listFiles(root: string): { files: string[]; unread: string[] } {
  const files: string[] = [];
  const unread: string[] = [];
  const real = realpathSync(root);
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      const isSource =
        entry.name === "package.json" ||
        (CODE_FILE.test(entry.name) && !GENERATED.test(entry.name));
      if (entry.isDirectory()) walk(path);
      else if (!entry.isSymbolicLink()) {
        if (isSource) files.push(path);
      } else if (!existsSync(path)) {
        if (isSource) unread.push(`${relative(root, path)} (a link to nothing)`);
      } else if (!statSync(path).isDirectory()) {
        if (isSource) files.push(path);
      } else if (!`${realpathSync(path)}${sep}`.startsWith(`${real}${sep}`))
        // A folder inside the root is read at its own place.
        unread.push(`${relative(root, path)} (a link to a folder outside the root)`);
    }
  };
  walk(root);
  return { files: files.toSorted(), unread: unread.toSorted() };
}

/** The path of a module without its extension; `policy/index.ts` is `policy`. */
const moduleOf = (path: string): string =>
  path.replace(CODE_FILE, "").replace(/(?:^|[\\/])index$/, "");

const lineOf = (code: string, index: number): number => code.slice(0, index).split("\n").length;

/** Where the call whose "(" is at `open` ends, or undefined if it is unclosed. */
function endOfCall(code: string, open: number): number | undefined {
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return undefined;
}

/** The brackets that are open at a position, the innermost last. */
function openAt(code: string, index: number): number[] {
  const open: number[] = [];
  for (let i = 0; i < index; i++) {
    const ch = code[i]!;
    if ("([{".includes(ch)) open.push(i);
    else if (")]}".includes(ch)) open.pop();
  }
  return open;
}

/** What may follow a whole value: the end, a separator, a cast, or a line that does not go on. */
const VALUE_ENDS = /^\s*(?:$|[;,)\]}]|(?:as|satisfies)\b)|^[^\S\n]*\n(?!\s*[.[(?&|+*/=<-])/;

/** Whether the function whose parameters close at `close` has `at` in its body, and where that begins. */
function bodyAround(code: string, close: number, at: number): number | undefined {
  const arrow = /^\s*(?::[^;{}=]*)?(=>\s*)?/.exec(code.slice(close, close + 400))!;
  const start = close + arrow[0].length;
  let end = code[start] === "{" ? endOfCall(code, start) : undefined;
  if (code[start] !== "{") {
    if (arrow[1] === undefined) return undefined;
    let depth = 0;
    for (end = start; end < code.length; end++) {
      const ch = code[end]!;
      if ("([{".includes(ch)) depth++;
      else if (")]}".includes(ch) && depth-- === 0) break;
      else if (depth === 0 && (ch === "," || ch === ";")) break;
    }
  }
  return start <= at && at < (end ?? code.length) ? start : undefined;
}

/**
 * Where the value begins that a name has at a position, when the nearest binding of that name
 * is a const. A parameter, a `let`, a destructured name and an import have no value to read.
 */
function constValue(code: string, name: string, at: number): number | undefined {
  const word = `(?<![\\w$.])${literally(name)}(?![\\w$])`;
  if (!new RegExp(`\\bconst\\s+${word}`).test(code)) return undefined;
  const around = openAt(code, at);
  let nearest: { readonly scope: number; readonly value: number | undefined } | undefined;
  const bind = (scope: number, value: number | undefined) => {
    if (nearest === undefined || scope > nearest.scope) nearest = { scope, value };
  };
  for (const match of code.matchAll(new RegExp(word, "g"))) {
    const open = openAt(code, match.index);
    const after = match.index + name.length;
    const declared = /\b(const|let|var)\s+$/.exec(code.slice(0, match.index).slice(-40));
    const pattern = open.findLast((it) =>
      /\b(?:const|let|var)\s+$/.test(code.slice(0, it).slice(-40)),
    );
    if (declared !== null || pattern !== undefined) {
      const block = open.findLast((it) => code[it] === "{" && it < (pattern ?? Infinity)) ?? -1;
      if (block !== -1 && !around.includes(block)) continue;
      const value = /^\s*(?::[^=;]*)?=(?![=>])\s*/.exec(code.slice(after, after + 400));
      bind(
        block,
        declared?.[1] === "const" && value !== null ? after + value[0].length : undefined,
      );
      continue;
    }
    if (/^\s*=>/.test(code.slice(after, after + 40))) {
      const body = bodyAround(code, after, at);
      if (body !== undefined) bind(body, undefined);
    }
    for (const it of open) {
      if (code[it] !== "(" || /\b(?:if|while|switch|with)\s*$/.test(code.slice(0, it).slice(-40)))
        continue;
      const close = endOfCall(code, it);
      const body = close === undefined ? undefined : bodyAround(code, close + 1, at);
      if (body !== undefined) bind(body, undefined);
    }
  }
  return nearest?.value;
}

/** The parts between the commas of an object literal, with their places. */
function entriesOf(code: string, open: number, close: number): (readonly [number, number])[] {
  const entries: (readonly [number, number])[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open + 1; i <= close; i++) {
    const ch = code[i]!;
    if (i === close || (ch === "," && depth === 0)) {
      entries.push([start, i]);
      start = i + 1;
    } else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) depth--;
  }
  return entries;
}

const PROPERTY = /^\s*([\w$]+)\s*(?::\s*|$)/;
const SPREAD = /^\s*\.\.\.\s*/;

/**
 * The object that stands at a position, as text with every const object of the file in its place.
 * Undefined when it is no object literal and no const that holds one.
 */
function objectAt(
  code: string,
  start: number,
  end: number,
  seen: readonly string[] = [],
): string | undefined {
  const from = start + /^\s*/.exec(code.slice(start, end))![0].length;
  const name = /^[\w$]+/.exec(code.slice(from, end))?.[0];
  if (name !== undefined) {
    if (seen.includes(name) || !VALUE_ENDS.test(code.slice(from + name.length, end)))
      return undefined;
    const value = constValue(code, name, from);
    if (value === undefined) return undefined;
    const object = objectAt(code, value, code.length, [...seen, name]);
    // What is assigned to it later is not in the literal.
    const word = `(?<![\\w$.])${literally(name)}`;
    const changed = new RegExp(
      `${word}\\s*(?:\\.\\s*[\\w$]+\\s*|\\[[^\\]]*\\]\\s*)+=(?![=>])|\\bObject\\s*\\.\\s*assign\\s*\\(\\s*${literally(name)}\\b`,
    ).test(code);
    return changed ? object?.replace(/\}$/, `, ...${name} }`) : object;
  }
  const close = code[from] === "{" ? endOfCall(code, from) : undefined;
  if (close === undefined || close >= end || !VALUE_ENDS.test(code.slice(close + 1, end)))
    return undefined;
  const parts: { readonly key: string | undefined; readonly text: string }[] = [];
  const add = (key: string | undefined, text: string) => {
    const earlier = key === undefined ? -1 : parts.findIndex((part) => part.key === key);
    // The later of two values of one name counts.
    if (earlier !== -1) parts.splice(earlier, 1);
    parts.push({ key, text });
  };
  for (const [first, last] of entriesOf(code, from, close)) {
    const text = code.slice(first, last);
    const spread = SPREAD.exec(text);
    if (spread !== null) {
      const object = objectAt(code, first + spread[0].length, last, seen);
      if (object === undefined) add(undefined, text);
      else
        for (const [a, b] of entriesOf(object, 0, object.length - 1)) {
          const part = object.slice(a, b);
          add(PROPERTY.exec(part)?.[1], part);
        }
      continue;
    }
    const property = PROPERTY.exec(text);
    const key = property?.[1];
    if (property === null || key === undefined) {
      add(undefined, text);
      continue;
    }
    const value = text.includes(":") ? first + property[0].length : first + text.indexOf(key);
    const object = objectAt(code, value, last, seen);
    add(key, object === undefined ? text : ` ${key}: ${object}`);
  }
  return `{${parts.map((part) => part.text).join(",")}}`;
}

/** Whether an option may stand where this audit cannot read, on the way to the object `within`. */
function isUnread(options: string, within: string): boolean {
  if (options.trim() === "") return false;
  let object = options;
  for (const step of [...within.split("."), undefined]) {
    if (!object.startsWith("{")) return true;
    const entries = entriesOf(object, 0, object.length - 1).map(([a, b]) => object.slice(a, b));
    const at =
      step === undefined
        ? -1
        : entries.findLastIndex((entry) => PROPERTY.exec(entry)?.[1] === step);
    if (entries.slice(at + 1).some((entry) => SPREAD.test(entry))) return true;
    if (at === -1) return false;
    object = entries[at]!.replace(PROPERTY, "").trim();
  }
  return false;
}

const ORGANIZATION = "(?:organi[sz]ation|org|workspace|tenant)_?[iI]d";

/**
 * Whether the value read at a position is compared with the organization column of such a table:
 * `eq(member.organizationId, it)`, with the table given to the callback of `query.member.find...`,
 * or `member.find...({ where: { organizationId: it } })`.
 */
function isComparedIn(code: string, index: number, tables: string): boolean {
  const open = openAt(code, index);
  const inner = open.at(-1);
  if (inner === undefined) return false;
  const table = new RegExp(`(?:^|\\.)(?:${tables})$`);
  const calleeOf = (bracket: number) =>
    /([\w$.?!\s]+)$/
      .exec(code.slice(Math.max(0, bracket - 200), bracket))?.[1]
      ?.replace(/[\s?!]/g, "");
  const query = open
    .filter((it) => code[it] === "(")
    .map((it) => /([\w$.]+)\.(?:find\w*|count)$/.exec(calleeOf(it) ?? "")?.[1])
    .findLast((it) => it !== undefined);
  const inQuery = query !== undefined && table.test(query);
  const close = endOfCall(code, inner);
  if (close === undefined) return false;
  const entries = entriesOf(code, inner, close);
  const own = entries.findIndex(([a, b]) => a <= index && index < b);
  const text = entries.map(([a, b]) => code.slice(a, b).trim());
  if (code[inner] === "(") {
    if (!/(?:^|\.)eq$/.test(calleeOf(inner) ?? "") || !/^[\w$.?!\s]+$/.test(text[own] ?? ""))
      return false;
    const column = new RegExp(`^([\\w$.]+)\\.${ORGANIZATION}$`).exec(text[1 - own] ?? "")?.[1];
    if (column === undefined) return false;
    return table.test(column) || (inQuery && !column.includes("."));
  }
  return (
    inQuery &&
    new RegExp(`^${ORGANIZATION}\\s*:\\s*[\\w$.?!\\s]+$`).test(text[own] ?? "") &&
    /(?:\bwhere|\w_\w+)\s*:\s*$/.test(code.slice(0, inner).slice(-80))
  );
}

function importsOf(code: string, raw: string): Map<string, boolean> {
  const modules = new Map<string, boolean>();
  // Module names are string text, blanked in `code`: read them from the raw text at the same places.
  const statement =
    /\b(?:(import\s+type\b[^;"']*?\bfrom|import\s*\{(?:\s*type\s+[^,{}]+,?)+\s*\}\s*from)|from|import|require)\s*\(?\s*(["'])/g;
  for (const match of code.matchAll(statement)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf(match[2]!, start);
    if (end <= start) continue;
    const name = raw.slice(start, end);
    modules.set(name, modules.get(name) === true || match[1] === undefined);
  }
  return modules;
}

/** What the imports of a file call by another name: `bearer as b`, `* as plugins`. */
function localNames(code: string): { aliases: (readonly [string, string])[]; spaces: string[] } {
  const clause =
    /\bimport\s([^;"'()]*?)\bfrom\b|([\w$]+|\{[^{}]*\})\s*=\s*(?:await\s+import|require)\s*\(/g;
  const aliases: (readonly [string, string])[] = [];
  const spaces: string[] = [];
  for (const [, imported, assigned] of code.matchAll(clause)) {
    if (assigned?.startsWith("{") === false) spaces.push(assigned);
    for (const [, name = "", local = ""] of (imported ?? assigned ?? "").matchAll(
      /([\w$]+|\*)\s*(?:\bas\s|\sas\s|:)\s*([\w$]+)/g,
    )) {
      if (name === "*") spaces.push(local);
      else aliases.push([name, local]);
    }
  }
  return { aliases, spaces };
}

const found = (rule: Rule, file: string, line: number): Finding => ({
  rule: rule.id,
  severity: rule.severity,
  file,
  line,
  message: rule.message,
  fix: rule.fix,
  reference: rule.reference,
});

/** A name as a pattern. */
const literally = (name: string): string => name.replaceAll("$", "\\$");

function checkFile(file: SourceFile, rules: readonly Rule[], unread: Set<string>): Finding[] {
  const findings: Finding[] = [];
  const modules = [...file.imports.keys()];
  const { aliases, spaces } = localNames(file.code);
  for (const rule of rules) {
    const isOf = (name: string) => modules.some((it) => it === name || it.startsWith(`${name}/`));
    if (rule.onlyIfImports?.some(isOf) === false) continue;
    const code = rule.reads === "strings" ? file.withStrings : file.code;
    if (rule.pattern !== undefined) {
      for (const match of code.matchAll(new RegExp(rule.pattern, "g")))
        if (
          rule.exceptComparedIn === undefined ||
          !isComparedIn(file.code, match.index, rule.exceptComparedIn)
        )
          findings.push(found(rule, file.shown, lineOf(code, match.index)));
    }
    if (rule.callee !== undefined) {
      const callee = new RegExp(`^(?:${rule.callee})$`);
      const locals = aliases.filter(([name]) => callee.test(name)).map(([, local]) => local);
      const names = [rule.callee, ...locals.map(literally)].join("|");
      const space =
        spaces.length === 0 ? "" : `(?:(?:${spaces.map(literally).join("|")})\\s*\\.\\s*)?`;
      const call = new RegExp(
        `(?<![\\w.$]|\\bfunction\\s+)${space}(?:${names})\\s*(?:<[^()]*>)?\\s*\\(`,
        "g",
      );
      // Found without the text of strings: a bracket in a string closes nothing.
      for (const match of file.code.matchAll(call)) {
        const open = match.index + match[0].length - 1;
        const end = endOfCall(file.code, open);
        // A body after the brackets: the declaration of a method with that name.
        if (
          end === undefined ||
          /^\)\s*(?::\s*\w[^;(){}=?]*)?\{/.test(file.code.slice(end, end + 200))
        )
          continue;
        const written = code.slice(open + 1, end);
        const args =
          rule.within === undefined ? written : (objectAt(file.code, open + 1, end) ?? written);
        if (rule.when !== undefined && !new RegExp(rule.when).test(args)) continue;
        const forbidden = rule.forbid?.some((pattern) => new RegExp(pattern).test(args));
        const missing = rule.requireAll?.some((pattern) => !new RegExp(pattern).test(args));
        if (
          rule.within !== undefined &&
          rule.unreadable === undefined &&
          missing === true &&
          forbidden !== true &&
          isUnread(args, rule.within)
        ) {
          const line = lineOf(code, match.index);
          unread.add(`${file.shown}:${line} (options of ${rule.callee}() that stand elsewhere)`);
          continue;
        }
        // A rule without a condition on the arguments forbids the call itself.
        const always = rule.forbid === undefined && rule.requireAll === undefined;
        if (always || forbidden === true || missing === true) {
          const finding = found(rule, file.shown, lineOf(code, match.index));
          const hidden =
            forbidden !== true &&
            rule.unreadable !== undefined &&
            new RegExp(rule.unreadable).test(args);
          const isCertain =
            rule.certainWith === undefined || new RegExp(rule.certainWith).test(args);
          const doubt = hidden
            ? "Part of the options stands elsewhere and was not read. Check there: "
            : "Nothing in this call makes it happen yet. When something does: ";
          findings.push(
            hidden || !isCertain
              ? { ...finding, severity: "warning", message: doubt + finding.message }
              : finding,
          );
        }
      }
    }
  }
  return findings;
}

/** Statements that need more than one file. */
function checkProject(
  files: readonly SourceFile[],
  tests: readonly SourceFile[],
  manifests: readonly Manifest[],
  rules: readonly Rule[],
): Finding[] {
  const findings: Finding[] = [];
  const report = (id: string, file: string, line: number) => {
    const rule = rules.find((entry) => entry.kind === "project" && entry.id === id);
    if (rule !== undefined) findings.push(found(rule, file, line));
  };

  const own = new Set(manifests.map(({ name }) => name));
  const foreign = new Set(
    manifests.flatMap(({ dependencies }) =>
      dependencies
        .filter(
          ([name, version]) => !own.has(name) && !/^(?:workspace|file|link):/.test(String(version)),
        )
        .map(([name]) => name),
    ),
  );
  /** A path is compared as a path; an alias or a package of the project by its last part. */
  const isImported = (policy: string, by: readonly SourceFile[]): boolean =>
    by.some((test) =>
      [...test.imports].some(([name, isValue]) => {
        if (!isValue) return false;
        if (name.startsWith(".")) return moduleOf(join(dirname(test.shown), name)) === policy;
        const packageName = /^(?:@[^/]+\/)?[^/]+/.exec(name)?.[0] ?? name;
        return !foreign.has(packageName) && basename(moduleOf(name)) === basename(policy);
      }),
    );
  // What stands between a test and the policy: `authFixture.ts`, `test-helpers.ts`.
  const helpers = files.filter(
    ({ shown }) =>
      /fixture|helper|harness/i.test(basename(shown)) && isImported(moduleOf(shown), tests),
  );
  const isTested = (policy: string): boolean => isImported(policy, [...tests, ...helpers]);
  for (const file of files) {
    const policy = moduleOf(file.shown);
    // A component or a page with the name is no policy.
    if (/\.[jt]sx$/.test(file.shown)) continue;
    if (!POLICY.test(basename(policy)) || isTested(policy)) continue;
    if (/\bexport\s+(?:const|(?:async\s+)?function)\b/.test(file.code))
      report("policy-without-test", file.shown, 0);
  }

  for (const { shown, text, dependencies, scripts } of manifests) {
    const script = scripts.find((it) => typeof it === "string" && it.includes(OLD_CLI));
    if (dependencies.some(([name]) => name === OLD_CLI))
      report("old-cli", shown, lineOf(text, text.indexOf(`"${OLD_CLI}"`)));
    else if (script !== undefined)
      report("old-cli", shown, lineOf(text, Math.max(0, text.indexOf(JSON.stringify(script)))));
  }
  return findings;
}

/** `undefined` for a file that is no JSON object: nothing in it can be judged. */
function readManifest(shown: string, text: string): Manifest | undefined {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return undefined;
  }
  if (!isRecord(json)) return undefined;
  const entries = (key: string) => (isRecord(json[key]) ? Object.entries(json[key]) : []);
  return {
    shown,
    text,
    name: json["name"],
    dependencies: DEPENDENCIES.flatMap(entries),
    scripts: entries("scripts").map(([, script]) => script),
  };
}

/** Runs a step on the file system. What it cannot read is an input error, not a finding. */
function reading<Result>(step: () => Result): Result {
  try {
    return step();
  } catch (error) {
    throw new InputError(`cannot read: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** The findings as text: one entry for a rule in a file, and what a rule says only once. */
function textOf(findings: readonly Finding[]): string {
  const said = new Set<string>();
  const entries = Map.groupBy(findings, (it) => `${it.rule}\n${it.message}\n${it.file}`);
  return [...entries.values()]
    .map((same) => {
      const { file, line, severity, rule, message, fix, reference } = same[0]!;
      const more = same.slice(1).map((it) => it.line);
      const entry =
        `${line > 0 ? `${file}:${line}` : file}  ${severity}  ${rule}` +
        (more.length > 0 ? `\n  and ${more.length} more here: lines ${more.join(", ")}` : "");
      if (said.has(rule + message)) return `${entry}\n`;
      said.add(rule + message);
      return `${entry}\n  ${message}\n  fix: ${fix} (${reference})\n`;
    })
    .join("");
}

function main(): number {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `auth-audit: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`,
    );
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
    const sources: SourceFile[] = [];
    const manifests: Manifest[] = [];
    const { files: paths, unread } = reading(() => listFiles(options.root));
    for (const path of paths) {
      const raw = reading(() => readFileSync(path, "utf8"));
      const shown = relative(options.root, path);
      if (basename(path) === "package.json") {
        const manifest = readManifest(shown, raw);
        if (manifest === undefined) unread.push(`${shown} (no JSON object)`);
        else manifests.push(manifest);
        continue;
      }
      // In a .ts file `<T>value` is a type assertion.
      const jsx = !path.endsWith(".ts");
      const comments: (readonly [number, number])[] = [];
      const code = blank(raw, { jsx, onComment: (from, to) => comments.push([from, to]) });
      sources.push({
        shown,
        code,
        withStrings: blank(raw, { jsx, keepStrings: true }),
        imports: importsOf(code, raw),
        markers: markersIn(raw, comments),
      });
    }
    const isTest = (file: SourceFile) =>
      TEST_FILE.test(file.shown) ||
      [...file.imports.keys()].some((name) => BROWSER_DRIVER.test(name));
    const files = sources.filter((file) => !isTest(file));
    const tests = sources.filter(isTest);
    for (const note of unread) console.error(`auth-audit: not read: ${note}`);
    if (!files.some((file) => [...file.imports.keys()].some((name) => CONCERNS_AUTH.test(name))))
      throw new InputError(`no file under ${options.root} imports better-auth or hono`);

    const unreadCalls = new Set<string>();
    const findings = accepted(
      [
        ...files.flatMap((file) => checkFile(file, rules, unreadCalls)),
        ...checkProject(files, tests, manifests, rules),
      ],
      files,
    );
    for (const note of unreadCalls) console.error(`auth-audit: not read: ${note}`);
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
          { root: options.root, files: files.length, errors, warnings, findings },
          null,
          2,
        ),
      );
    else {
      process.stdout.write(textOf(findings));
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings`);
    }
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`auth-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
