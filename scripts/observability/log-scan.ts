#!/usr/bin/env bun
/**
 * Scans the TypeScript source of a project for breaks of the rules of the
 * topic observability: stray console calls, errors that are caught and
 * disappear, errors that are logged twice, log calls that pass a whole
 * request or a field with the name of a secret, event names built from
 * values, and metric attributes without a limit.
 *
 *   bun log-scan.ts [--root <dir>] [--ignore <path>]... [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/observability/scan-rules.json (next to this
 * script in the skill) and every .ts, .tsx, .mts, .cts, .js and .mjs file
 * under the root. node_modules, dist, build, coverage, out and hidden folders
 * are skipped. --ignore leaves out a file or a folder, for example a command
 * line tool whose output is text; the number of ignored files is printed.
 *
 * The rule list also declares `commandLinePrograms`: entry points, by the end
 * of their path, that print text for a person. The rule console-call leaves
 * exactly these out, every other rule reads them, and the ones that were
 * found are printed to stderr.
 *
 * Statements (the contract):
 *   1. A trigger inside a comment, a string or a regular expression literal
 *      is never reported. The same trigger as code always is, also inside
 *      `${ }` of a template literal.
 *   2. A handler (`catch { }`, `.catch(() => ...)`) that does not use, log or
 *      throw the error is reported, unless a comment inside it gives the
 *      reason. The scan cannot judge the reason; a reader does.
 *   3. No source file under the root is an input error, never a pass.
 *   4. A console call in a declared command line program is not reported, and
 *      the program is named. In any other file, also one with a similar name,
 *      it is reported.
 *
 * A finding is a question to answer, not a verdict: the scan reads text with
 * patterns and cannot see types. It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source file, unreadable
 *      rule list)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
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
  /** Comments, string text and regex literals blanked; template `${ }` kept. Lines kept. */
  readonly code: string;
  /** Only comments and regex literals blanked. */
  readonly withStrings: string;
  readonly imports: ReadonlySet<string>;
}

class InputError extends Error {}

const USAGE = `Usage: bun log-scan.ts [options]

Scans a project for breaks of the rules of the topic observability. Changes nothing.

  --root <dir>     the project folder (default: the current directory)
  --ignore <path>  a file or folder under the root to leave out (repeat it for more)
  --rules <file>   another rule list (default: assets/observability/scan-rules.json of the skill)
  --strict         a warning also fails the run
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function parseArgs(argv: readonly string[]) {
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
    else throw new InputError(`unknown argument: ${arg}`);
  }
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
  const optionalList = (key: string) => value[key] === undefined || isStringList(value[key]);
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    (kind === "call" || kind === "line" || kind === "catch") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    optionalString("callee") &&
    optionalString("pattern") &&
    optionalString("exceptPath") &&
    optionalList("forbid") &&
    optionalList("forbidInStrings") &&
    optionalList("onlyIfImports")
  );
}

/** `password`, `newPassword`, `user_email`: the name anywhere in an identifier, with `-` and `_` between its letters. */
function secretPatterns(names: readonly string[], safe: readonly string[]) {
  const name = names.map((word) => word.split("").join("[-_]?")).join("|");
  const notSafe = `(?!(?:${safe.join("|") || "$^"})\\b)`;
  return {
    // A property, a shorthand or the end of a chain: `{ token }`, `token: x`, `user.password`.
    // `hasToken` and `tokenCount` say something about a secret and are fine.
    $SECRET: `(?:^|[{,:(\\[\\s.])${notSafe}(?!has|is)[\\w$]*(?:${name})s?\\s*(?=[:,})\\]]|$)`,
    $SECRET_KEY_IN_QUOTES: `["'][\\w-]*(?:${name})["']\\s*:`,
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
    safeNames,
    commandLinePrograms = [],
  } = isRecord(parsed) ? parsed : {};
  if (!Array.isArray(rules) || rules.length === 0) throw new InputError(`${file}: no "rules" list`);
  if (!isStringList(secretNames) || secretNames.length === 0)
    throw new InputError(`${file}: no "secretNames" list`);
  const patterns: Readonly<Record<string, string>> = secretPatterns(
    secretNames,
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
    return {
      ...rule,
      forbid: filled(rule.forbid),
      forbidInStrings: filled(rule.forbidInStrings),
    };
  });
  return { rules: filledRules, programs };
}

/** `apps/api/src/db/migrate.ts` is the declared `src/db/migrate.ts`; `old-src/db/migrate.ts` is not. */
const isProgram = (shown: string, programs: readonly string[]): boolean =>
  programs.some((path) => shown === path || shown.endsWith(`/${path}`));

/**
 * Blanks what is not code, keeping every line break and position:
 * comments, the text of string and template literals, regex literals. The
 * expressions inside `${ }` stay code, and the backticks and `${` `}` stay,
 * so a rule can still see that a template has a substitution.
 */
export function blank(text: string, keepStrings = false): string {
  const out = text.split("");
  const hide = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n") out[k] = " ";
  };
  const hideText = (from: number, to: number) => {
    if (!keepStrings) hide(from, to);
  };
  // A stack of open template literals and the brace depth inside each `${ }`.
  const templates: number[] = [];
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
        previous = ch;
      }
      i++;
    }
  }
  return out.join("");
}

