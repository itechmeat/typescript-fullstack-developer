#!/usr/bin/env bun
/**
 * Scans the TypeScript source of a project for breaks of the rules of the
 * topic database: SQL built from strings, an async callback in a
 * synchronous SQLite transaction, values inside a CHECK, float money,
 * Postgres timestamps without a time zone, queries in loops, OFFSET pages,
 * migrations at import, a domain that imports the database, `drizzle-kit
 * push` in package scripts and SQLite without its pragmas.
 *
 *   bun db-scan.ts [--root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/database/scan-rules.json (next to this
 * script in the skill), every .ts, .tsx, .mts, .cts, .js and .mjs file
 * under the root (node_modules, dist, build, coverage, out and hidden
 * folders are skipped) and the package.json of the root.
 *
 * Statements (the contract):
 *   1. Comments and regular expression literals never change what is
 *      reported. The text of string and template literals is read only by
 *      a rule marked `"reads": "strings"` (a column name, a module name);
 *      the code inside `${ }` of a template literal is always code.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules.
 *   3. No source file under the root is an input error, never a pass.
 *
 * A finding is a question to answer, not a verdict: the scan reads text
 * with patterns and cannot see types. Read the reference a finding names.
 * It changes nothing.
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
  readonly kind: "call" | "line" | "loop" | "project";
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

const USAGE = `Usage: bun db-scan.ts [options]

Scans a project for breaks of the rules of the topic database. Changes nothing.

  --root <dir>    the project folder (default: the current directory)
  --rules <file>  another rule list (default: assets/database/scan-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function parseArgs(argv: readonly string[]) {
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
    (kind === "call" || kind === "line" || kind === "loop" || kind === "project") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    optionalString("callee") &&
    optionalString("pattern") &&
    optionalString("pathPattern") &&
    optionalList("forbid") &&
    optionalList("requireAll") &&
    optionalList("onlyIfImports") &&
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
    return rule;
  });
}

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

/** The index after the block or statement that follows position `from` (a loop body). */
function bodyEnd(code: string, from: number): number {
  let i = from;
  while (i < code.length && /\s/.test(code[i]!)) i++;
  if (code[i] !== "{") {
    const end = code.indexOf(";", i);
    return end === -1 ? code.length : end;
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

function checkFile(file: SourceFile, rules: readonly Rule[], findings: Finding[]): void {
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

  for (const rule of rules) {
    const code = rule.reads === "strings" ? file.withStrings : file.code;
    if (rule.onlyIfImports !== undefined && !imported(rule.onlyIfImports)) continue;
    if (rule.pathPattern !== undefined && !new RegExp(rule.pathPattern).test(file.shown)) continue;
    if (rule.kind === "line" && rule.pattern !== undefined) {
      const pattern = new RegExp(rule.pattern);
      code.split("\n").forEach((text, index) => {
        if (pattern.test(text)) report(rule, index + 1);
      });
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*\\(`, "g");
      for (const match of code.matchAll(call)) {
        const args = argumentsText(code, match.index + match[0].length - 1);
        if (args === undefined) continue;
        const conditions = (rule.forbid ?? []).length + (rule.requireAll ?? []).length;
        const forbidden = (rule.forbid ?? []).some((pattern) => new RegExp(pattern).test(args));
        const missing = (rule.requireAll ?? []).some((pattern) => !new RegExp(pattern).test(args));
        if (conditions === 0 || forbidden || missing) report(rule, lineOf(code, match.index));
      }
    } else if (rule.kind === "loop" && rule.pattern !== undefined) {
      const query = new RegExp(rule.pattern);
      const loops =
        /\b(?:for|while)\s*\(|\.(?:forEach|map|flatMap)\s*\(\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/g;
      for (const match of file.code.matchAll(loops)) {
        let start = match.index + match[0].length;
        if (match[0].startsWith("for") || match[0].startsWith("while")) {
          const head = argumentsText(file.code, match.index + match[0].length - 1);
          if (head === undefined) continue;
          start = match.index + match[0].length + head.length + 1;
        }
        const body = file.code.slice(start, bodyEnd(file.code, start));
        const hit = query.exec(body);
        if (hit !== null) report(rule, lineOf(file.code, start + hit.index));
      }
    }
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
  const report = (id: string, file: string, line: number) => {
    const rule = byId.get(id);
    if (rule !== undefined)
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

  const manifest = join(root, "package.json");
  if (existsSync(manifest)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));
      const scripts = isRecord(parsed) ? parsed["scripts"] : undefined;
      if (isRecord(scripts))
        for (const [name, command] of Object.entries(scripts))
          if (typeof command === "string" && /\bdrizzle-kit\s+push\b/.test(command))
            report("kit-push-in-scripts", `package.json (${name})`, 0);
    } catch (error) {
      console.error(`db-scan: cannot read ${manifest}: ${String(error)}`);
    }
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
    if (missing.length > 0) report("sqlite-pragmas-missing", opener.shown, 0);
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
    const files: SourceFile[] = listFiles(options.root).map((path) => {
      const raw = readFileSync(path, "utf8");
      const code = blank(raw);
      return {
        shown: relative(options.root, path),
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
          { root: options.root, files: files.length, errors, warnings, findings },
          null,
          2,
        ),
      );
    else {
      for (const f of findings)
        console.log(
          `${f.line > 0 ? `${f.file}:${f.line}` : f.file}  ${f.severity}  ${f.rule}\n  ${f.message}\n  fix: ${f.fix} (${f.reference})`,
        );
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings`);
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
