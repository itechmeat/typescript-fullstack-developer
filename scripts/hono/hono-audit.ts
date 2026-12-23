#!/usr/bin/env bun
/**
 * Scans the source of a Hono project for breaks of the rules of the topic
 * hono and for Hono 4 APIs that version 5 removed or deprecated.
 *
 *   bun hono-audit.ts [--root <dir>] [--rules <file>] [--strict] [--json]
 *
 * It reads the rules from assets/hono/audit-rules.json (next to this
 * script in the skill), reads every .ts, .tsx, .mts, .cts, .js and .mjs
 * file under the root (node_modules, dist, build, coverage and hidden
 * folders are skipped), removes comments, and checks each rule. It also
 * reads the nearest package.json and the tsconfig*.json files of the root.
 *
 * A rule about Hono 5 (`minMajor`) is skipped, and the number of skipped
 * rules is printed to stderr, when package.json names an older version: its
 * repair would not run there.
 *
 * A finding is a question to answer, not a verdict: the scan reads text
 * with patterns and cannot see types. Read the reference a finding names.
 * It changes nothing.
 *
 * Exit codes:
 *   0  no finding of severity error (and no finding at all with --strict)
 *   1  findings of severity error were found (or any finding with --strict)
 *   2  input error (bad argument, missing root, no source file under the
 *      root, unreadable rule list)
 *
 * Needs: Bun. No other dependency.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

type Severity = "error" | "warning";

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly kind: "line" | "call" | "project";
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly pattern?: string;
  readonly callee?: string;
  readonly maxArgs?: number;
  readonly requireAll?: readonly string[];
  readonly forbid?: readonly string[];
  readonly files?: "source" | "all";
  readonly skipFiles?: string;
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

interface SourceFile {
  readonly path: string;
  readonly shown: string;
  readonly isTest: boolean;
  /** The text with comments replaced by spaces; line numbers are kept. */
  readonly code: string;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun hono-audit.ts [options]

Scans a Hono project for breaks of the rules of the topic hono and for
Hono 4 APIs removed or deprecated in Hono 5. Changes nothing.

  --root <dir>    the project folder to scan (default: the current directory)
  --rules <file>  another rule list (default: assets/hono/audit-rules.json of the skill)
  --strict        a warning also fails the run
  --json          print the findings as JSON
  --help          print this text