function listFiles(root: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || SKIP_DIRS.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (CODE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) found.push(path);
    }
  };
  walk(root);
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
  for (const match of code.matchAll(/\b(?:from|import)\s*\(?\s*(["'])/g)) {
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
}

const namesIn = (text: string): string[] => text.match(/[A-Za-z_$][\w$]*/g) ?? [];

/** `catch (e) { }`, `catch { }`, `.catch((e) => { })` and `.catch(() => value)`. */
function handlersOf(code: string): Handler[] {
  const found: Handler[] = [];
  for (const match of code.matchAll(/(?<![.\w$])catch\s*(?:\(([^)]*)\)\s*)?\{/g)) {
    const open = match.index + match[0].length - 1;
    const end = closing(code, open);
    if (end === undefined) continue;
    const binding = (match[1] ?? "").replace(/:.*$/s, "");
    found.push({ at: match.index, names: namesIn(binding), from: open + 1, to: end });
  }
  const promise = /\.catch\s*\(\s*(?:async\s*)?(?:\(([^)]*)\)|([A-Za-z_$][\w$]*))\s*=>\s*/g;
  for (const match of code.matchAll(promise)) {
    const call = closing(code, code.indexOf("(", match.index));
    if (call === undefined) continue;
    const start = match.index + match[0].length;
    const block = code[start] === "{" ? closing(code, start) : undefined;
    const binding = (match[1] ?? match[2] ?? "").replace(/:.*$/s, "");
    found.push({
      at: match.index,
      names: namesIn(binding),
      from: block === undefined ? start : start + 1,
      to: block ?? call,
    });
  }
  return found;
}

const LOGS = /\b(?:log|logger|console)\s*\.\s*(?:warn|error|fatal)\s*\(/;
const HANDS_ON = /\b(?:throw|reject|log|logger|console|report\w*|captureException)\b/;

/** A block without blocks inside that ends the handler: a log in it is not followed by the throw after it. */
const LEAVES = /\{[^{}]*\b(?:return|process\.exit)\b[^{}]*\}/g;

/** The id of the rule that a handler breaks, if any. */
function judge(handler: Handler, file: SourceFile): string | undefined {
  const body = file.code.slice(handler.from, handler.to);
  // A value inside a template keeps its braces: they are no block.
  const throughToThrow = body.replace(/\$\{[^{}]*\}/g, "").replace(LEAVES, "");
  if (LOGS.test(throughToThrow) && /\bthrow\b/.test(throughToThrow)) return "logged-and-rethrown";
  const used = handler.names.some((name) =>
    new RegExp(`(?<![\\w$])${name.replaceAll("$", "\\$")}(?![\\w$])`).test(body),
  );
  if (used || HANDS_ON.test(body)) return undefined;
  // Blanked in one text and there in the other: a comment.
  const strings = file.withStrings.slice(handler.from, handler.to);
  const raw = file.raw.slice(handler.from, handler.to);
  const hasReason = /\/\/|\/\*/.test(
    raw
      .split("")
      .filter((ch, index) => strings[index] !== ch)
      .join(""),
  );
  if (hasReason) return undefined;
  return body.trim() === "" || body.trim() === "undefined" ? "empty-catch" : "swallowed-error";
}

/** Is one of the patterns in the text? */
const hit = (patterns: readonly string[] | undefined, text: string): boolean =>
  (patterns ?? []).some((pattern) => new RegExp(pattern, "i").test(text));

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

  for (const rule of rules) {
    if (rule.onlyIfImports !== undefined && !imported(rule.onlyIfImports)) continue;
    if (rule.id === "console-call" && isProgram(file.shown, programs)) continue;
    if (rule.exceptPath !== undefined && new RegExp(rule.exceptPath).test(file.shown)) continue;
    if (rule.kind === "catch") {
      for (const { line, broken } of handlers) if (broken === rule.id) report(rule, line);
    } else if (rule.kind === "line" && rule.pattern !== undefined) {
      const pattern = new RegExp(rule.pattern);
      file.code.split("\n").forEach((text, index) => {
        if (pattern.test(text)) report(rule, index + 1);
      });
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*\\(`, "g");
      for (const match of file.code.matchAll(call)) {
        const open = match.index + match[0].length - 1;
        const end = closing(file.code, open);
        if (end === undefined) continue;
        if (
          hit(rule.forbid, file.code.slice(open + 1, end)) ||
          hit(rule.forbidInStrings, file.withStrings.slice(open + 1, end))
        )
          report(rule, lineOf(file.code, match.index));
      }
    }
  }
  return findings;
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
    const programs = files.flatMap(({ shown }) => (isProgram(shown, list.programs) ? [shown] : []));
    if (programs.length > 0)
      console.error(`log-scan: may print text for a person: ${programs.join(", ")}`);

    const findings = files.flatMap(({ path, shown }) => {
      const raw = readFileSync(path, "utf8");
      const code = blank(raw);
      const imports = importsOf(code, raw);
      return checkFile({ shown, raw, code, withStrings: blank(raw, true), imports }, list);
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
          { root, files: files.length, ignored, programs, errors, warnings, findings },
          null,
          2,
        ),
      );
    else {
      for (const f of findings)
        console.log(
          `${f.file}:${f.line}  ${f.severity}  ${f.rule}\n  ${f.message}\n  fix: ${f.fix} (${f.reference})`,
        );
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
