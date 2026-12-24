#!/usr/bin/env bun
/**
 * Scans the source of a Hono project for breaks of the rules of the topic
 * hono and for Hono 4 APIs that version 5 removed or deprecated.
 *
 *   bun hono-audit.ts [<dir> | --root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/hono/audit-rules.json (next to this
 * script in the skill), reads every .ts, .tsx, .mts, .cts, .js and .mjs
 * file under the root, linked folders included (node_modules, dist, build,
 * coverage, out and hidden folders are skipped), and checks each rule on the
 * text without comments. Text inside a string is no call. It also reads the
 * package.json files and the tsconfig*.json files of the root.
 *
 * A rule about Hono 5 (`minMajor`) is skipped, and the number of skipped
 * rules is printed to stderr, in a package that uses an older version: its
 * repair would not run there. The version is the one of the nearest
 * package.json that names hono: its range, else the catalog, else the
 * installed package. When none of them tells it, stderr says so.
 *
 * The rules about the types of the RPC client (`rpc`) apply only where the
 * project has one: something imports hono/client or hono/testing, or a file
 * exports the type of its app. The rule about the environment looks only at
 * packages that name hono, when some do, and the rule about c.env not at a
 * package with a wrangler file: c.env holds the settings there. As text, a
 * rule is printed once for each file, with every line; --json prints each
 * finding.
 *
 * The rule cors-reflects-origin reads the origin function of a cors() with
 * credentials: true. It is an error when nothing in the function compares the
 * origin, and a warning when only one way through it returns the origin
 * without a comparison. A comparison is a list, a set, ===, a function of the
 * project or a pattern. Whether it is a good one (startsWith, a loose pattern)
 * is not judged, except endsWith with a text that begins with neither a dot
 * nor a scheme: it fits foreign sites and counts as none.
 *
 * The rule raw-request-read leaves out a read that a schema checks at once: an
 * argument of parse or safeParse (also Async, also as a field of an object
 * there), or a value whose first use after it is such an argument. JSON.parse and
 * other readers of a format check nothing and do not count.
 *
 * Limits: the context is known by the names c, ctx and context; options and
 * handlers that come from another file are not followed (missing options are
 * then a warning).
 *
 * A finding is a question to answer, not a verdict: the scan reads text
 * with patterns and cannot see types. Read the reference a finding names.
 * It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  findings of severity error were found (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source file under the
 *      root, unreadable rule list), or a file or a call could not be read:
 *      stderr names it, and the findings of the rest are printed
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "text" | "call" | "project";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly pattern?: string;
  readonly callee?: string;
  /** Callees that count only when the file imports them from this module. */
  readonly imported?: Readonly<Record<string, string>>;
  readonly maxArgs?: number;
  readonly requireAll?: readonly string[];
  readonly requireKeys?: readonly string[];
  /** The position of the options object that must hold `requireKeys`. */
  readonly optionsAt?: number;
  readonly forbid?: readonly string[];
  readonly unless?: string;
  /** Only calls whose arguments match. */
  readonly when?: string;
  /** A name of Hono in `pattern`: skipped where the file takes it from elsewhere. */
  readonly name?: string;
  /** Only in a file that names Hono. */
  readonly inHonoFile?: boolean;
  /** Only in packages that name hono, when some package of the project does. */
  readonly inHonoPackage?: boolean;
  /** Not in a package that runs on Cloudflare Workers. */
  readonly notOnWorkers?: boolean;
  /** Only in a project with an RPC client or an exported app type. */
  readonly rpc?: boolean;
  /** Only calls of cors() whose origin function returns the origin of any caller. */
  readonly reflectsOrigin?: boolean;
  readonly files?: "source" | "all";
  readonly skipFiles?: string;
  /** Not a match whose value a schema checks at once: an argument of parse or safeParse. */
  readonly unlessParsed?: boolean;
  /** The first major version of hono that the rule is true for. */
  readonly minMajor?: number;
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

interface Package {
  /** The folder of the nearest package.json, or the root. */
  readonly dir: string;
  /** The package.json that names hono, at or above `dir`. */
  readonly manifest: string | undefined;
  /** Undefined when hono is not named or its version cannot be told. */
  readonly major: number | undefined;
}

interface SourceFile {
  readonly shown: string;
  readonly isTest: boolean;
  readonly pkg: Package;
  /** The path from the folder of its package. */
  readonly inPackage: string;
  /** The text with comments replaced by spaces; positions are kept. */
  readonly code: string;
  /** `code` with the content of strings and regular expressions replaced too. */
  readonly bare: string;
  readonly namesHono: boolean;
  /** Local name to the module and the name it is imported from. */
  readonly imports: ReadonlyMap<string, { readonly module: string; readonly name: string }>;
}

class InputError extends Error {}

/** What could not be read: the run is then not complete, and the exit code is 2. */
const unread: string[] = [];

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun hono-audit.ts [<dir>] [options]

