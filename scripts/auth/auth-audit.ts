#!/usr/bin/env bun
/**
 * Audits authentication in a TypeScript project: protections that are
 * switched off, session cookies without flags, tokens where a script can
 * read them, defaults of Better Auth that keep a thief signed in or tell
 * who has an account, a policy nobody tests.
 *
 *   bun auth-audit.ts [--root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/auth/audit-rules.json (next to this script
 * in the skill), every .ts, .tsx, .js and .jsx file under the root and every
 * package.json. Skipped: node_modules, dist, build, coverage, out, hidden
 * folders. Tests (*.test.*, *.journey.*, folders test, tests and e2e) are
 * read only to see which policy they import. In a workspace, name its root:
 * a policy and its test may live in different packages.
 *
 * Statements (the contract):
 *   1. Comments never change what is reported. The text of strings is read
 *      only by a rule marked `"reads": "strings"`.
 *   2. A rule with onlyIfImports applies only to a file that imports one of
 *      those modules; a rule with `when` only to a call whose arguments
 *      match it.
 *   3. No file that imports Better Auth or Hono under the root is an input
 *      error, never a pass.
 *
 * The audit reads text with patterns. It cannot see an option that comes
 * from a variable or a function, so a finding is a question to answer. What
 * a running application does is the question of auth-probe.ts. It changes
 * nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source to audit,
 *      unreadable rule list)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative, resolve } from "node:path";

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

const CONCERNS_AUTH = /^(?:better-auth|@better-auth|hono)(?:\/|$)/;
const POLICY_FILE = /^(?:policy|policies|authorization|abac|rbac)\.[jt]sx?$/;
const OLD_CLI = "@better-auth/cli";

const USAGE = `Usage: bun auth-audit.ts [options]

Audits authentication in a TypeScript project. Changes nothing.

  --root <dir>    the project folder (default: the current directory)
  --rules <file>  another rule list (default: assets/auth/audit-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.[jt]sx?$/;
const GENERATED = /\.gen\.|\.d\.ts$/;
const TEST_FILE = /\.(?:test|test-d|spec|journey)\.|(?:^|\/)(?:tests?|e2e|__tests__)\//;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function parseArgs(argv: readonly string[]) {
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
  const { id, severity, kind, message, fix, reference, callee, pattern, when, reads } = value;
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
    (when === undefined || typeof when === "string") &&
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
    return rule;
  });
}

/**
 * Blanks what is not code, keeping every line break and position:
 * comments, the text of string and template literals, regex literals. The
 * expressions inside `${ }` stay code, and the backticks and `${` `}` stay,
 * so a rule can still see that a template has a substitution. In JSX a slash
 * after `<` or before `>` closes a tag and starts no regex.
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
    /[(,=:[!&|?{};+\-*%>~^]$/.test(previous) ||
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
    } else if (ch === "/" && next !== ">" && regexMayStart()) {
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
      else if (entry.name === "package.json") found.push(path);
      else if (CODE_FILE.test(entry.name) && !GENERATED.test(entry.name)) found.push(path);
    }
  };
  walk(root);
  return found.toSorted();
}

/** "./auth/policy.ts" and "@app/policy" are both "policy". */
const stem = (path: string): string => basename(path).replace(CODE_FILE, "");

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

const found = (rule: Rule, file: string, line: number): Finding => ({
  rule: rule.id,
  severity: rule.severity,
  file,
  line,
  message: rule.message,
  fix: rule.fix,
  reference: rule.reference,
});

function checkFile(file: SourceFile, rules: readonly Rule[]): Finding[] {
  const findings: Finding[] = [];
  for (const rule of rules) {
    if (rule.onlyIfImports?.some((name) => file.imports.has(name)) === false) continue;
    const code = rule.reads === "strings" ? file.withStrings : file.code;
    if (rule.kind === "text" && rule.pattern !== undefined) {
      for (const match of code.matchAll(new RegExp(rule.pattern, "g")))
        findings.push(found(rule, file.shown, lineOf(code, match.index)));
    } else if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*(?:<[^()]*>)?\\s*\\(`, "g");
      for (const match of code.matchAll(call)) {
        const args = argumentsText(code, match.index + match[0].length - 1);
        if (args === undefined) continue;
        if (rule.when !== undefined && !new RegExp(rule.when).test(args)) continue;
        const forbidden = rule.forbid?.some((pattern) => new RegExp(pattern).test(args));
        const missing = rule.requireAll?.some((pattern) => !new RegExp(pattern).test(args));
        // A rule without a condition on the arguments forbids the call itself.
        const always = rule.forbid === undefined && rule.requireAll === undefined;
        if (always || forbidden === true || missing === true)
          findings.push(found(rule, file.shown, lineOf(code, match.index)));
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

  const tested = new Set(tests.flatMap((file) => [...file.imports].map((name) => stem(name))));
  for (const file of files) {
    const name = basename(file.shown);
    if (!POLICY_FILE.test(name) || tested.has(stem(name))) continue;
    if (/\bexport\s+(?:const|(?:async\s+)?function)\b/.test(file.code))
      report("policy-without-test", file.shown, 0);
  }

  for (const { shown, text } of manifests) {
    const index = text.indexOf(`"${OLD_CLI}"`);
    if (index >= 0) report("old-cli", shown, lineOf(text, index));
  }
  return findings;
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
    for (const path of listFiles(options.root)) {
      const raw = readFileSync(path, "utf8");
      const shown = relative(options.root, path);
      if (basename(path) === "package.json") {
        manifests.push({ shown, text: raw });
        continue;
      }
      const code = blank(raw);
      sources.push({
        shown,
        code,
        withStrings: blank(raw, true),
        imports: importsOf(code, raw),
      });
    }
    const files = sources.filter((file) => !TEST_FILE.test(file.shown));
    const tests = sources.filter((file) => TEST_FILE.test(file.shown));
    if (!files.some((file) => [...file.imports].some((name) => CONCERNS_AUTH.test(name))))
      throw new InputError(`no file under ${options.root} imports better-auth or hono`);

    const findings = [
      ...files.flatMap((file) => checkFile(file, rules)),
      ...checkProject(files, tests, manifests, rules),
    ];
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
      console.error(`auth-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
