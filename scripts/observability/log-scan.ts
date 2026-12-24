#!/usr/bin/env bun
/**
 * Scans the TypeScript source of a project for breaks of the rules of the
 * topic observability: stray console calls, errors that are caught and
 * disappear, errors that are logged twice, log calls that pass a whole
 * request or a field with the name of a secret, event names built from
 * values, and metric attributes without a limit.
 *
 *   bun log-scan.ts [<dir> | --root <dir>] [--ignore <path>]... [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/observability/scan-rules.json (next to this
 * script in the skill) and every .ts, .tsx, .mts, .cts, .js and .mjs file
 * under the root, also behind a link to a folder. node_modules, dist, build,
 * coverage, out and hidden folders are skipped. --ignore leaves out a file or
 * a folder, for example a command line tool whose output is text; the number
 * of ignored files is printed.
 *
 * The rule list also declares `commandLinePrograms`: entry points, by the end
 * of their path, that print text for a person. A file that begins with #! is
 * such a program too. What these print with console is not looked at; every
 * other rule reads them, and the ones that were found are printed to stderr.
 * As text, a rule is printed once for each file, with every line; --json
 * prints each finding.
 *
 * Statements (the contract):
 *   1. A trigger inside a comment, a string, the text of a JSX element or a
 *      regular expression literal is never reported. The same trigger as code
 *      is, also inside `${ }` of a template literal and `{ }` of JSX.
 *   2. A handler (`catch { }`, `.catch(() => ...)`) that does not use, log or
 *      throw the error is reported, unless a comment inside it, or right
 *      before `.catch`, gives the reason. The scan cannot judge the reason; a
 *      reader does. The name of the error as a key or as a member of
 *      something else is no use of it. A handler with no body is an error
 *      (empty-catch). One that gives a fallback, `() => undefined` like
 *      `() => null`, is a warning (swallowed-error).
 *   3. No source file under the root is an input error, never a pass.
 *   4. A console call in a command line program is not reported, and the
 *      program is named. In any other file, also one with a similar name,
 *      it is a warning, except under `exceptPath`: a project without a logger
 *      is not broken. A console call there with a secret, a whole request or
 *      the environment is an error besides, like the same call of a logger.
 *   5. `exceptPath` of a rule leaves out tests (folders test, tests, __tests__
 *      and e2e, files *.test.*, *.spec.* and *.journey.*), and for
 *      console-call also folders named scripts, the seed of Prisma, files
 *      *.config.* and *.stories.*, and the module of the logger itself (log,
 *      logger, logging). The number of files that a rule left out is printed.
 *
 * Not seen: a handler passed by its name, a variable that hides the error
 * under the same name, a secret in a variable with a harmless name. Any
 * `.add(value, { ... })` in a file that imports OpenTelemetry is read as a
 * metric.
 *
 * A finding is a question to answer, not a verdict: the scan reads text with
 * patterns and cannot see types. It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source file, a file that
 *      cannot be read, a rule list that is unreadable or has a broken rule)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "call" | "line" | "catch";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly callee?: string;
  readonly pattern?: string;
  readonly exceptPath?: string;
  readonly forbid?: readonly string[];
  readonly forbidInStrings?: readonly string[];
  /** Arguments that match this are fine. */
  readonly unless?: string;
  /** The patterns tell `userId` from `valid`. */
  readonly caseSensitive?: boolean;
  readonly onlyIfImports?: readonly string[];
}

interface RuleList {
  readonly rules: readonly Rule[];
  /** Ends of paths. */
  readonly programs: readonly string[];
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
  readonly raw: string;
  /** Comments, text of strings and of JSX, regex literals blanked; `${ }` kept. Lines kept. */
  readonly code: string;
  /** Only comments and regex literals blanked. */
  readonly withStrings: string;
  readonly imports: ReadonlySet<string>;
}

class InputError extends Error {}

