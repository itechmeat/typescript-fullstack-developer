#!/usr/bin/env bun
/**
 * Finds React code that the lint does not report but that is removed,
 * legacy or against the defaults of this skill: API removed in React 19,
 * keys made during render, server data fetched in effects, promises made
 * in render for `use`, state copies of props, inline query keys,
 * manual memoization with the compiler on, and directives that do nothing
 * in a client app. It also checks the project's package.json: React 19 or
 * newer, `@types/react` of the same major, React and React DOM on the
 * same range, the compiler pinned and wired into the Vite config.
 *
 *   bun react-scan.ts [paths...] [--root <dir>] [--fail-on error|warning|none]
 *                     [--rules <file>] [--no-project] [--json]
 *
 * paths        files or folders. Default: src/ under the root. Folders
 *              named node_modules, dist, build, coverage, out and folders
 *              that start with a dot are skipped, and so are declaration
 *              files. Files: .ts .tsx .js .jsx .mts .mjs.
 * --root       the project folder with package.json. Default: the
 *              current folder. Decides the rules marked `when`.
 * --fail-on    the lowest severity that makes the exit code 1. Default:
 *              error (warnings are listed and do not fail).
 * --rules      the rule list. Default: assets/react/scan-rules.json of
 *              this skill.
 * --no-project skip the package.json checks.
 * --json       print one JSON object instead of lines.
 *
 * The scan matches regular expressions after blanking comments; it does
 * not run the compiler or the type checker. It can report a name that
 * only looks like a React call and miss a call split in unusual ways.
 * Read each reported line before changing it. Rules of React that the
 * compiler checks are reported by scripts/react/compiler-report.ts and by
 * Oxlint, not here.
 *
 * Exit codes:
 *   0  no finding at or above the --fail-on severity
 *   1  at least one finding at or above it (each is listed)
 *   2  input error (missing path, unreadable rule file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun react-scan.ts [paths...] [--root <dir>] [--fail-on error|warning|none] [--rules <file>] [--no-project] [--json]

Lists removed and legacy React API, unstable keys, fetching in effects and
other mistakes the lint does not report, plus version checks of package.json.

Examples:
  bun react-scan.ts                         scan src/ of the current project
  bun react-scan.ts src/features --json     one folder, JSON output
  bun react-scan.ts --fail-on warning       fail on warnings too

Exit codes: 0 nothing at or above --fail-on, 1 findings, 2 input error.`;

type Severity = "warning" | "error";
const RANK: Record<Severity | "none", number> = { warning: 1, error: 2, none: 3 };

interface Rule {
  readonly id: string;
  readonly severity: Severity;
  readonly scope: "all" | "tsx";
  readonly when: "compiler" | "no-rsc" | undefined;
  readonly pattern: RegExp;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly severity: Severity;
  readonly rule: string;
  readonly message: string;
  readonly fix: string;
  readonly reference: string;
  readonly text: string;
}

function fail(message: string): never {
  console.error(`react-scan: ${message}`);
  process.exit(2);
}

function parseArgs(argv: readonly string[]) {
  let root = process.cwd();
  let failOn: Severity | "none" = "error";
  let rulesPath = resolve(import.meta.dir, "../../assets/react/scan-rules.json");
  let json = false;
  let project = true;
  const paths: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = (): string => {
      const next = argv[index + 1];
      if (next === undefined) fail(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--json") json = true;
    else if (arg === "--no-project") project = false;
    else if (arg === "--root") root = resolve(value());
    else if (arg === "--rules") rulesPath = resolve(value());
    else if (arg === "--fail-on") {
      const level = value();
      if (level !== "error" && level !== "warning" && level !== "none")
        fail(`--fail-on takes error, warning or none, not ${level}`);
      failOn = level;
    } else if (arg.startsWith("-")) fail(`unknown option ${arg}`);
    else paths.push(arg);
  }
  return { root, failOn, rulesPath, json, project, paths };
}

interface RuleFile {
  readonly compilerPackages: readonly string[];
  readonly rscPackages: readonly string[];
  readonly rules: readonly Rule[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function loadRules(path: string): RuleFile {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot read rules ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = isRecord(raw) ? raw : {};
  const list: unknown = data["rules"];
  if (!Array.isArray(list)) fail(`rules file ${path} has no "rules" array`);
  const entries: readonly unknown[] = list;
  const rules = entries.map((entry, position): Rule => {
    if (!isRecord(entry)) fail(`rule ${position} needs id, pattern and message`);
    const { id, severity, scope, when, pattern, message, fix, reference } = entry;
    if (typeof id !== "string" || typeof pattern !== "string" || typeof message !== "string")
      fail(`rule ${position} needs id, pattern and message`);
    if (severity !== "error" && severity !== "warning")
      fail(`rule ${id}: severity must be error or warning`);
    if (when !== undefined && when !== "compiler" && when !== "no-rsc")
      fail(`rule ${id}: unknown when ${typeof when === "string" ? when : JSON.stringify(when)}`);
    let compiled: RegExp;
    try {
      compiled = new RegExp(pattern, "gm");
    } catch (error) {
      fail(`rule ${id}: bad pattern (${error instanceof Error ? error.message : String(error)})`);
    }
    return {
      id,
      severity,
      scope: scope === "tsx" ? "tsx" : "all",
      when,
      pattern: compiled,
      message,
      fix: typeof fix === "string" ? fix : "",
      reference: typeof reference === "string" ? reference : "",
    };
  });
  return {
    compilerPackages: strings(data["compilerPackages"]),
    rscPackages: strings(data["rscPackages"]),
    rules,
  };
}

const SOURCE = /\.(?:tsx|ts|jsx|js|mts|mjs)$/;
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);

function collect(path: string, out: string[]): void {
  if (!existsSync(path)) fail(`no such file or folder: ${path}`);
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path).toSorted()) {
      if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
      collect(join(path, name), out);
    }
  } else if (SOURCE.test(path) && !path.endsWith(".d.ts")) {
    out.push(path);
  }
}

/** Replaces comments with spaces, keeping strings, line breaks and offsets. */
function blankComments(code: string): string {
  const out = code.split("");
  let index = 0;
  let quote: string | null = null;
  while (index < code.length) {
    const char = code[index];
    const next = code[index + 1];
    if (quote !== null) {
      if (char === "\\") index += 2;
      else {
        if (char === quote || (char === "\n" && quote !== "`")) quote = null;
        index += 1;
      }
      continue;
    }
    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      index += 1;
    } else if (char === "/" && next === "/") {
      while (index < code.length && code[index] !== "\n") out[index++] = " ";
    } else if (char === "/" && next === "*") {
      const end = code.indexOf("*/", index + 2);
      const stop = end === -1 ? code.length : end + 2;
      for (; index < stop; index += 1) if (out[index] !== "\n") out[index] = " ";
    } else index += 1;
  }
  return out.join("");
}