Scans a Hono project for breaks of the rules of the topic hono and for
Hono 4 APIs removed or deprecated in Hono 5. Changes nothing.

  --root <dir>    the project folder to scan, also as <dir> (default: the current directory)
  --rules <file>  another rule list (default: assets/hono/audit-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error or something that could not be read.`;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;
const TEST_FILE = /(\.(test|spec|journey)\.[cm]?[jt]sx?$)|((^|\/)(tests?|__tests__|e2e)\/)/;
const HONO_MODULE = /^@?hono(?:$|[/-])/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, hono-audit.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const options = {
    root: process.cwd(),
    rules: join(import.meta.dir, "../../assets/hono/audit-rules.json"),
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

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

const isOptional = (value: unknown, type: string): boolean =>
  value === undefined || typeof value === type;

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { severity, kind, files, imported } = value;
  return (
    ["id", "message", "fix", "reference"].every((key) => typeof value[key] === "string") &&
    (severity === "error" || severity === "warning") &&
    (kind === "text" || kind === "call" || kind === "project") &&
    ["pattern", "callee", "unless", "when", "name", "skipFiles"].every((key) =>
      isOptional(value[key], "string"),
    ) &&
    ["maxArgs", "optionsAt", "minMajor"].every((key) => isOptional(value[key], "number")) &&
    ["requireAll", "requireKeys", "forbid"].every(
      (key) => value[key] === undefined || isStringList(value[key]),
    ) &&
    (imported === undefined || (isRecord(imported) && isStringList(Object.values(imported)))) &&
    ["inHonoFile", "inHonoPackage", "notOnWorkers", "rpc", "reflectsOrigin", "unlessParsed"].every(
      (key) => isOptional(value[key], "boolean"),
    ) &&
    (files === undefined || files === "source" || files === "all")
  );
}

/** The version range of hono in the dependencies, the dev or the peer dependencies. */
function honoSpec(manifest: Record<string, unknown>): string | undefined {
  for (const field of ["dependencies", "devDependencies", "peerDependencies"]) {
    const dependencies = manifest[field];
    const spec = isRecord(dependencies) ? dependencies["hono"] : undefined;
    if (typeof spec === "string") return spec;
  }
  return undefined;
}

function loadRules(file: string): Rule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rule list ${file}: ${String(error)}`);
  }
  const rules = isRecord(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(rules)) throw new InputError(`${file}: no "rules" array`);
  const checked: Rule[] = [];
  for (const rule of rules) {
    if (!isRule(rule))
      throw new InputError(`${file}: malformed rule ${JSON.stringify(rule).slice(0, 80)}`);
    checked.push(rule);
  }
  return checked;
}

