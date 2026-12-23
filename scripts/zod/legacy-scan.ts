#!/usr/bin/env bun
/**
 * Finds Zod API written from memory of Zod 3 or early Zod 4: removed
 * parameters and methods, deprecated forms and legacy spellings. Agents
 * write these by habit; some compile and do nothing (an ignored error
 * parameter), some fail only at run time.
 *
 *   bun legacy-scan.ts [paths...] [--fail-on removed|deprecated|legacy|none] [--rules <file>] [--json]
 *
 * paths      files or folders. Default: the current folder. Folders named
 *            node_modules, dist, build, coverage, out and folders that
 *            start with a dot are skipped, and so are declaration files.
 *            Only files that import zod, zod/mini or @zod/mini are read.
 * --fail-on  the lowest severity that makes the exit code 1. Default:
 *            deprecated (removed and deprecated fail, legacy is listed).
 * --rules    the rule list. Default: assets/zod/legacy-api.json of this
 *            skill. Each rule has id, severity, pattern, an optional
 *            lineAlso pattern the same line must also match, an optional
 *            insideCall pattern (the match counts only inside the arguments
 *            of a call of such a method, or in a file that names
 *            RefinementCtx), message and replacement.
 * --json     print one JSON object instead of text.
 *
 * The scan matches regular expressions line by line after blanking
 * comments. It does not run the compiler: a name that only looks like a
 * Zod call can be reported, and a call split over lines can be missed.
 * Read each reported line before changing it.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing path, no file that imports zod under the paths,
 *      unreadable rule file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun legacy-scan.ts [paths...] [--fail-on removed|deprecated|legacy|none] [--rules <file>] [--json]

Lists Zod 3 and deprecated Zod API in files that import Zod.

Examples:
  bun legacy-scan.ts src                      fail on removed and deprecated API
  bun legacy-scan.ts src --fail-on removed    fail only on API that is gone
  bun legacy-scan.ts src --json               one JSON object

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

const SEVERITIES = ["legacy", "deprecated", "removed"] as const;
type Severity = (typeof SEVERITIES)[number];

function isSeverity(value: unknown): value is Severity {
  return SEVERITIES.some((severity) => severity === value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly pattern: RegExp;
  readonly lineAlso: RegExp | undefined;
  readonly insideCall: RegExp | undefined;
  readonly message: string;
  readonly replacement: string;
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly rule: string;
  readonly severity: Severity;
  readonly message: string;
  readonly replacement: string;
  readonly text: string;
}

class InputError extends Error {}

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const SOURCE_FILE = /\.[cm]?[jt]sx?$/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;
const IMPORTS_ZOD = /(from\s+|import\s*\(\s*|require\s*\(\s*)["'](zod|zod\/[\w/-]+|@zod\/mini)["']/;

function collect(path: string, into: string[]): void {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (SOURCE_FILE.test(path) && !DECLARATION_FILE.test(path)) into.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    collect(join(path, name), into);
  }
}

/** Replaces comments with spaces and keeps line breaks, so line numbers stay right. Strings are kept. */
export function blankComments(text: string): string {
  let out = "";
  let index = 0;
  let quote: string | undefined;
  while (index < text.length) {
    const char = text.charAt(index);
    const next = text[index + 1];
    if (quote !== undefined) {
      out += char;
      if (char === "\\") {
        out += next ?? "";
        index += 2;
        continue;
      }
      if (char === quote) quote = undefined;
      index += 1;
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      index += 1;
      continue;
    }
    if (char === "/" && next === "/") {
      while (index < text.length && text[index] !== "\n") {
        out += " ";
        index += 1;
      }
      continue;
    }
    if (char === "/" && next === "*") {
      const end = text.indexOf("*/", index + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(index, stop).replace(/[^\n]/g, " ");
      index = stop;
      continue;
    }
    out += char;
    index += 1;
  }
  return out;
}

function loadRules(path: string): Rule[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read rules ${path}: ${errorText(error)}`);
  }
  const list = isRecord(parsed) ? parsed["rules"] : undefined;
  if (!Array.isArray(list)) throw new InputError(`${path}: "rules" must be a list`);
  return list.map((entry: unknown, index): Rule => {
    if (!isRecord(entry))
      throw new InputError(`${path}: rule ${index + 1} needs id, pattern, message and replacement`);
    const { id, severity, pattern, lineAlso, insideCall, message, replacement } = entry;
    if (
      typeof id !== "string" ||
      typeof pattern !== "string" ||
      typeof message !== "string" ||
      typeof replacement !== "string"
    ) {
      throw new InputError(`${path}: rule ${index + 1} needs id, pattern, message and replacement`);
    }
    if (!isSeverity(severity)) throw new InputError(`${path}: rule ${id} has an unknown severity`);
    try {
      return {
        id,
        severity,
        pattern: new RegExp(pattern, "g"),
        lineAlso: typeof lineAlso === "string" ? new RegExp(lineAlso) : undefined,
        insideCall:
          typeof insideCall === "string"
            ? new RegExp(`\\.(?:${insideCall})\\s*\\(|\\bz\\.(?:${insideCall})\\s*\\(`, "g")
            : undefined,
        message,
        replacement,
      };
    } catch (error) {
      throw new InputError(`${path}: rule ${id}: ${errorText(error)}`);
    }
  });
}

/** The spans of the arguments of every call that `call` matches. Brackets in strings do not count. */
function argumentSpans(code: string, call: RegExp): [number, number][] {
  return [...code.matchAll(call)].map((match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let quote: string | undefined;
    let index = start;
    for (; index < code.length && depth > 0; index += 1) {
      const char = code.charAt(index);
      if (char === "\\") index += 1;
      else if (quote !== undefined) quote = char === quote ? undefined : quote;
      else if (char === '"' || char === "'" || char === "`") quote = char;
      else if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
    }
    return [start, index];
  });
}