function lineOf(starts: readonly number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    const start = starts[middle];
    if (start !== undefined && start <= offset) low = middle;
    else high = middle - 1;
  }
  return low + 1;
}

interface Manifest {
  readonly dependencies: Record<string, string> | undefined;
  readonly devDependencies: Record<string, string> | undefined;
  readonly peerDependencies: Record<string, string> | undefined;
}

/** The entries of a dependency field whose version is a string. */
function dependencyField(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(
    Object.entries(value).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

function readManifest(root: string): Manifest | undefined {
  const path = join(root, "package.json");
  if (!existsSync(path)) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    fail(`cannot parse ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  const data = isRecord(parsed) ? parsed : {};
  return {
    dependencies: dependencyField(data["dependencies"]),
    devDependencies: dependencyField(data["devDependencies"]),
    peerDependencies: dependencyField(data["peerDependencies"]),
  };
}

function major(range: string | undefined): number | undefined {
  const match = range === undefined ? null : /(\d+)/.exec(range);
  return match === null ? undefined : Number(match[1]);
}

function projectFindings(
  root: string,
  all: Record<string, string>,
  usesCompiler: boolean,
): Finding[] {
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string, fix: string, reference: string) =>
    findings.push({
      file: "package.json",
      line: 0,
      severity,
      rule,
      message,
      fix,
      reference,
      text: "",
    });

  const react = all["react"];
  if (react === undefined) {
    add(
      "warning",
      "no-react",
      "react is not a dependency of this package",
      "Run the scan in the package that renders the UI (--root)",
      "references/react/overview.md",
    );
    return findings;
  }
  const reactMajor = major(react);
  if (reactMajor !== undefined && reactMajor < 19) {
    add(
      "error",
      "react-major",
      `react ${react} is older than 19; the rules of this topic are written for 19.3`,
      "Upgrade react and react-dom together",
      "references/react/overview.md",
    );
  }
  const dom = all["react-dom"];
  if (dom !== undefined && dom.replace(/^[\^~]/, "") !== react.replace(/^[\^~]/, "")) {
    add(
      "warning",
      "react-dom-range",
      `react ${react} and react-dom ${dom} differ; they are released together`,
      "Give both the same version",
      "references/react/overview.md",
    );
  }
  const types = all["@types/react"];
  if (types !== undefined && major(types) !== reactMajor) {
    add(
      "error",
      "types-major",
      `@types/react ${types} does not match react ${react}`,
      "Install @types/react of the same major",
      "references/react/components.md",
    );
  }
  if (usesCompiler) {
    const compiler = all["babel-plugin-react-compiler"] ?? "";
    if (!/^\d+\.\d+\.\d+$/.test(compiler)) {
      add(
        "warning",
        "compiler-pin",
        `babel-plugin-react-compiler ${compiler} is a range; a new version can change the output`,
        "bun add -d -E babel-plugin-react-compiler",
        "references/react/compiler.md",
      );
    }
    // The Vite config may import the plugins from a helper next to it
    // (templates/react/react-plugins.ts), so every script file at the root counts.
    const configs = readdirSync(root).filter((name) => /\.[cm]?[jt]s$/.test(name));
    const hasViteConfig = configs.some((name) => name.startsWith("vite.config."));
    const wired = configs.some((name) =>
      /reactCompilerPreset|babel-plugin-react-compiler/.test(
        readFileSync(join(root, name), "utf8"),
      ),
    );
    if (hasViteConfig && !wired) {
      add(
        "warning",
        "compiler-wiring",
        "babel-plugin-react-compiler is installed but no config file at the project root names it or reactCompilerPreset",
        "Copy templates/react/react-plugins.ts",
        "references/react/compiler.md",
      );
    }
  }
  return findings;
}

const { root, failOn, rulesPath, json, project, paths } = parseArgs(process.argv.slice(2));
const ruleFile = loadRules(rulesPath);
const manifest = readManifest(root);
const all = {
  ...manifest?.peerDependencies,
  ...manifest?.devDependencies,
  ...manifest?.dependencies,
};
const usesCompiler = ruleFile.compilerPackages.some((name) => name in all);
const usesRsc = ruleFile.rscPackages.some((name) => name in all);

const files: string[] = [];
const targets = paths.length > 0 ? paths.map((path) => resolve(root, path)) : [join(root, "src")];
for (const target of targets) collect(target, files);
if (files.length === 0) fail("no source files found");

const findings: Finding[] =
  project && manifest !== undefined ? projectFindings(root, all, usesCompiler) : [];

for (const file of files) {
  const original = readFileSync(file, "utf8");
  const code = blankComments(original);
  const lines = original.split("\n");
  const starts = [0];
  for (let index = 0; index < original.length; index += 1)
    if (original[index] === "\n") starts.push(index + 1);
  const isComponentFile = /\.[jt]sx$/.test(file);
  const shown = relative(root, file) || file;
  for (const rule of ruleFile.rules) {
    if (rule.scope === "tsx" && !isComponentFile) continue;
    if (rule.when === "compiler" && !usesCompiler) continue;
    if (rule.when === "no-rsc" && usesRsc) continue;
    rule.pattern.lastIndex = 0;
    const seenLines = new Set<number>();
    for (const match of code.matchAll(rule.pattern)) {
      const line = lineOf(starts, match.index + (match[0].length - match[0].trimStart().length));
      if (seenLines.has(line)) continue;
      seenLines.add(line);
      findings.push({
        file: shown,
        line,
        severity: rule.severity,
        rule: rule.id,
        message: rule.message,
        fix: rule.fix,
        reference: rule.reference,
        text: (lines[line - 1] ?? "").trim().slice(0, 160),
      });
    }
  }
}

findings.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

const counts = {
  error: findings.filter((finding) => finding.severity === "error").length,
  warning: findings.filter((finding) => finding.severity === "warning").length,
};
const failing = findings.some((finding) => RANK[finding.severity] >= RANK[failOn]);

if (json) {
  console.log(
    JSON.stringify(
      {
        root,
        files: files.length,
        compiler: usesCompiler,
        serverComponents: usesRsc,
        counts,
        findings,
      },
      null,
      2,
    ),
  );
} else {
  for (const finding of findings) {
    const where = finding.line === 0 ? finding.file : `${finding.file}:${finding.line}`;
    console.log(`${where} ${finding.severity} ${finding.rule}: ${finding.message}`);
    if (finding.text !== "") console.log(`    ${finding.text}`);
    console.log(`    fix: ${finding.fix} (${finding.reference})`);
  }
  console.error(
    `react-scan: ${files.length} files, ${counts.error} errors, ${counts.warning} warnings`,
  );
}
process.exit(failing ? 1 : 0);