/** The last word before a `/` that starts a regular expression, not a division. */
const BEFORE_REGEX =
  /^(?:|[(,=:[!&|?{;+\-*%~^>]|return|typeof|case|in|of|delete|void|throw|else|do|await|yield)$/;
const TOKENS = {
  comment: /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/y,
  // A quote without its partner on the line is text of JSX, not a string.
  string: /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/y,
  regex: /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/y,
  template: /(?:\\[\s\S]|\$(?!\{)|[^\\`$])*(?:`|\$\{|$)/y,
  word: /[\w$]+/y,
};

const blank = (part: string): string => part.replaceAll(/[^\n]/g, " ");

const quoted = (part: string): string =>
  `${part.slice(0, 1)}${blank(part.slice(1, -1))}${part.slice(-1)}`;

/** Blanks the comments (`code`), and also the content of strings and regular expressions (`bare`). */
function readText(text: string): { readonly code: string; readonly bare: string } {
  let code = "";
  let bare = "";
  let last = "";
  let braces = 0;
  /** The brace depth at which the `}` of each open `${` stands. */
  const templates: number[] = [];
  const at = (token: RegExp): string | undefined => {
    token.lastIndex = code.length;
    return token.exec(text)?.[0];
  };
  const add = (part: string, shown = part): void => {
    code += part;
    bare += shown;
  };
  const template = (): void => {
    const part = at(TOKENS.template) ?? "";
    const isOpen = part.endsWith("${");
    const end = isOpen ? "${" : part.slice(-1);
    add(part, blank(part.slice(0, part.length - end.length)) + end);
    if (isOpen) templates.push(braces);
    last = isOpen ? "{" : "`";
  };

  while (code.length < text.length) {
    const ch = text.charAt(code.length);
    const comment = ch === "/" ? at(TOKENS.comment) : undefined;
    const regex = ch === "/" && BEFORE_REGEX.test(last) ? at(TOKENS.regex) : undefined;
    const string = ch === '"' || ch === "'" ? at(TOKENS.string) : undefined;
    const word = at(TOKENS.word);
    if (comment !== undefined) add(blank(comment));
    else if (regex !== undefined || string !== undefined) {
      const part = regex ?? string ?? "";
      add(part, quoted(part));
      last = '"';
    } else if (word !== undefined) {
      add(word);
      last = word;
    } else {
      add(ch);
      if (ch === "`") template();
      else if (ch === "}" && templates.at(-1) === braces) {
        templates.pop();
        template();
      } else {
        if (ch === "{") braces++;
        if (ch === "}") braces--;
        if (ch.trim() !== "") last = ch;
      }
    }
  }
  return { code, bare };
}

/** Every source file under the root. A linked folder is read once, wherever it leads. */
function listFiles(root: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const walk = (dir: string) => {
    const real = realpathSync(dir);
    if (seen.has(real)) return;
    seen.add(real);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      const isCode = CODE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts");
      const isFolder =
        entry.isDirectory() ||
        (entry.isSymbolicLink() && existsSync(path) && statSync(path).isDirectory());
      if (!isFolder) {
        if (isCode) found.push(path);
        continue;
      }
      try {
        walk(path);
      } catch (error) {
        unread.push(`${relative(root, path)}: ${messageOf(error)}`);
      }
    }
  };
  walk(root);
  return found.toSorted();
}

function importsOf(code: string): SourceFile["imports"] {
  const imports = new Map<string, { module: string; name: string }>();
  for (const [, names = "", module = ""] of code.matchAll(
    /\bimport\s+(?:type\s+)?(?:[\w$]+\s*,\s*)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g,
  )) {
    for (const part of names.split(",")) {
      const [name = "", local = name] = part
        .trim()
        .replace(/^type\s+/, "")
        .split(/\s+as\s+/);
      if (name !== "") imports.set(local, { module, name });
    }
  }
  return imports;
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split("\n").length;

/** The position after the type arguments that open at `open`, or undefined when they are none. */
function afterTypeArguments(bare: string, open: number): number | undefined {
  let angles = 0;
  let brackets = 0;
  for (let i = open; i < bare.length; i++) {
    const ch = bare.charAt(i);
    if ("([{".includes(ch)) brackets++;
    else if (")]}".includes(ch)) {
      if (--brackets < 0) return undefined;
    } else if (ch === "<") angles++;
    else if (ch === ">" && bare[i - 1] !== "=" && --angles === 0) return i + 1;
    else if ((ch === ";" && brackets === 0) || /^(?:&&|\|\|)/.test(bare.slice(i, i + 2)))
      return undefined;
  }
  return undefined;
}

interface Call {
  readonly index: number;
  readonly args: readonly string[];
}

/** The arguments of the call whose "(" is at `open`, and the position after its ")". */
function argumentsAt(file: SourceFile, open: number): { args: string[]; end: number } | undefined {
  const { bare, code } = file;
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let i = open; i < bare.length; i++) {
    const ch = bare.charAt(i);
    if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) {
      if (--depth > 0) continue;
      const last = code.slice(start, i).trim();
      // `f()` has no argument; a trailing comma `f(a,)` adds none.
      if (last !== "") args.push(last);
      return { args, end: i + 1 };
    } else if (ch === "," && depth === 1) {
      args.push(code.slice(start, i).trim());
      start = i + 1;
    } else if (ch === "<" && /[\w$]<[^\s=]/.test(bare.slice(i - 1, i + 2)))
      i = (afterTypeArguments(bare, i) ?? i + 1) - 1;
  }
  return undefined;
}

/** The calls of the callees (a pattern), with or without type arguments. */
function callsOf(file: SourceFile, callee: string): Call[] {
  const calls: Call[] = [];
  for (const match of file.bare.matchAll(
    new RegExp(`(?<![\\w.$])(?:${callee})\\s*(?=[<(])`, "g"),
  )) {
    if (/\bfunction\s*\*?\s*$/.test(file.bare.slice(0, match.index))) continue;
    let open: number | undefined = match.index + match[0].length;
    if (file.bare[open] === "<") {
      open = afterTypeArguments(file.bare, open);
      if (open === undefined) continue;
      while (/\s/.test(file.bare.charAt(open))) open++;
      if (file.bare[open] !== "(") continue;
    }
    const read = argumentsAt(file, open);
    if (read === undefined)
      unread.push(`${file.shown}:${lineOf(file.code, match.index)}: the call has no end`);
    // `cors(options) {` is the definition of a method.
    else if (!/^\s*\{/.test(file.bare.slice(read.end)))
      calls.push({ index: match.index, args: read.args });
  }
  return calls;
}

/** What the file calls a function of Hono: its alias, or nothing when the name is not Hono's. */
function localNames(file: SourceFile, name: string): string[] {
  const aliases = [...file.imports]
    .filter(([, from]) => from.name === name && HONO_MODULE.test(from.module))
    .map(([local]) => local);
  if (aliases.length > 0) return aliases;
  const isOther =
    file.imports.has(name) ||
    new RegExp(`\\b(?:function\\s*\\*?|const|let|class)\\s+${name}\\b`).test(file.bare);
  return isOther ? [] : [name];
}

/** `{c}` in a pattern is the context. Other names than `c` count only where Hono is named. */
const withContext = (file: SourceFile, pattern: string): string =>
  pattern.replaceAll("{c}", file.namesHono ? "(?:c|ctx|context)" : "c");

/** The callees of a rule in this file, as one pattern; undefined when it has none. */
function calleeIn(file: SourceFile, rule: Pick<Rule, "callee" | "imported">): string | undefined {
  const callee = rule.callee ?? "";
  const names = /^[\w|]+$/.test(callee)
    ? callee.split("|").flatMap((name) => localNames(file, name))
    : [withContext(file, callee)];
  for (const [local, { module, name }] of file.imports)
    if (rule.imported?.[name] === module) names.push(local);
  return names.length === 0
    ? undefined
    : names.map((name) => name.replaceAll("$", "\\$")).join("|");
}

const SERVE = { callee: "Bun\\.serve", imported: { serve: "bun" } };

const hasKey = (text: string, key: string): boolean =>
  new RegExp(`(?<![\\w.$])["']?(?:${key})["']?\\s*(?:[:,}(]|$)`).test(text);

/** Whether the options hold the keys; "hidden" when they come from somewhere that is not seen. */
function keysIn(file: SourceFile, rule: Rule, args: readonly string[]): "yes" | "no" | "hidden" {
  const isComplete = (text: string) => (rule.requireKeys ?? []).every((key) => hasKey(text, key));
  const options = args.length > (rule.optionsAt ?? 0) ? (args.at(-1) ?? "") : "";
  if (rule.requireKeys === undefined || (options !== "" && isComplete(options))) return "yes";
  if (options === "") return "no";
  let text = options;
  for (const [, name = ""] of options.matchAll(/(?:^|\.\.\.)\s*([\w$]+)/g)) {
    const declared = new RegExp(
      `\\b(?:const|let)\\s+${name.replaceAll("$", "\\$")}\\b[^=;]*=\\s*(?=\\{)`,
    ).exec(file.bare);
    const value =
      declared === null ? undefined : argumentsAt(file, declared.index + declared[0].length);
    if (value === undefined) return "hidden";
    text += `,${value.args.join(",")},`;
  }
  if (isComplete(text)) return "yes";
  return options.startsWith("{") || /^[\w$]+$/.test(options) ? "no" : "hidden";
}

/** The parts of a text between the separators that stand outside of brackets. */
function splitOutside(bare: string, isEnd: (at: number) => number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < bare.length; i++) {
    if ("([{".includes(bare.charAt(i))) depth++;
    else if (")]}".includes(bare.charAt(i))) depth--;
    const length = depth === 0 ? isEnd(i) : 0;
    if (length === 0) continue;
    parts.push(bare.slice(start, i));
    start = i + length;
    i = start - 1;
  }
  return [...parts, bare.slice(start)];
}

const splitAt = (bare: string, ...separators: string[]): string[] =>
  splitOutside(bare, (at) => separators.find((it) => bare.startsWith(it, at))?.length ?? 0);

/** Where the bracket that opens at `open` closes; the end of the text when it does not. */
function closeOf(bare: string, open: number): number {
  let depth = 0;
  for (let i = open; i < bare.length; i++) {
    if ("([{".includes(bare.charAt(i))) depth++;
    else if (")]}".includes(bare.charAt(i)) && --depth === 0) return i;
  }
  return bare.length;
}

/** The end of the statement or the value that begins at `from`; a line break ends it too. */
function endOfValue(bare: string, from: number): number {
  for (let i = from; i < bare.length; i++) {
    const ch = bare.charAt(i);
    if ("([{".includes(ch)) i = closeOf(bare, i);
    else if (";,)]}".includes(ch)) return i;
    else if (ch === "\n" && !/(?:^|[=(,?:&|+>])\s*$/.test(bare.slice(from, i)))
      if (!/^\s*(?:[.?:&|+=]|as\b)/.test(bare.slice(i))) return i;
  }
  return bare.length;
}

const inner = (text: string): string => {
  const bare = text.trim().replace(/^await\s+/, "");
  return bare.startsWith("(") && closeOf(bare, 0) === bare.length - 1
    ? inner(bare.slice(1, -1))
    : bare;
};

/** The `?` of a condition, not of `?.` or `??`. */
const isQuestion = (from: string, at: number) =>
  /^\?(?![.?])/.test(from.slice(at)) && from[at - 1] !== "?";

/** A condition on the way to a result, and whether it holds there. */
type Guard = readonly [condition: string, holds: boolean];

/** Names of functions and lists that answer yes for an origin to refuse. */
const REFUSES = /block|den[iy]|foreign|forbid|invalid|evil|reject|refus|untrusted|disallow/i;

/**
 * Reads an `origin` function of cors(): on which ways it returns its argument,
 * and whether a comparison with something stands on each of them.
 */
class OriginFunction {
  readonly #values = new Map<string, string>();
  readonly #origin: string;
  readonly #open: boolean[] = [];
  #compares = false;

  constructor(origin: string, body: string, isBlock: boolean) {
    this.#origin = origin;
    if (isBlock) this.#walk(body, []);
    else this.#result(body, []);
  }

  /** "all": nothing compares the origin. "some": one way returns it without a comparison. */
  get reflects(): "all" | "some" | "none" {
    if (!this.#open.includes(true)) return "none";
    return this.#compares ? "some" : "all";
  }

  /** The argument, and the values made from it. */
  #names(): string {
    const names = [this.#origin];
    for (const [name, value] of this.#values)
      if (new RegExp(`(?<![\\w$.])(?:${names.join("|")})(?![\\w$])`).test(value))
        names.push(name.replaceAll("$", "\\$"));
    return `(?<![\\w$.])(?:${names.join("|")})(?![\\w$])`;
  }

  /** Whether the text compares the origin. That it is there, or is a string, compares nothing. */
  #isComparison(text: string): boolean {
    const name = this.#names();
    const bare = text
      .replaceAll(new RegExp(`\\btypeof\\s+${name}\\s*[=!]==?\\s*["'][^"']*["']`, "g"), "")
      .replaceAll(new RegExp(`${name}\\s*[=!]==?\\s*(?:null\\b|undefined\\b|""|'')`, "g"), "")
      .replaceAll(new RegExp(`\\b(?:Boolean|String)\\(\\s*${name}\\s*\\)`, "g"), "");
    return new RegExp(
      `[=!]==?\\s*${name}|${name}[^&|;]*?[=!]==?|${name}\\s*!?\\??\\.\\s*\\w+\\s*\\(|` +
        `[\\w$\\])]\\s*(?:\\?\\.)?\\([^;]*${name}|\\[\\s*${name}\\s*\\]|${name}\\s+in\\b`,
    ).test(bare);
  }

  /** Whether an origin from anywhere is stopped where the condition has this value. */
  #stops([condition, holds]: Guard): boolean {
    const text = inner(condition);
    // Every part is read, so that a comparison in any of them is known.
    const either = splitAt(text, "||");
    if (either.length > 1) {
      const parts = either.map((part) => this.#stops([part, holds]));
      return holds ? !parts.includes(false) : parts.includes(true);
    }
    const both = splitAt(text, "&&");
    if (both.length > 1) {
      const parts = both.map((part) => this.#stops([part, holds]));
      return holds ? parts.includes(true) : !parts.includes(false);
    }
    if (/^!(?!=)/.test(text)) return this.#stops([text.slice(1), !holds]);
    // Where it is empty there is nothing to return.
    if (text === this.#origin.replaceAll("\\", "")) return !holds;
    const value = this.#values.get(text);
    if (value !== undefined && value !== text) return this.#stops([value, holds]);
    if (!this.#isComparison(text)) return false;
    this.#compares = true;
    const isRefusal = /!==?/.test(text) !== REFUSES.test(text.replace(/\([^]*$/, ""));
    return holds !== isRefusal;
  }

  #result(expression: string, guards: readonly Guard[]): void {
    const text = inner(expression);
    const [condition = "", ...more] = splitOutside(text, (at) => (isQuestion(text, at) ? 1 : 0));
    if (more.length > 0) {
      const rest = text.slice(condition.length + 1);
      let depth = 0;
      const [yes = ""] = splitOutside(rest, (at) => {
        if (isQuestion(rest, at)) depth++;
        return rest[at] === ":" && depth-- === 0 ? 1 : 0;
      });
      this.#result(yes, [...guards, [condition, true]]);
      this.#result(rest.slice(yes.length + 1), [...guards, [condition, false]]);
      return;
    }
    const either = splitAt(text, "||", "??");
    if (either.length > 1) {
      for (const part of either) this.#result(part, guards);
      return;
    }
    const both = splitAt(text, "&&");
    if (both.length > 1) {
      const last = both.pop() ?? "";
      this.#result(last, [...guards, ...both.map((part): Guard => [part, true])]);
      return;
    }
    const stopped = guards.map((guard) => this.#stops(guard));
    const plain = text.replace(/\s+as\s[^]*$/, "").replace(/!$/, "");
    const value = this.#values.get(plain);
    if (value !== undefined && value !== text) this.#result(value, guards);
    if (new RegExp(`^(?:String\\(\\s*)?${this.#origin}(?:\\s*\\))?$`).test(plain))
      this.#open.push(!stopped.includes(true));
  }

  /** Reads statements; true when none of them lets the function go on. */
  #walk(text: string, before: readonly Guard[]): boolean {
    const guards = [...before];
    for (let at = 0; at < text.length;) {
      const [end, isLeft] = this.#statement(text, at, guards);
      if (isLeft) return true;
      at = Math.max(end, at + 1);
    }
    return false;
  }

  /** One statement: where it ends, and whether the function ends in it. */
  #statement(text: string, from: number, guards: Guard[]): [end: number, isLeft: boolean] {
    const at = from + (/^[\s;]*/.exec(text.slice(from))?.[0].length ?? 0);
    const rest = text.slice(at);
    if (rest.startsWith("{")) {
      const end = closeOf(text, at);
      return [end + 1, this.#walk(text.slice(at + 1, end), guards)];
    }
    const head = /^(if|for|while|switch|catch)\s*(?:await\s*)?\(/.exec(rest);
    if (head !== null) {
      const open = at + head[0].length - 1;
      const close = closeOf(text, open);
      const condition = text.slice(open + 1, close);
      if (head[1] !== "if") {
        const inside: Guard[] = head[1] === "switch" ? [[`is(${condition})`, true]] : [];
        return [this.#statement(text, close + 1, [...guards, ...inside])[0], false];
      }
      // A comparison counts for the whole function, also where nothing is returned behind it.
      this.#stops([condition, true]);
      const [end, isLeft] = this.#statement(text, close + 1, [...guards, [condition, true]]);
      const other = /^[\s;]*else\b/.exec(text.slice(end));
      if (other === null) {
        if (isLeft) guards.push([condition, false]);
        return [end, false];
      }
      const [last, isOtherLeft] = this.#statement(text, end + other[0].length, [
        ...guards,
        [condition, false],
      ]);
      if (isLeft) guards.push([condition, false]);
      if (isOtherLeft) guards.push([condition, true]);
      return [last, isLeft && isOtherLeft];
    }
    const word = /^(?:try|finally|do|catch)\b/.exec(rest);
    if (word !== null) {
      const [end, isLeft] = this.#statement(text, at + word[0].length, guards);
      return [end, isLeft && word[0] === "finally"];
    }
    const label = /^(?:case\b[^:]*|default\s*):/.exec(rest);
    if (label !== null) return [at + label[0].length, false];
    const declared = /^(?:const|let|var)\s+([\w$]+|\{[^}]*\}|\[[^\]]*\])[^=;]*=(?!=)/.exec(rest);
    const isReturn = /^return\b/.test(rest);
    const start = at + (declared?.[0].length ?? (isReturn ? "return".length : 0));
    const end = endOfValue(text, start);
    for (const name of declared?.[1]?.match(/[\w$]+/g) ?? [])
      this.#values.set(name, text.slice(start, end).trim());
    if (isReturn) this.#result(text.slice(start, end), guards);
    return [end + 1, isReturn || /^throw\b/.test(rest)];
  }
}

/** What stands behind a name of the file: the value of a constant, or a whole function. */
function declaredAs(file: SourceFile, name: string): string | undefined {
  const { bare, code } = file;
  const word = name.replaceAll("$", "\\$");
  const made = new RegExp(`\\bfunction\\s+${word}\\s*(?=\\()`).exec(bare);
  if (made !== null) {
    const body = bare.indexOf("{", closeOf(bare, made.index + made[0].length));
    return body === -1 ? undefined : code.slice(made.index, closeOf(bare, body) + 1);
  }
  const found = new RegExp(`\\b(?:const|let)\\s+${word}\\b[^=;]*=(?![=>])\\s*`).exec(bare);
  if (found === null) return undefined;
  const from = found.index + found[0].length;
  return code.slice(from, endOfValue(bare, from));
}

// `endsWith("shop.example")` fits evilshop.example too: that compares nothing.
const readOrigin = (text: string): string =>
  readText(
    text.replaceAll(/[\w$]+[?!]?\.endsWith\(\s*(["'`])(?!\.|https?:|\$\{)[^"'`]*\1\s*\)/g, "true"),
  ).bare.trim();
const isName = (text: string) => /^[\w$]+$/.test(text);

/** Whether cors() with these options, sent with credentials, returns the origin of any caller. */
function reflectsOrigin(file: SourceFile, options = ""): "all" | "some" | "none" {
  const bare = readOrigin(isName(options) ? (declaredAs(file, options) ?? "") : options);
  if (!bare.startsWith("{")) return "none";
  const entries = splitAt(bare.slice(1, closeOf(bare, 0)), ",").map((it) => it.trim());
  if (!entries.some((it) => /^["']?credentials["']?\s*:\s*true$/.test(it))) return "none";
  const entry = entries.find((it) => /^(?:async\s+)?origin\s*(?:[:(]|$)/.test(it));
  if (entry === undefined) return "none";
  let value = entry.replace(/^origin\s*:\s*/, "");
  if (isName(value)) value = readOrigin(declaredAs(file, value) ?? "");
  const lone = /^(?:async\s+)?([\w$]+)\s*=>/.exec(value);
  const head = /^(?:async\s*)?(?:function\b\s*[\w$]*\s*|origin\s*)?\(\s*([\w$]+)/.exec(value);
  const origin = lone?.[1] ?? head?.[1];
  if (origin === undefined) return "none";
  const after = lone === null ? closeOf(value, value.indexOf("(")) + 1 : 0;
  const isArrow = lone !== null || !/^(?:async\s*)?(?:function|origin)\b/.test(value);
  const from = isArrow ? value.indexOf("=>", after) + 2 : value.indexOf("{", after);
  if (from < after + (isArrow ? 2 : 0)) return "none";
  const body = value.slice(from).trim();
  const isBlock = body.startsWith("{");
  return new OriginFunction(
    origin.replaceAll("$", "\\$"),
    isBlock ? body.slice(1, closeOf(body, 0)) : body,
    isBlock,
  ).reflects;
}

/** Objects whose parse() reads a format and checks no shape. */
const READS_FORMAT =
  /^(?:JSON|JSON5|Date|URL|qs|querystring|path|url|cookie|csv|toml|TOML|yaml|YAML|superjson|SuperJSON|devalue|dayjs)$/;

/** Whether the value that begins at `index` goes straight into parse or safeParse of a schema. */
function isParsed(bare: string, index: number): boolean {
  let at = index;
  for (;;) {
    let open = at - 1;
    let start = -1;
    let commas = 0;
    for (let depth = 0; open >= 0; open--) {
      const ch = bare.charAt(open);
      if (")]}".includes(ch)) depth++;
      else if ("([{".includes(ch) && depth-- === 0) break;
      else if (ch === "," && depth === 0 && commas++ === 0) start = open + 1;
    }
    if (open < 0) return false;
    const own = bare.slice(start === -1 ? open + 1 : start, at);
    if (!/^\s*(?:\.\.\.\s*|[\w$]+\s*:\s*|["'][^"']*["']\s*:\s*)?(?:await\s+)?$/.test(own))
      return false;
    const before = bare.slice(Math.max(0, open - 200), open);
    if (bare[open] === "(") {
      const [, member, name] = /(\.\s*)?\b((?:safeParse|parse)(?:Async)?)\s*$/.exec(before) ?? [];
      if (name !== undefined) {
        if (name.startsWith("safe")) return true;
        // parse(schema, value); parse(value) alone may be the reader of any format.
        if (member === undefined) return commas > 0;
        const owner = /([\w$]+)\s*[?!]?\.\s*parse(?:Async)?\s*$/.exec(before)?.[1];
        return owner === undefined || !READS_FORMAT.test(owner);
      }
      // Brackets around a value, not a call.
      if (!/(?:[(,=:[]|\.\.\.|\bawait)\s*$/.test(before)) return false;
    } else if (!/[(,:[]\s*$/.test(before)) return false;
    at = open;
  }
}

/** Whether a schema checks the value that is read at `index`, there or where its name is used first. */
function isValidated({ bare }: SourceFile, index: number): boolean {
  if (isParsed(bare, index)) return true;
  const name =
    /(?:\b(?:const|let)\s+|[;{}\n]\s*)([\w$]+)\s*(?::[^=;]*)?=\s*\(?\s*(?:await\s+)?$/.exec(
      bare.slice(Math.max(0, index - 200), index),
    )?.[1];
  if (name === undefined) return false;
  const end = endOfValue(bare, index);
  // `body = null` in the catch block beside it is no use.
  const use = new RegExp(`(?<![\\w$.])${name.replaceAll("$", "\\$")}(?![\\w$]|\\s*=(?!=))`).exec(
    bare.slice(end),
  );
  if (use === null) return false;
  // The whole value: `parse(body.item)` says nothing about the rest of the body.
  const at = end + use.index;
  const isWhole = /^\s*(?:[,)}\]]|as\b|\?\?|\|\|)/.test(bare.slice(at + name.length));
  return isWhole && isParsed(bare, at);
}

interface Project {
  readonly hasRpc: boolean;
  /** Some package.json names hono. */
  readonly namesHono: boolean;
}

/** Whether the file exports the type of an app of Hono for a client. */
function exportsApp({ bare, namesHono }: SourceFile): boolean {
  if (!namesHono) return false;
  const types = bare.matchAll(/\bexport\s+type\s+\w+\s*=[^;\n]*?\btypeof\s+([\w$]+)/g);
  return [...types].some(([, name = ""]) => {
    const declared = new RegExp(
      `\\b(?:const|let)\\s+${name.replaceAll("$", "\\$")}\\b[^=;]*=([\\s\\S]{0,200})`,
    ).exec(bare);
    const value = declared?.[1] ?? "";
    if (/rout|app|api/i.test(name) && /^\s*\[/.test(value)) return true;
    // The beginning decides: a router of another library has calls of get() inside.
    return /^\s*(?:new\s+(?:OpenAPI)?Hono\b|[\w$.]*\bcreateApp\b|[\w$]+(?:\([^()]*\))?\s*\.\s*(?:get|post|put|patch|delete|route|use|basePath|openapi)\s*\()/.test(
      value,
    );
  });
}

const projectOf = (files: readonly SourceFile[]): Project => ({
  hasRpc: files.some(
    (file) => /["']hono\/(?:client|testing)["']/.test(file.code) || exportsApp(file),
  ),
  namesHono: files.some(({ pkg }) => pkg.manifest !== undefined),
});

/** On Cloudflare Workers c.env holds the settings of the request. */
const isWorker = ({ pkg, code }: SourceFile): boolean =>
  /["']cloudflare:/.test(code) ||
  ["toml", "json", "jsonc"].some((end) => existsSync(join(pkg.dir, `wrangler.${end}`)));

const HIDDEN = "The options are not visible in this file. Check them: ";
const ONE_WAY =
  "One way through the function has no comparison, for example when no list is set. There: ";

function checkFile(
  file: SourceFile,
  rules: readonly Rule[],
  project: Project,
  findings: Finding[],
): void {
  /** With a doubt in front of its message a finding is a warning. */
  const report = (rule: Rule, index: number, doubt = "") =>
    findings.push({
      rule: rule.id,
      severity: doubt === "" ? rule.severity : "warning",
      file: file.shown,
      line: lineOf(file.code, index),
      message: doubt + rule.message,
      fix: rule.fix,
      reference: rule.reference,
    });
  for (const rule of rules) {
    if (rule.kind === "project") continue;
    if ((rule.files ?? "source") === "source" && file.isTest) continue;
    if (rule.skipFiles !== undefined && new RegExp(rule.skipFiles).test(file.inPackage)) continue;
    if (rule.inHonoFile === true && !file.namesHono) continue;
    if (rule.rpc === true && !project.hasRpc) continue;
    if (rule.inHonoPackage === true && project.namesHono && file.pkg.manifest === undefined)
      continue;
    if (rule.notOnWorkers === true && isWorker(file)) continue;
    if (rule.name !== undefined && localNames(file, rule.name).length === 0) continue;
    if (rule.kind === "text" && rule.pattern !== undefined) {
      const pattern = new RegExp(withContext(file, rule.pattern), "g");
      for (const { index } of file.code.matchAll(pattern))
        // A match that starts inside a string is text about the call.
        if (
          file.bare[index] === file.code[index] &&
          !(rule.unlessParsed === true && isValidated(file, index))
        )
          report(rule, index);
    }
    const callee = rule.kind === "call" ? calleeIn(file, rule) : undefined;
    if (callee === undefined) continue;
    for (const { index, args } of callsOf(file, callee)) {
      const text = args.join(",");
      const matches = (pattern: string) => new RegExp(pattern).test(text);
      if (rule.unless !== undefined && matches(rule.unless)) continue;
      if (rule.when !== undefined && !matches(rule.when)) continue;
      if (rule.reflectsOrigin === true) {
        const ways = reflectsOrigin(file, args[0]);
        if (ways !== "none") report(rule, index, ways === "some" ? ONE_WAY : "");
        continue;
      }
      const keys = keysIn(file, rule, args);
      const isTooShort = rule.maxArgs !== undefined && args.length <= rule.maxArgs;
      if (
        isTooShort ||
        keys !== "yes" ||
        !(rule.requireAll ?? []).every(matches) ||
        (rule.forbid ?? []).some(matches)
      )
        report(rule, index, keys === "hidden" ? HIDDEN : "");
    }
  }
}

function readManifest(file: string): Record<string, unknown> | undefined {
  if (!existsSync(file)) return undefined;
  try {
    const manifest: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (isRecord(manifest)) return manifest;
    unread.push(`${file}: not an object`);
  } catch (error) {
    unread.push(`${file}: ${messageOf(error)}`);
  }
  return undefined;
}

const cachedManifests = new Map<string, Record<string, unknown> | undefined>();
function manifestOf(file: string): Record<string, unknown> | undefined {
  if (!cachedManifests.has(file)) cachedManifests.set(file, readManifest(file));
  return cachedManifests.get(file);
}

/** The one major version a range allows, or undefined: `catalog:`, `latest`, `>=4`, `^4 || ^5`. */
function majorOf(range: unknown): number | undefined {
  if (typeof range !== "string") return undefined;
  const majors = range
    .split("||")
    .map((part) => /^\s*(?:npm:[^@]+@|workspace:)?[v^~=]*(\d+)/.exec(part)?.[1]);
  return majors[0] !== undefined && new Set(majors).size === 1 ? Number(majors[0]) : undefined;
}

/** The folders from `dir` up to the top of the file system. */
function* upwards(dir: string): Generator<string> {
  yield dir;
  if (dirname(dir) !== dir) yield* upwards(dirname(dir));
}

function packageOf(folder: string, root: string): Package {
  let dir: string | undefined;
  for (const above of upwards(folder)) {
    const file = join(above, "package.json");
    const manifest = manifestOf(file);
    if (manifest === undefined) continue;
    dir ??= above;
    const range = honoSpec(manifest);
    if (range === undefined) continue;
    let major = majorOf(range);
    for (const place of major === undefined ? upwards(above) : []) {
      const holder = manifestOf(join(place, "package.json")) ?? {};
      const spaces = holder["workspaces"];
      for (const { catalog, catalogs } of [holder, isRecord(spaces) ? spaces : {}]) {
        const name = range.replace(/^catalog:/, "");
        const named = isRecord(catalogs) ? catalogs[name] : undefined;
        const list = name === "" ? catalog : named;
        if (range.startsWith("catalog:") && isRecord(list)) major ??= majorOf(list["hono"]);
      }
      major ??= majorOf(manifestOf(join(place, "node_modules/hono/package.json"))?.["version"]);
    }
    return { dir, manifest: file, major };
  }
  return { dir: dir ?? root, manifest: undefined, major: undefined };
}

function checkProject(
  root: string,
  files: readonly SourceFile[],
  rootPackage: Package,
  rules: readonly Rule[],
  findings: Finding[],
): void {
  const byId = new Map(
    rules.filter((rule) => rule.kind === "project").map((rule) => [rule.id, rule]),
  );
  const report = (id: string, file: string, line: number, major = Infinity) => {
    const rule = byId.get(id);
    if (rule !== undefined && major >= (rule.minMajor ?? 0))
      findings.push({
        rule: id,
        severity: rule.severity,
        file,
        line,
        message: rule.message,
        fix: rule.fix,
        reference: rule.reference,
      });
  };
  const source = files.filter((file) => !file.isTest);
  const usesHono = files.some((file) => /from\s+["']hono["']/.test(file.code));

  for (const file of source) {
    const serveCallee = calleeIn(file, SERVE) ?? "";
    const serve = callsOf(file, serveCallee)[0];
    const exported =
      /^\s*export\s+default\b\s*([\w$]*)/m.exec(file.bare) ??
      /^\s*export\s*\{[^}]*?([\w$]+)\s+as\s+default\b/m.exec(file.bare);
    // `export default server` is the running server itself: Bun starts no second one.
    const isServer =
      exported !== null &&
      exported[1] !== "" &&
      new RegExp(
        `\\b(?:const|let)\\s+${exported[1]?.replaceAll("$", "\\$")}\\b[^=;]*=\\s*(?:${serveCallee})\\s*[<(]`,
      ).test(file.bare);
    if (serve !== undefined && exported !== null && !isServer)
      report("serve-and-default-export", file.shown, lineOf(file.code, serve.index));

    for (const declared of file.bare.matchAll(
      /\b(?:const|let)\s+(\w+)\s*(?::[^=;]+)?=\s*(?:new\s+(?:OpenAPI)?Hono|\w+\.createApp)\s*(?=[<(])/g,
    )) {
      let end = declared.index + declared[0].length;
      if (file.bare[end] === "<") end = afterTypeArguments(file.bare, end) ?? end;
      end = argumentsAt(file, end)?.end ?? end;
      const base = /^\s*\.basePath\s*(?=\()/.exec(file.bare.slice(end));
      if (base !== null) end = argumentsAt(file, end + base[0].length)?.end ?? end;
      // A chain goes on here: its routes are in the type.
      if (/^\s*\./.test(file.bare.slice(end))) continue;
      const added = new RegExp(
        `^[^\\S\\n]*${declared[1]}\\s*\\.(get|post|put|patch|delete|all|on|query|route|openapi)\\s*\\(`,
        "m",
      ).exec(file.bare);
      if (added !== null) report("unchained-routes", file.shown, lineOf(file.code, added.index));
    }
  }

  const socket = source.find(
    (file) => file.imports.get("upgradeWebSocket")?.module === "@hono/bun",
  );
  if (socket !== undefined) {
    const isPassed = source.some((file) =>
      /(\bwebsocket\s*[,}:]|\.\.\.websocket\b)/.test(
        file.bare.replaceAll(/\bimport\b[^;"']*from/g, ""),
      ),
    );
    if (!isPassed)
      report(
        "websocket-handler-missing",
        socket.shown,
        lineOf(socket.code, socket.code.indexOf("upgradeWebSocket")),
      );
  }

  const onErrors = source
    .filter(({ namesHono }) => namesHono)
    .flatMap((file) =>
      [...file.bare.matchAll(/\.onError\s*\(/g)].map(({ index }) => ({ file, index })),
    );
  for (const all of Map.groupBy(onErrors, ({ file }) => file.pkg.dir).values()) {
    const second = all[1];
    if (second !== undefined)
      report("several-on-error", second.file.shown, lineOf(second.file.code, second.index));
  }

  if (usesHono && !source.some((file) => /\bsecureHeaders\s*\(/.test(file.bare)))
    report("no-secure-headers", ".", 0);
  const bodyValidated = source.find((file) => /\(\s*["'](json|form)["']\s*,/.test(file.code));
  if (bodyValidated !== undefined && !source.some((file) => /\bbodyLimit\s*\(/.test(file.bare)))
    report("no-body-limit", bodyValidated.shown, 0);

  if (files.some((file) => file.namesHono && file.pkg.manifest === undefined))
    console.error("hono-audit: no package.json names hono; its version is unknown, taken for 5");
  const packages = new Map([
    ...files.map(({ pkg }) => [pkg.manifest, pkg] as const),
    [rootPackage.manifest, rootPackage] as const,
  ]);
  for (const [manifest, { major }] of packages) {
    if (manifest === undefined) continue;
    if (major === undefined)
      console.error(`hono-audit: ${manifest}: the version of hono is unknown, taken for 5`);
    else {
      const skipped = rules.filter((rule) => (rule.minMajor ?? 0) > major).length;
      if (skipped > 0)
        console.error(
          `hono-audit: ${manifest} names hono ${major}: ${skipped} rule(s) for a newer version skipped`,
        );
      if (major < 5) report("hono-version", relative(root, manifest), 0);
    }
  }

  // A settings file of the root counts for the packages below it: the newest version decides.
  const versions = [...packages].flatMap(([manifest, { major }]) =>
    manifest === undefined ? [] : [major ?? Infinity],
  );
  const newest = versions.length === 0 ? Infinity : Math.max(...versions);
  for (const name of readdirSync(root).filter((entry) => /^tsconfig.*\.json$/.test(entry))) {
    const text = readText(readFileSync(join(root, name), "utf8")).code;
    const match = /"moduleResolution"\s*:\s*"(node|node10)"/i.exec(text);
    if (match !== null) report("module-resolution-node10", name, lineOf(text, match.index), newest);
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
    console.error(`hono-audit: ${messageOf(error)}\n\n${USAGE}`);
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
    const paths = listFiles(options.root);
    if (paths.length === 0) throw new InputError(`no source file under ${options.root}`);
    const packages = new Map<string, Package>();
    const files: SourceFile[] = [];
    for (const path of paths) {
      const shown = relative(options.root, path);
      try {
        const { code, bare } = readText(readFileSync(path, "utf8"));
        const folder = dirname(path);
        const pkg = packages.get(folder) ?? packageOf(folder, options.root);
        packages.set(folder, pkg);
        files.push({
          shown,
          isTest: TEST_FILE.test(shown),
          pkg,
          // With --root inside a package the paths start at the root.
          inPackage: relative(pkg.dir.length < options.root.length ? options.root : pkg.dir, path),
          code,
          bare,
          namesHono: /\bHono\b|["']@?hono\b/.test(code),
          imports: importsOf(code),
        });
      } catch (error) {
        unread.push(`${shown}: ${messageOf(error)}`);
      }
    }

    const findings: Finding[] = [];
    const project = projectOf(files);
    const ofRpc = rules.filter((rule) => rule.rpc === true).map(({ id }) => id);
    if (!project.hasRpc && ofRpc.length > 0)
      console.error(
        `hono-audit: no RPC client and no exported app type: ${ofRpc.join(", ")} left out`,
      );
    for (const file of files) {
      const major = file.pkg.major ?? Infinity;
      checkFile(
        file,
        rules.filter((rule) => major >= (rule.minMajor ?? 0)),
        project,
        findings,
      );
    }
    checkProject(
      options.root,
      files,
      packageOf(options.root, options.root),
      project.hasRpc ? rules : rules.filter((rule) => rule.rpc !== true),
      findings,
    );
    findings.sort((a, b) =>
      a.severity === b.severity
        ? a.file.localeCompare(b.file) || a.line - b.line
        : a.severity === "error"
          ? -1
          : 1,
    );

    const errors = findings.filter((finding) => finding.severity === "error").length;
    const warnings = findings.length - errors;
    if (options.json) {
      console.log(
        JSON.stringify(
          { root: options.root, files: files.length, errors, warnings, findings },
          null,
          2,
        ),
      );
    } else {
      process.stdout.write(textOf(findings));
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings`);
    }
    for (const item of new Set(unread)) console.error(`hono-audit: cannot read ${item}`);
    if (unread.length > 0) return 2;
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`hono-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

process.exit(main());