function scanFile(file: string, shown: string, rules: readonly Rule[]): Finding[] {
  const original = readFileSync(file, "utf8");
  if (!IMPORTS_ZOD.test(original)) return [];
  const code = blankComments(original);
  const lines = code.split("\n");
  const starts = [0];
  for (const line of lines) starts.push((starts.at(-1) ?? 0) + line.length + 1);
  const spans = new Map(
    rules.flatMap((rule) =>
      rule.insideCall === undefined || /\bRefinementCtx\b/.test(code)
        ? []
        : [[rule, argumentSpans(code, rule.insideCall)] as const],
    ),
  );
  const originalLines = original.split("\n");
  const findings: Finding[] = [];
  lines.forEach((line, index) => {
    for (const rule of rules) {
      if (rule.lineAlso !== undefined && !rule.lineAlso.test(line)) continue;
      rule.pattern.lastIndex = 0;
      for (const match of line.matchAll(rule.pattern)) {
        const at = (starts[index] ?? 0) + match.index;
        if (spans.get(rule)?.some(([from, to]) => at >= from && at < to) === false) continue;
        findings.push({
          file: shown,
          line: index + 1,
          column: (match.index ?? 0) + 1,
          rule: rule.id,
          severity: rule.severity,
          message: rule.message,
          replacement: rule.replacement,
          text: (originalLines[index] ?? "").trim(),
        });
      }
    }
  });
  return findings;
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  let failOn: Severity | "none" = "deprecated";
  let rulesPath = resolve(import.meta.dir, "../../assets/zod/legacy-api.json");
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--json") json = true;
    else if (arg === "--fail-on") {
      const value = argv[++index];
      if (value !== "none" && !isSeverity(value))
        throw new InputError("--fail-on needs removed, deprecated, legacy or none");
      failOn = value;
    } else if (arg === "--rules") {
      const value = argv[++index];
      if (value === undefined) throw new InputError("--rules needs a file");
      rulesPath = resolve(value);
    } else if (arg.startsWith("-")) throw new InputError(`unknown option ${arg}`);
    else paths.push(arg);
  }
  if (paths.length === 0) paths.push(".");
  const rules = loadRules(rulesPath);
  const files: string[] = [];
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    collect(resolve(path), files);
  }
  // A scan of files that do not use Zod measures nothing.
  const zodFiles = files.filter((file) => IMPORTS_ZOD.test(readFileSync(file, "utf8")));
  if (zodFiles.length === 0) throw new InputError(`no file under ${paths.join(", ")} imports zod`);
  const findings = zodFiles.flatMap((file) =>
    scanFile(file, relative(process.cwd(), file) || file, rules),
  );
  const threshold = failOn === "none" ? Number.POSITIVE_INFINITY : SEVERITIES.indexOf(failOn);
  const failing = findings.filter((finding) => SEVERITIES.indexOf(finding.severity) >= threshold);

  if (json) {
    console.log(
      JSON.stringify(
        { files: zodFiles.length, failOn, findings, failing: failing.length },
        null,
        2,
      ),
    );
  } else {
    for (const finding of findings) {
      console.log(
        `${finding.file}:${finding.line}:${finding.column} ${finding.severity} ${finding.rule}: ${finding.message}`,
      );
      console.log(`    ${finding.text}`);
      console.log(`    use: ${finding.replacement}`);
    }
    const counts = SEVERITIES.map(
      (severity) =>
        `${findings.filter((finding) => finding.severity === severity).length} ${severity}`,
    );
    console.log(
      `${zodFiles.length} file(s) scanned: ${counts.toReversed().join(", ")}; failing on ${failOn}: ${failing.length}`,
    );
  }
  return failing.length > 0 ? 1 : 0;
}

try {
  process.exit(main(Bun.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
