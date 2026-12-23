#!/usr/bin/env bun
/**
 * Scans Vitest test files for the mistakes that make a test pass when it
 * should fail, fail on another machine, or leak into the next test. It
 * reads text; every finding is a candidate with a file and a line.
 *
 *   bun test-smells.ts [paths...] [--json] [--strict]
 *
 * Rules (severity in brackets):
 *   focused [error]           .only committed: CI fails, a local run hides the rest of the file
 *   done-callback [error]     a test takes `done`: Vitest passes it the context, the test ends at once and passes
 *   nested-hoisted [error]    vi.mock, vi.unmock or vi.hoisted not at the top level: an error since Vitest 5
 *   unawaited-async [error]   resolves, rejects, expect.poll, expect.element or toMatchFileSnapshot without await
 *   real-sleep [warn]         a test waits on a real timer: slow, and flaky on a loaded machine
 *   timers-not-restored [warn] vi.useFakeTimers in a file without vi.useRealTimers
 *   spy-on-namespace [warn]   vi.spyOn on `import * as` of a local module: calls inside that module stay real,
 *                             and browser mode refuses it
 *   string-mock-path [warn]   vi.mock("./x") with a string: a moved file leaves the mock pointing nowhere;
 *                             write vi.mock(import("./x"))
 *   env-assignment [warn]     process.env.X = ... in a test: use vi.stubEnv with unstubEnvs
 *   global-assignment [warn]  globalThis.x = ... in a test: use vi.stubGlobal with unstubGlobals
 *   retry-in-test [warn]      a retry option on a test: a flaky test that passes on the second try is reported green
 *   dom-snapshot [warn]       a snapshot of rendered markup: it asserts everything, so a diff is accepted unread
 *   large-snapshot-file [warn] a .snap file above 300 lines next to the test file
 *   unretried-dom-read [warn] in a *.browser.test.* file, expect(...) on a locator without expect.element
 *   query-by-structure [warn] querySelector or getByTestId in a component test: find elements by role and name
 *
 * What a test proves (no assertion, mock echo, duplicates) is checked by
 * scripts/methodology/test-inventory.ts; this script does not repeat it.
 *
 * paths     files or folders to scan (default: the current folder). Test files
 *           are *.test.* and *.spec.*; node_modules, dist, build, coverage and
 *           dot-folders are left out.
 * --json    print one JSON object
 * --strict  exit 1 on warnings too
 *
 * Exit codes:
 *   0  no error-level finding (with --strict: no finding at all)
 *   1  at least one error-level finding (with --strict: any finding)
 *   2  input error (missing path, no test file under the paths, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun test-smells.ts [paths...] [--json] [--strict]

Lists Vitest test code that passes when it should fail, depends on the machine,
or leaks into the next test.

Examples:
  bun test-smells.ts
  bun test-smells.ts src --strict
  bun test-smells.ts src/components --json

Exit codes: 0 no error-level finding, 1 errors found (or any finding with --strict), 2 input error.`;

type Severity = "error" | "warn";

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

class InputError extends Error {}

const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const BROWSER_TEST_FILE = /\.browser\.(test|spec)\.[cm]?[jt]sx?$/;
const LARGE_SNAPSHOT_LINES = 300;

interface LineRule {
  readonly rule: string;
  readonly severity: Severity;
  readonly pattern: RegExp;
  readonly onlyIn?: RegExp;
}

const LINE_RULES: readonly LineRule[] = [
  {
    rule: "focused",
    severity: "error",
    pattern: /\b(test|it|describe|suite|bench)\.only\b|^\s*(fit|fdescribe)\(\s*["'`]/,
  },
  {
    rule: "done-callback",
    severity: "error",
    pattern:
      /\b(test|it)(\.\w+)*\(\s*[^,]+,\s*(\{[^}]*\},\s*)?(async\s+)?\(?\s*done\s*(:\s*[\w.]+\s*)?\)?\s*=>/,
  },
  { rule: "nested-hoisted", severity: "error", pattern: /^\s+vi\.(mock|unmock|hoisted)\(/ },
  {
    rule: "unawaited-async",
    severity: "error",
    pattern:
      /^\s*(expect\([^;]*\)\s*\.(resolves|rejects)\b|expect\.(poll|element)\(|expect\([^;]*\)\.toMatchFileSnapshot\()/,
  },
  {
    rule: "real-sleep",
    severity: "warn",
    pattern:
      /new Promise\(\s*\(?\s*\w+\s*\)?\s*=>\s*setTimeout\(\s*\w+\s*,\s*\d{2,}|\bawait\s+(sleep|delay|wait)\(\s*\d{2,}/,
  },
  { rule: "string-mock-path", severity: "warn", pattern: /\bvi\.(mock|doMock)\(\s*["']\.{1,2}\// },
  {
    rule: "env-assignment",
    severity: "warn",
    pattern: /\bprocess\.env\.\w+\s*=[^=]|\bprocess\.env\[[^\]]+\]\s*=[^=]/,
  },
  {
    rule: "global-assignment",
    severity: "warn",
    pattern: /\b(globalThis|global|window)\.\w+\s*=[^=]/,
  },
  { rule: "retry-in-test", severity: "warn", pattern: /\bretry\s*:\s*\d|\.retry\(\s*\d/ },
  {
    rule: "dom-snapshot",
    severity: "warn",
    pattern:
      /expect\([^)]*(container|asFragment\(\)|innerHTML|outerHTML|baseElement)[^)]*\)\.toMatch(Inline)?Snapshot\(/,
  },
  {
    rule: "unretried-dom-read",
    severity: "warn",
    pattern: /(^|[^.\w])expect\(\s*(screen|page)\.getBy\w+\(/,
    onlyIn: BROWSER_TEST_FILE,
  },
  {
    rule: "query-by-structure",
    severity: "warn",
    pattern: /\.querySelector(All)?\(|\bgetByTestId\(/,
    onlyIn: BROWSER_TEST_FILE,
  },
];

function parseArgs(argv: readonly string[]) {
  const options = { paths: [] as string[], json: false, strict: false, help: false };
  for (const arg of argv) {
    if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else options.paths.push(arg);
  }
  if (options.paths.length === 0) options.paths.push(".");
  return options;
}

function collect(path: string, into: string[]): void {
  if (!existsSync(path)) throw new InputError(`no such file or folder: ${path}`);
  const stat = statSync(path);
  if (stat.isFile()) {
    if (TEST_FILE.test(path)) into.push(path);
    return;
  }
  for (const name of readdirSync(path)) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    collect(join(path, name), into);
  }
}

/** Blanks comments but keeps the line count, so findings point at the right line. */
function blankComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, " "))
    .replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function scanFile(path: string, root: string): Finding[] {
  const findings: Finding[] = [];
  const file = relative(root, path) || basename(path);
  const raw = readFileSync(path, "utf8");
  const code = blankComments(raw);
  const lines = code.split("\n");
  const rawLines = raw.split("\n");
  const add = (rule: string, severity: Severity, index: number) =>
    findings.push({
      rule,
      severity,
      file,
      line: index + 1,
      text: (rawLines[index] ?? "").trim().slice(0, 160),
    });

  lines.forEach((line, index) => {
    for (const rule of LINE_RULES) {
      if (rule.onlyIn !== undefined && !rule.onlyIn.test(path)) continue;
      if (rule.pattern.test(line)) add(rule.rule, rule.severity, index);
    }
  });

  if (/\bvi\.useFakeTimers\(/.test(code) && !/\bvi\.useRealTimers\(/.test(code)) {
    const index = lines.findIndex((line) => /\bvi\.useFakeTimers\(/.test(line));
    add("timers-not-restored", "warn", index);
  }

  const namespaces = [
    ...code.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s+["'](\.{1,2}\/[^"']+)["']/g),
  ].map((match) => match[1] ?? "");
  for (const name of namespaces) {
    const spy = new RegExp(`\\bvi\\.spyOn\\(\\s*${name}\\s*,`);
    lines.forEach((line, index) => {
      if (spy.test(line)) add("spy-on-namespace", "warn", index);
    });
  }

  const snapshot = join(dirname(path), "__snapshots__", `${basename(path)}.snap`);
  if (existsSync(snapshot)) {
    const count = readFileSync(snapshot, "utf8").split("\n").length;
    if (count > LARGE_SNAPSHOT_LINES) {
      findings.push({
        rule: "large-snapshot-file",
        severity: "warn",
        file: relative(root, snapshot),
        line: 1,
        text: `${count} lines of snapshot for one test file`,
      });
    }
  }
  return findings;
}

function main(): number {
  const options = parseArgs(Bun.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const root = process.cwd();
  const files: string[] = [];
  for (const path of options.paths) collect(resolve(path), files);
  if (files.length === 0)
    throw new InputError(`no test file (*.test.*, *.spec.*) under ${options.paths.join(", ")}`);
  const findings = files.toSorted().flatMap((file) => scanFile(file, root));
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;

  if (options.json) {
    console.log(JSON.stringify({ files: files.length, errors, warnings, findings }, null, 2));
  } else {
    for (const finding of findings) {
      console.log(
        `${finding.severity.padEnd(5)} ${finding.rule}  ${finding.file}:${finding.line}  ${finding.text}`,
      );
    }
    console.log(`${files.length} test file(s): ${errors} error(s), ${warnings} warning(s)`);
  }
  if (errors > 0) return 1;
  return options.strict && warnings > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exitCode = 2;
  } else {
    throw error;
  }
}