const USAGE = `Usage: bun log-scan.ts [<dir>] [options]

Scans a project for breaks of the rules of the topic observability. Changes nothing.

  --root <dir>     the project folder, also as <dir> (default: the current directory)
  --ignore <path>  a file or folder under the root to leave out (repeat it for more)
  --rules <file>   another rule list (default: assets/observability/scan-rules.json of the skill)
  --strict         a warning also fails the run
  --json           print the findings as JSON
  --help           print this text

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
    throw new InputError(`${folder} is a file: give the project folder, log-scan.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const ignore: string[] = [];
  const options = {
    root: process.cwd(),
    rules: join(import.meta.dir, "../../assets/observability/scan-rules.json"),
    ignore,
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
    else if (arg === "--ignore") ignore.push(value().replace(/^\.\//, "").replace(/\/$/, ""));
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

const RULE_KEYS: ReadonlySet<string> = new Set(
  (
    "id severity kind message fix reference callee pattern exceptPath " +
    "forbid forbidInStrings unless caseSensitive onlyIfImports"
  ).split(" "),
);

function isRule(value: unknown): value is Rule {
  // A misspelled key would be a rule that checks less than it says.
  if (!isRecord(value) || Object.keys(value).some((key) => !RULE_KEYS.has(key))) return false;
  const { id, severity, kind, message, fix, reference, caseSensitive } = value;
  const optionalString = (key: string) =>
    value[key] === undefined || typeof value[key] === "string";
  const optionalList = (key: string) => value[key] === undefined || isStringList(value[key]);
  const filled = (key: string) => {
    const entry = value[key];
    return (typeof entry === "string" || Array.isArray(entry)) && entry.length > 0;
  };
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    (kind === "catch" ||
      (kind === "line" && filled("pattern")) ||
      (kind === "call" && filled("callee") && (filled("forbid") || filled("forbidInStrings")))) &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    (caseSensitive === undefined || typeof caseSensitive === "boolean") &&
    optionalString("callee") &&
    optionalString("pattern") &&
    optionalString("exceptPath") &&
    optionalString("unless") &&
    optionalList("forbid") &&
    optionalList("forbidInStrings") &&
    optionalList("onlyIfImports")
  );
}

const spelled = (words: readonly string[]): string =>
  words.map((word) => word.split("").join("[-_]?")).join("|") || "$^";

/**
 * `password`, `newPassword`, `user_email`: a name anywhere in an identifier, with `-` and `_`
 * between its letters. The names in `whole`, such as `pin`, must be the whole key.
 */
function secretPatterns(
  names: readonly string[],
  whole: readonly string[],
  safe: readonly string[],
) {
  const notSafe = `(?!(?:${spelled(safe)})\\b)`;
  const quoted = `["'](?:[\\w-]*(?:${spelled(names)})|(?:${spelled(whole)}))["']`;
  return {
    // A property, a shorthand or the end of a chain: `{ token }`, `token: x`, `user.password`.
    // `hasToken` and `tokenCount` say something about a secret and are fine.
    $SECRET:
      `(?:^|[{,:(\\[\\s.])${notSafe}(?!has|is)[\\w$]*(?:${spelled(names)})s?\\s*(?=[:,})\\]]|$)` +
      `|(?:^|[{,])\\s*(?:[\\w$]+[?!]?\\.)*(?:${spelled(whole)})\\s*(?=[:,}]|$)`,
    // `"set-cookie": x`, `["password"]: x`, `env["API_KEY"]`, `headers.get("authorization")`.
    $SECRET_IN_QUOTES:
      `${quoted}\\s*\\]?\\s*:|[\\w$)\\]]\\s*(?:\\?\\.)?\\[\\s*${quoted}` +
      `|\\.(?:get|header)\\(\\s*${quoted}`,
  };
}

function loadRules(file: string): RuleList {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rule list ${file}: ${String(error)}`);
  }
  const {
    rules,
    secretNames,
    secretWholeNames,
    safeNames,
    commandLinePrograms = [],
  } = isRecord(parsed) ? parsed : {};
  if (!Array.isArray(rules) || rules.length === 0) throw new InputError(`${file}: no "rules" list`);
  if (!isStringList(secretNames) || secretNames.length === 0)
    throw new InputError(`${file}: no "secretNames" list`);
  const patterns: Readonly<Record<string, string>> = secretPatterns(
    secretNames,
    isStringList(secretWholeNames) ? secretWholeNames : [],
    isStringList(safeNames) ? safeNames : [],
  );
  const filled = (list: readonly string[] | undefined) =>
    (list ?? []).map((pattern) => patterns[pattern] ?? pattern);
  if (!Array.isArray(commandLinePrograms))
    throw new InputError(`${file}: "commandLinePrograms" is not a list`);
  const programs = commandLinePrograms.map((program: unknown) => {
    const { path, reason } = isRecord(program) ? program : {};
    if (typeof path !== "string" || path === "" || typeof reason !== "string" || reason === "")
      throw new InputError(`${file}: a command line program needs a path and a reason`);
    return path;
  });
  const filledRules = rules.map((rule: unknown) => {
    if (!isRule(rule))
      throw new InputError(`${file}: malformed rule ${JSON.stringify(rule).slice(0, 80)}`);
    const ready = {
      ...rule,
      forbid: filled(rule.forbid),
      forbidInStrings: filled(rule.forbidInStrings),
    };
    const { callee = "", pattern = "", exceptPath = "", unless = "", forbid } = ready;
    for (const text of [callee, pattern, exceptPath, unless, ...forbid, ...ready.forbidInStrings]) {
      try {
        RegExp(text).test("");
      } catch (error) {
        throw new InputError(`${file}: rule ${rule.id}: ${String(error)}`);
      }
    }
    return ready;
  });
  return { rules: filledRules, programs };
}

/** `apps/api/src/db/migrate.ts` is the declared `src/db/migrate.ts`; `old-src/db/migrate.ts` is not. */
const isDeclared = (shown: string, programs: readonly string[]): boolean =>
  programs.some((path) => shown === path || shown.endsWith(`/${path}`));

/** A file that a shell starts is a program too. */
const isProgram = (file: Pick<SourceFile, "shown" | "raw">, programs: readonly string[]): boolean =>
  file.raw.startsWith("#!") || isDeclared(file.shown, programs);

/** `const env = process.env.NODE_ENV`: in this file `env` is a word, not the environment. */
const NAMES_STAGE =
  /\b(?:const|let)\s+env\b[^=;]*=\s*(?:process|Bun|import\s*\.\s*meta)\s*\.\s*env\s*(?:\.|\[)/;

/** After these a `/` starts a regular expression and a `<` an element. */
const BEFORE_VALUE = new Set(
  "return typeof case do else in of void yield await throw new delete instanceof default".split(
    " ",
  ),
);
const BEFORE_CONDITION = new Set(["if", "while", "for", "with"]);

/**
 * Blanks what is not code, keeping every line break and position: comments,
 * the text of string and template literals and of JSX elements, regex
 * literals. The expressions inside `${ }` and `{ }` of JSX stay code, and the
 * backticks and `${` `}` stay, so a rule can still see that a template has a
 * substitution.
 */
export function blank(text: string, keepStrings = false, jsx = false): string {
  const hidden: { readonly from: number; readonly to: number }[] = [];
  const hide = (from: number, to: number) => hidden.push({ from, to });
  const hideText = (from: number, to: number) => {
    if (!keepStrings) hide(from, to);
  };
  let i = 0;

  /** At a quote. JSX knows no escapes, and its strings may have several lines. */
  const string = (inTag = false): void => {
    const quote = text[i];
    const start = ++i;
    const ends = inTag ? [quote] : [quote, "\n"];
    while (i < text.length && !ends.includes(text[i])) i += text[i] === "\\" && !inTag ? 2 : 1;
    hideText(start, i);
    i++;
  };

  /** At `//` or `/*`: hides the comment. */
  const comment = (): boolean => {
    const next = text[i + 1];
    if (text[i] !== "/" || (next !== "/" && next !== "*")) return false;
    const end = next === "/" ? text.indexOf("\n", i) : text.indexOf("*/", i + 2);
    const stop = end === -1 ? text.length : next === "/" ? end : end + 2;
    hide(i, stop);
    i = stop;
    return true;
  };

  const template = (): void => {
    let start = ++i;
    while (i < text.length && text[i] !== "`") {
      if (text[i] === "$" && text[i + 1] === "{") {
        hideText(start, i);
        i += 2;
        code();
        start = i;
      } else i += text[i] === "\\" ? 2 : 1;
    }
    hideText(start, i);
    i++;
  };

  const regex = (): void => {
    const start = ++i;
    let inClass = false;
    while (i < text.length && text[i] !== "\n" && (inClass || text[i] !== "/")) {
      if (text[i] === "[") inClass = true;
      else if (text[i] === "]") inClass = false;
      i += text[i] === "\\" ? 2 : 1;
    }
    hide(start, i);
    i++;
    while (/[a-z]/i.test(text[i] ?? "")) i++;
  };

  /** At `<`. False when this is no element: the closing tag is missing. */
  const element = (): boolean => {
    const name = /^<([\w$.:-]*)/.exec(text.slice(i, i + 200))?.[1] ?? "";
    i += name.length + 1;
    // The type arguments of a component: `<List<Note> items={...}>`.
    if (text[i] === "<") i = text.indexOf(">", i) + 1;
    while (i < text.length && text[i] !== ">") {
      if (text[i] === '"' || text[i] === "'") string(true);
      else if (text[i] === "{") {
        i++;
        code();
      } else if (text[i] === "/" && text[i + 1] === ">") {
        i += 2;
        return true;
      } else if (!comment()) i++;
    }
    let start = ++i;
    while (i < text.length) {
      if (text[i] !== "<" && text[i] !== "{") {
        i++;
        continue;
      }
      hideText(start, i);
      if (text.startsWith("</", i)) {
        i = text.indexOf(">", i) + 1;
        return i > 0;
      }
      if (text[i] === "{") {
        i++;
        code();
      } else if (!element()) return false;
      start = i;
    }
    return false;
  };

  /** `<T,>(x: T) => x` and `<T>(x: T) => x` begin like an element. */
  const elementStarts = (): boolean => {
    const [, name, after = ""] =
      /^<([A-Za-z_$][\w$.:-]*|(?=>))(\s*(?:[,=]|extends\b)|>)?/.exec(text.slice(i, i + 200)) ?? [];
    if (!jsx || name === undefined || name === "const") return false;
    return after === "" || (after === ">" && text.includes(`</${name}`, i));
  };

  /** Up to the `}` that closes the one before, or to the end of the text. */
  const code = (): void => {
    let depth = 0;
    // Does the last token end a value? Then `/` divides and `<` compares.
    let value = false;
    let word = "";
    const conditions: boolean[] = [];
    while (i < text.length) {
      const ch = text[i]!;
      const name = /^[\w$]+/.exec(text.slice(i, i + 100))?.[0];
      if (/\s/.test(ch) || comment()) {
        if (/\s/.test(ch)) i++;
        continue;
      }
      if (name !== undefined) {
        value = text[i - 1] === "." || !BEFORE_VALUE.has(name);
        // `for await (` is a condition too.
        word = text[i - 1] === "." || (word === "for" && name === "await") ? word : name;
        if (text[i - 1] === ".") word = "";
        i += name.length;
        continue;
      }
      if (ch === '"' || ch === "'") {
        string();
        value = true;
      } else if (ch === "`") {
        template();
        value = true;
      } else if (ch === "/" && !value) {
        regex();
        value = true;
      } else if (ch === "<" && !value && elementStarts()) {
        const [at, known] = [i, hidden.length];
        if (element()) value = true;
        else {
          hidden.length = known;
          i = at + 1;
        }
      } else {
        i++;
        if (ch === "{") depth++;
        else if (ch === "}" && depth-- === 0) return;
        else if (ch === "(") conditions.push(BEFORE_CONDITION.has(word));
        // `n! / 2` and `n++ / 2` divide, `!/x/` and `if (n) /x/` do not.
        if (ch === ")") value = conditions.pop() !== true;
        else if ((ch === "+" || ch === "-") && text[i] === ch) i++;
        else if (ch !== "!" || text[i] === "=") value = ch === "]";
      }
      word = "";
    }
  };

  while (i < text.length) code();
  const out = text.split("");
  for (const { from, to } of hidden)
    for (let k = from; k < Math.min(to, text.length); k++) if (out[k] !== "\n") out[k] = " ";
  return out.join("");
}

/** What the file system refuses is an input error with the path, not a crash. */
function reading<T>(path: string, work: () => T): T {
  try {
    return work();
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${String(error)}`);
  }
}

function listFiles(root: string): string[] {
  const found: string[] = [];
  const known = new Set<string>();
  const links: string[] = [];
  const walk = (dir: string) => {
    const real = realpathSync(dir);
    if (known.has(real)) return;
    known.add(real);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) reading(path, () => walk(path));
      else if (CODE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
      else if (entry.isSymbolicLink()) links.push(path);
    }
  };
  reading(root, () => walk(root));
  // Last, so that a folder is shown under its own path when it is in the project.
  for (const path of links)
    if (statSync(path, { throwIfNoEntry: false })?.isDirectory() === true)
      reading(path, () => walk(path));
  return found.toSorted();
}

const lineOf = (code: string, index: number): number => code.slice(0, index).split("\n").length;

/** The index of the bracket that closes the one at `open`, or undefined. */
function closing(code: string, open: number): number | undefined {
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

function importsOf(code: string, raw: string): Set<string> {
  const modules = new Set<string>();
  // Module names are string text, blanked in `code`: read them from the raw text at the same places.
  for (const match of code.matchAll(/\b(?:from|import|require)\s*\(?\s*(["'])/g)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf(match[1]!, start);
    if (end > start) modules.add(raw.slice(start, end));
  }
  return modules;
}

interface Handler {
  readonly at: number;
  /** The names the handler gives to the error. */
  readonly names: readonly string[];
  readonly from: number;
  readonly to: number;
  /** Where a comment counts as the reason, when that is more than the body. */
  readonly reason?: { readonly from: number; readonly to: number };
}

const namesIn = (text: string): string[] => text.match(/[A-Za-z_$][\w$]*/g) ?? [];

/** Where the chain that ends at `end` begins: `z` in `z.string().min(1)`. */
function chainStart(code: string, end: number): number {
  let i = end;
  while (i > 0) {
    const before = code[i - 1]!;
    if (before === ")" || before === "]") {
      let depth = 0;
      do {
        i--;
        if (/[)\]}]/.test(code[i]!)) depth++;
        else if (/[([{]/.test(code[i]!)) depth--;
      } while (depth > 0 && i > 0);
    } else if (/[\w$.?!]/.test(before)) i--;
    else {
      let gap = i;
      while (gap > 0 && /\s/.test(code[gap - 1]!)) gap--;
      if (gap === i || (code[i] !== "." && code[gap - 1] !== ".")) return i;
      i = gap;
    }
  }
  return 0;
}

const FUNCTION =
  /\s*(?:async\b\s*)?(?:function\b\s*[\w$]*\s*(?=\()|(?=\()|([A-Za-z_$][\w$]*)(?=\s*=>))/y;

/** A function written in the brackets from `open` to `close`: the names it takes and its body. */
function functionIn(code: string, open: number, close: number): Handler | undefined {
  FUNCTION.lastIndex = open + 1;
  const start = FUNCTION.exec(code);
  if (start === null) return undefined;
  let at = FUNCTION.lastIndex;
  let binding = start[1] ?? "";
  if (start[1] === undefined) {
    const end = closing(code, at);
    if (end === undefined) return undefined;
    binding = code.slice(at + 1, end).replace(/:.*$/s, "");
    at = end + 1;
  }
  const names = namesIn(binding);
  // The body is the block that ends the brackets; braces before it are a return type.
  for (let i = code.indexOf("{", at); i !== -1 && i < close; i = code.indexOf("{", i + 1)) {
    const end = closing(code, i);
    if (end === undefined) return undefined;
    const isBody = /(?:=>|function\b[^]*)\s*$/.test(code.slice(open, i));
    if (isBody && /^[\s,]*$/.test(code.slice(end + 1, close)))
      return { at: open, names, from: i + 1, to: end };
    i = end;
  }
  const arrow = code.indexOf("=>", at);
  if (arrow === -1 || arrow > close) return undefined;
  return { at: open, names, from: arrow + 2, to: close };
}

/** `catch (e) { }`, `catch { }`, and a function in the brackets of `.catch( )`. */
function handlersOf(code: string): Handler[] {
  const found: Handler[] = [];
  for (const match of code.matchAll(/(?<![.\w$])catch\s*(?:\(([^)]*)\)\s*)?\{/g)) {
    const open = match.index + match[0].length - 1;
    const end = closing(code, open);
    if (end === undefined) continue;
    const binding = (match[1] ?? "").replace(/:.*$/s, "");
    found.push({ at: match.index, names: namesIn(binding), from: open + 1, to: end });
  }
  for (const match of code.matchAll(/\.\s*catch\s*(?:<[^()]*>\s*)?(?:\?\.\s*)?\(/g)) {
    const open = match.index + match[0].length - 1;
    const close = closing(code, open);
    // `.catch()` of a Zod schema names a default. There is no error to lose.
    if (close === undefined || /^z\s*\./.test(code.slice(chainStart(code, match.index)))) continue;
    const handler = functionIn(code, open, close);
    if (handler === undefined) continue;
    // Comments are blank here: the one on the line above `.catch` counts too.
    let from = match.index;
    while (from > 0 && /\s/.test(code[from - 1]!)) from--;
    found.push({ ...handler, at: match.index, reason: { from, to: close } });
  }
  return found;
}

const LOGS = /\b(?:log|logger|console)\s*\.\s*(?:warn|error|fatal)\s*\(/;
const HANDS_ON = /\b(?:throw|reject|log|logger|console|report\w*|captureException)\b/;

/**
 * The text without the blocks that end the handler: a log in one of them is not
 * followed by the throw after it. Taken from the inside out, so an object in a
 * call does not hide the `return` after the call.
 */
function withoutExits(body: string): string {
  let text = body;
  for (;;) {
    const next = text.replace(/\{([^{}]*)\}/g, (_, inside: string) =>
      /\b(?:return|process\.exit)\b/.test(inside) && !/\bthrow\b/.test(inside) ? "" : inside,
    );
    if (next === text) return text;
    text = next;
  }
}

/** Is the error used by this name? `{ error: true }` and `state.error` are other things. */
function uses(body: string, name: string): boolean {
  const word = new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`, "g");
  return [...body.matchAll(word)].some(({ index }) => {
    const before = body.slice(0, index).trimEnd();
    if (before.endsWith(".") && !before.endsWith("...")) return false;
    return !(/[{,]$/.test(before) && /^\s*:/.test(body.slice(index + name.length)));
  });
}

/** The id of the rule that a handler breaks, if any. */
function judge(handler: Handler, file: SourceFile): string | undefined {
  const body = file.code.slice(handler.from, handler.to);
  // A handler inside this one logs another error.
  const inner = handlersOf(body).reduce(
    (text, { from, to }) => text.slice(0, from) + " ".repeat(to - from) + text.slice(to),
    body,
  );
  const throughToThrow = withoutExits(inner);
  const log = LOGS.exec(throughToThrow);
  if (log !== null && /\bthrow\b/.test(throughToThrow.slice(log.index)))
    return "logged-and-rethrown";
  const used = handler.names.some((name) => uses(body, name));
  if (used || HANDS_ON.test(body)) return undefined;
  // Blanked in one text and there in the other: a comment.
  const { from, to } = handler.reason ?? handler;
  const strings = file.withStrings.slice(from, to);
  const raw = file.raw.slice(from, to);
  const hasReason = /\/\/|\/\*/.test(
    raw
      .split("")
      .filter((ch, index) => strings[index] !== ch)
      .join(""),
  );
  if (hasReason) return undefined;
  // `() => undefined` has a body like `() => null`: both choose a fallback.
  return body.trim() === "" ? "empty-catch" : "swallowed-error";
}

/** Is one of the patterns in the text? */
const hit = (patterns: readonly string[] | undefined, text: string, flags: string): boolean =>
  (patterns ?? []).some((pattern) => new RegExp(pattern, flags).test(text));

const VALUE = String.raw`[\w$.?!]+(?:\((?:[^()]|\([^()]*\))*\))?`;
/**
 * No secret: whether something was there (`Boolean(token)`, `!!token`,
 * `token !== undefined`), what a function masked, and how many there were.
 */
const PRESENCE = new RegExp(
  String.raw`\bBoolean\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)|!!\s*${VALUE}` +
    String.raw`|(?<![\w$.?!])${VALUE}\s*[!=]==?\s*(?:undefined|null)\b` +
    String.raw`|(?<![\w$.])(?:(?:mask|redact|scrub|count)\w*|(?:log|format)?[Nn]umber)\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)`,
  "g",
);

function checkFile(file: SourceFile, { rules, programs }: RuleList): Finding[] {
  const findings: Finding[] = [];
  const report = (rule: Rule, line: number) =>
    findings.push({
      rule: rule.id,
      severity: rule.severity,
      file: file.shown,
      line,
      message: rule.message,
      fix: rule.fix,
      reference: rule.reference,
    });
  const imported = (prefixes: readonly string[]) =>
    [...file.imports].some((name) =>
      prefixes.some((prefix) => name === prefix || name.startsWith(`${prefix}/`)),
    );
  const handlers = handlersOf(file.code).map((handler) => ({
    line: lineOf(file.code, handler.at),
    broken: judge(handler, file),
  }));

  const { exceptPath: printers } = rules.find(({ id }) => id === "console-call") ?? {};
  const isForPerson =
    isProgram(file, programs) || (printers !== undefined && new RegExp(printers).test(file.shown));

  for (const rule of rules) {
    if (rule.onlyIfImports !== undefined && !imported(rule.onlyIfImports)) continue;
    if (rule.id === "console-call" && isProgram(file, programs)) continue;
    if (rule.exceptPath !== undefined && new RegExp(rule.exceptPath).test(file.shown)) continue;
    if (rule.kind === "catch") {
      for (const { line, broken } of handlers) if (broken === rule.id) report(rule, line);
    } else if (rule.kind === "line" && rule.pattern !== undefined) {
      // Over the whole text: a chain may go on in the next line.
      const matches = file.code.matchAll(new RegExp(rule.pattern, "gm"));
      const lines = new Set([...matches].map(({ index }) => lineOf(file.code, index)));
      for (const line of lines) report(rule, line);
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*(?:\\?\\.\\s*)?\\(`, "g");
      const flags = rule.caseSensitive === true ? "" : "i";
      for (const match of file.code.matchAll(call)) {
        // A seed shows its password, and a tool the token that it made.
        if (isForPerson && /(?<![\w$])console\b/.test(match[0])) continue;
        const open = match.index + match[0].length - 1;
        const end = closing(file.code, open);
        if (end === undefined) continue;
        let code = file.code.slice(open + 1, end);
        let strings = file.withStrings.slice(open + 1, end);
        if (rule.unless !== undefined && new RegExp(rule.unless).test(code)) continue;
        // `pass=${pass} fail=${fail}` counts tests.
        if (/\bfail/i.test(strings)) code = code.replaceAll(/(?<![\w$.])pass(?![\w$])/g, "    ");
        if (NAMES_STAGE.test(file.code)) code = code.replaceAll(/(?<![\w$.])env(?![\w$])/g, "   ");
        for (const { 0: said, index } of code.matchAll(PRESENCE)) {
          const without = (text: string) =>
            `${text.slice(0, index)}${" ".repeat(said.length)}${text.slice(index + said.length)}`;
          code = without(code);
          strings = without(strings);
        }
        if (hit(rule.forbid, code, flags) || hit(rule.forbidInStrings, strings, flags))
          report(rule, lineOf(file.code, match.index));
      }
    }
  }
  return findings;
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
      `log-scan: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`,
    );
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const { root, ignore } = options;
  try {
    if (!existsSync(root) || !statSync(root).isDirectory())
      throw new InputError(`not a folder: ${root}`);
    const list = loadRules(options.rules);
    const all = listFiles(root).map((path) => ({ path, shown: relative(root, path) }));
    const files = all.filter(
      ({ shown }) => !ignore.some((left) => shown === left || shown.startsWith(`${left}/`)),
    );
    if (files.length === 0) throw new InputError(`no source file to read under ${root}`);
    const sources = files.map(({ path, shown }) => ({
      path,
      shown,
      raw: reading(path, () => readFileSync(path, "utf8")),
    }));
    const programs = sources.flatMap((file) =>
      isProgram(file, list.programs) ? [file.shown] : [],
    );
    if (programs.length > 0)
      console.error(`log-scan: may print text for a person: ${programs.join(", ")}`);

    const exempt = files.filter(({ shown }) =>
      list.rules.some(
        ({ exceptPath }) => exceptPath !== undefined && RegExp(exceptPath).test(shown),
      ),
    ).length;
    if (exempt > 0)
      console.error(
        `log-scan: ${exempt} files are tests, scripts or settings: not every rule read them`,
      );

    const findings = sources.flatMap(({ path, shown, raw }) => {
      // `<T>value` is a cast in .ts and .mts.
      const jsx = /\.(?:tsx|js|mjs)$/.test(path);
      const code = blank(raw, false, jsx);
      const imports = importsOf(code, raw);
      return checkFile({ shown, raw, code, withStrings: blank(raw, true, jsx), imports }, list);
    });
    findings.sort((a, b) =>
      a.severity === b.severity
        ? a.file.localeCompare(b.file) || a.line - b.line
        : a.severity === "error"
          ? -1
          : 1,
    );

    const errors = findings.filter((finding) => finding.severity === "error").length;
    const warnings = findings.length - errors;
    const ignored = all.length - files.length;
    if (options.json)
      console.log(
        JSON.stringify(
          { root, files: files.length, ignored, exempt, programs, errors, warnings, findings },
          null,
          2,
        ),
      );
    else {
      process.stdout.write(textOf(findings));
      console.log(
        `${files.length} files, ${ignored} ignored, ${errors} errors, ${warnings} warnings`,
      );
    }
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`log-scan: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