Exit codes: 0 no error finding, 1 error findings (or any finding with
--strict), 2 input error.`;

const CODE_FILE = /\.(ts|tsx|mts|cts|js|mjs)$/;
const TEST_FILE = /(\.(test|spec|journey)\.[cm]?[jt]sx?$)|((^|\/)(tests?|__tests__|e2e)\/)/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function parseArgs(argv: readonly string[]) {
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
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringList(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isRule(value: unknown): value is Rule {
  if (!isRecord(value)) return false;
  const { id, severity, kind, message, fix, reference } = value;
  const { pattern, callee, maxArgs, requireAll, forbid, files, skipFiles, minMajor } = value;
  return (
    typeof id === "string" &&
    (severity === "error" || severity === "warning") &&
    (kind === "line" || kind === "call" || kind === "project") &&
    typeof message === "string" &&
    typeof fix === "string" &&
    typeof reference === "string" &&
    (pattern === undefined || typeof pattern === "string") &&
    (callee === undefined || typeof callee === "string") &&
    (maxArgs === undefined || typeof maxArgs === "number") &&
    (requireAll === undefined || isStringList(requireAll)) &&
    (forbid === undefined || isStringList(forbid)) &&
    (files === undefined || files === "source" || files === "all") &&
    (skipFiles === undefined || typeof skipFiles === "string") &&
    (minMajor === undefined || typeof minMajor === "number")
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

/** Replaces comments with spaces, keeping strings, line breaks and positions. */
function stripComments(text: string): string {
  const out = text.split("");
  let i = 0;
  let quote: string | undefined;
  while (i < text.length) {
    const ch = text[i];
    if (quote !== undefined) {
      if (ch === "\\") i += 2;
      else {
        if (ch === quote) quote = undefined;
        i++;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      i++;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") out[i++] = " ";
    } else if (ch === "/" && text[i + 1] === "*") {
      while (i < text.length && !(text[i] === "*" && text[i + 1] === "/")) {
        if (text[i] !== "\n") out[i] = " ";
        i++;
      }
      if (i < text.length) out[i] = out[i + 1] = " ";
      i += 2;
    } else i++;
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

/** The arguments of a call whose "(" is at `open`, split at top-level commas. */
function callArguments(code: string, open: number): string[] | undefined {
  const args: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = open + 1;
  for (let i = open; i < code.length; i++) {
    const ch = code[i];
    if (quote !== undefined) {
      if (ch === "\\") i++;
      else if (ch === quote) quote = undefined;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") {
      depth--;
      if (depth === 0) {
        const last = code.slice(start, i).trim();
        // `f()` has no argument; a trailing comma `f(a,)` adds none.
        if (last !== "") args.push(last);
        return args;
      }
    } else if (ch === "," && depth === 1) {
      args.push(code.slice(start, i).trim());
      start = i + 1;
    }
  }
  return undefined;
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
  const lines = file.code.split("\n");
  for (const rule of rules) {
    if (rule.kind === "project") continue;
    if ((rule.files ?? "source") === "source" && file.isTest) continue;
    if (rule.skipFiles !== undefined && new RegExp(rule.skipFiles).test(file.shown)) continue;
    if (rule.kind === "line" && rule.pattern !== undefined) {
      const pattern = new RegExp(rule.pattern);
      lines.forEach((text, index) => {
        if (pattern.test(text)) report(rule, index + 1);
      });
    }
    if (rule.kind === "call" && rule.callee !== undefined) {
      const call = new RegExp(`(?<![\\w.$])(?:${rule.callee})\\s*\\(`, "g");
      for (const match of file.code.matchAll(call)) {
        const open = match.index + match[0].length - 1;
        const args = callArguments(file.code, open);
        if (args === undefined) continue;
        const text = args.join(",");
        const tooFew = rule.maxArgs !== undefined && args.length <= rule.maxArgs;
        const missing = (rule.requireAll ?? []).some((pattern) => !new RegExp(pattern).test(text));
        const forbidden = (rule.forbid ?? []).some((pattern) => new RegExp(pattern).test(text));
        if (tooFew || missing || forbidden) report(rule, lineOf(file.code, match.index));
      }
    }
  }
}

function findPackageJson(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, "package.json");
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}

/** The major version in the nearest package.json, or undefined when it cannot be read. */
function installedMajor(root: string): number | undefined {
  const file = findPackageJson(root);
  if (file === undefined) return undefined;
  try {
    const manifest: unknown = JSON.parse(readFileSync(file, "utf8"));
    const digits = /\d+/.exec((isRecord(manifest) ? honoSpec(manifest) : undefined) ?? "");
    return digits === null ? undefined : Number(digits[0]);
  } catch {
    return undefined; // checkProject reports the file.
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
  const source = files.filter((file) => !file.isTest);
  const usesHono = files.some((file) => /from\s+["']hono["']/.test(file.code));

  for (const file of source) {
    const serve = /(?<![\w.$])Bun\.serve\s*\(/.exec(file.code);
    if (serve !== null && /^\s*export\s+default\b/m.test(file.code))
      report("serve-and-default-export", file.shown, lineOf(file.code, serve.index));

    for (const declared of file.code.matchAll(
      /\b(?:const|let)\s+(\w+)\s*=\s*new\s+Hono\s*(?:<[^;]*?>)?\s*\([^)]*\)\s*;?\s*$/gm,
    )) {
      const name = declared[1];
      const added = new RegExp(
        `^\\s*${name}\\s*\\.(get|post|put|patch|delete|all|on|query|route)\\s*\\(`,
        "m",
      ).exec(file.code);
      if (added !== null) report("unchained-routes", file.shown, lineOf(file.code, added.index));
    }
  }

  const socket = source.find((file) =>
    /\bupgradeWebSocket\b[^;]*from\s+["']@hono\/bun["']|import\s*\{[^}]*\bupgradeWebSocket\b[^}]*\}\s*from\s+["']@hono\/bun["']/.test(
      file.code,
    ),
  );
  if (socket !== undefined) {
    const passed = source.some((file) =>
      file.code
        .split("\n")
        .some(
          (text) =>
            !/^\s*import\b/.test(text) && /(\bwebsocket\s*[,}:]|\.\.\.websocket\b)/.test(text),
        ),
    );
    const imported = /\bupgradeWebSocket\b/.exec(socket.code);
    if (!passed)
      report(
        "websocket-handler-missing",
        socket.shown,
        imported === null ? 0 : lineOf(socket.code, imported.index),
      );
  }

  const onErrors = source.flatMap((file) =>
    [...file.code.matchAll(/\.onError\s*\(/g)].map((match) => ({
      file,
      line: lineOf(file.code, match.index),
    })),
  );
  const second = onErrors[1];
  if (second !== undefined) report("several-on-error", second.file.shown, second.line);

  if (usesHono && !source.some((file) => /\bsecureHeaders\s*\(/.test(file.code)))
    report("no-secure-headers", relative(root, root) || ".", 0);
  const bodyValidated = source.find((file) => /\(\s*["'](json|form)["']\s*,/.test(file.code));
  if (bodyValidated !== undefined && !source.some((file) => /\bbodyLimit\s*\(/.test(file.code)))
    report("no-body-limit", bodyValidated.shown, 0);

  const packageJson = findPackageJson(root);
  if (packageJson === undefined)
    console.error("hono-audit: no package.json found; the version check was skipped");
  else {
    try {
      const manifest: unknown = JSON.parse(readFileSync(packageJson, "utf8"));
      if (!isRecord(manifest)) throw new Error("package.json is not an object");
      const spec = honoSpec(manifest);
      const major = spec === undefined ? undefined : Number(/(\d+)/.exec(spec)?.[1]);
      if (spec !== undefined && (major === undefined || Number.isNaN(major) || major < 5))
        report("hono-version", relative(root, packageJson) || "package.json", 0);
      if (spec === undefined && usesHono)
        console.error(`hono-audit: ${packageJson} does not list hono`);
    } catch (error) {
      console.error(`hono-audit: cannot read ${packageJson}: ${String(error)}`);
    }
  }

  for (const name of readdirSync(root).filter((entry) => /^tsconfig.*\.json$/.test(entry))) {
    const text = stripComments(readFileSync(join(root, name), "utf8"));
    const match = /"moduleResolution"\s*:\s*"(node|node10)"/i.exec(text);
    if (match !== null) report("module-resolution-node10", name, lineOf(text, match.index));
  }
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
    const major = installedMajor(options.root);
    const all = loadRules(options.rules);
    const rules = all.filter((rule) => major === undefined || major >= (rule.minMajor ?? 0));
    if (rules.length < all.length)
      console.error(
        `hono-audit: package.json names hono ${major}: ${all.length - rules.length} rule(s) for a newer version skipped`,
      );
    const files: SourceFile[] = listFiles(options.root).map((path) => {
      const shown = relative(options.root, path);
      return {
        path,
        shown,
        isTest: TEST_FILE.test(shown),
        code: stripComments(readFileSync(path, "utf8")),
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
    if (options.json) {
      console.log(
        JSON.stringify(
          { root: options.root, files: files.length, errors, warnings, findings },
          null,
          2,
        ),
      );
    } else {
      for (const finding of findings) {
        const where = finding.line > 0 ? `${finding.file}:${finding.line}` : finding.file;
        console.log(
          `${where}  ${finding.severity}  ${finding.rule}\n  ${finding.message}\n  fix: ${finding.fix} (${finding.reference})`,
        );
      }
      console.log(`${files.length} files, ${errors} errors, ${warnings} warnings`);
    }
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
