#!/usr/bin/env bun
/**
 * Takes stock of the tests of a project: how many there are, how they
 * compare with the code, and which of them prove little.
 *
 *   bun test-inventory.ts [paths...] [--src <folder>] [--top 10] [--json] [--strict]
 *
 * It reads test files (`*.test.*`, `*.spec.*`, and files in `__tests__`)
 * and reports:
 *   - the number of test files, tests and assertions, and lines of test
 *     code against lines of source code when --src is given;
 *   - the files with the most tests;
 *   - tests that prove little, each with file and line:
 *       no-assertion   the body holds no assertion at all
 *       weak-only      every assertion only says "something came back"
 *                      (toBeDefined, toBeTruthy, not.toThrow and the like)
 *       snapshot-only  the only assertion is a snapshot
 *       duplicate      two tests of one file have the same title
 *       disabled       a test that is switched off or marked as pending
 *       mock-echo      the test asserts the value it told a mock to return
 *
 * A test is a call of `test` or `it`, alone or through the modifiers of
 * Vitest 5.1.2 and Bun 1.5 (only, skip, todo, concurrent, sequential,
 * serial, fails, failing). A table or a condition takes a second call that
 * holds the title and the body: `test.each(rows)(...)`, `test.for(rows)(...)`,
 * `test.runIf(cond)(...)`, `test.skipIf(cond)(...)` and the other `...If`
 * forms. Other members (extend, scoped, override, describe, suite, the
 * hooks) are not tests and are not counted.
 *
 * The flags are candidates, found by reading text. A flagged test may be
 * fine: an assertion can live in a helper the test calls. Read the line
 * before deleting or rewriting anything.
 *
 * paths      files or folders to search for tests. Default: the current
 *            folder. node_modules, dist, build, coverage, out and folders
 *            that start with a dot are left out.
 * --src      a folder of source code, for the ratio of test lines to
 *            source lines. Test files inside it are not counted as source.
 * --top      how many of the largest test files to list. Default 10.
 * --strict   exit 1 when at least one test is flagged.
 * --json     print one JSON object instead of text.
 *
 * Exit codes:
 *   0  the inventory was printed (with --strict: and nothing was flagged)
 *   1  --strict and at least one test was flagged
 *   2  input error (missing path, no test file under the paths, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun test-inventory.ts [paths...] [--src <folder>] [--top 10] [--json] [--strict]

Counts tests and lists the ones that prove little.

Examples:
  bun test-inventory.ts
  bun test-inventory.ts tests src --src src
  bun test-inventory.ts packages/api --strict --json

Exit codes: 0 printed, 1 flagged tests under --strict, 2 input error.`;

class InputError extends Error {}

const LEFT_OUT_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /(\.(test|spec)\.[cm]?[jt]sx?$)|((^|\/)__tests__\/)/;
const DECLARATION_FILE = /\.d\.[cm]?ts$/;

type Flag = "no-assertion" | "weak-only" | "snapshot-only" | "duplicate" | "disabled" | "mock-echo";

interface Flagged {
  readonly flag: Flag;
  readonly file: string;
  readonly line: number;
  readonly title: string;
}

interface FileReport {
  readonly file: string;
  readonly tests: number;
  readonly assertions: number;
  readonly lines: number;
}

function walk(path: string, into: string[]): void {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (CODE_FILE.test(path)) into.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (name.startsWith(".") || LEFT_OUT_FOLDERS.has(name)) continue;
    walk(join(path, name), into);
  }
}

/** Lines that hold code: not empty and not only a comment. */
function codeLines(text: string): number {
  return text.split("\n").filter((line) => {
    const trimmed = line.trim();
    return (
      trimmed !== "" &&
      !trimmed.startsWith("//") &&
      !trimmed.startsWith("*") &&
      !trimmed.startsWith("/*")
    );
  }).length;
}

/** The text with every character but a line break turned into a space. */
function spaces(text: string): string {
  return text.replace(/[^\n]/g, " ");
}

/** Blanks comments and the inside of strings and templates, keeping offsets and the quotes. */
function blank(source: string): string {
  let out = "";
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    const next = source[index + 1];
    if (char === "/" && (next === "/" || next === "*")) {
      const close = next === "/" ? source.indexOf("\n", index) : source.indexOf("*/", index + 2);
      const end = close < 0 ? source.length : next === "/" ? close : close + 2;
      out += spaces(source.slice(index, end));
      index = end;
    } else if (char === '"' || char === "'" || char === "`") {
      let end = index + 1;
      // A template may span lines; a quoted string ends at the line break.
      for (; end < source.length; end += source[end] === "\\" ? 2 : 1) {
        const at = source[end];
        if (at === char || (char !== "`" && at === "\n")) break;
      }
      out += char + spaces(source.slice(index + 1, end)) + (end < source.length ? char : "");
      index = end + 1;
    } else {
      out += char;
      index += 1;
    }
  }
  return out;
}

/** The offset just after the parenthesis that closes the one at `open`. */
function closing(code: string, open: number): number {
  let depth = 0;
  for (let index = open; index < code.length; index += 1) {
    const char = code[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return index + 1;
    }
  }
  return code.length;
}

const TEST_CALL = /(?<![\w.$])(test|it)((?:\.[A-Za-z]+)*)\s*\(/g;
/** Members of test and it that keep the call a test (Vitest 5.1.2, Bun 1.5). */
const TEST_MODIFIERS = new Set([
  "only",
  "skip",
  "todo",
  "concurrent",
  "sequential",
  "serial",
  "fails",
  "failing",
]);
/** Members whose call takes a table or a condition; the title and the body are in the second call. */
const TWO_CALL_MODIFIERS = new Set([
  "each",
  "for",
  "runIf",
  "skipIf",
  "if",
  "todoIf",
  "failingIf",
  "concurrentIf",
  "serialIf",
]);
const TABLE_MODIFIERS = new Set(["each", "for"]);
const ASSERTION =
  /\bexpect(?:Typeof|TypeOf)?\s*(?:<[^>]*>)?\s*\(|\bassert[A-Za-z]*\s*\(|\bfc\.assert\s*\(|\.should\b|\bt\.(?:is|deepEqual|true|false|throws)\s*\(/g;
const WEAK_MATCHER =
  /\.\s*(?:toBeDefined|toBeTruthy|toBeFalsy|toHaveBeenCalled)\s*\(\s*\)|\.\s*not\s*\.\s*(?:toBeNull|toBeUndefined|toThrow)\s*\(\s*\)|\.\s*toBeInstanceOf\s*\(\s*Object\s*\)/g;
const ANY_MATCHER = /\.\s*(?:not\s*\.\s*)?(?:resolves\s*\.\s*|rejects\s*\.\s*)?to[A-Z]\w*\s*\(/g;
const SNAPSHOT_MATCHER = /\.\s*to(?:Match|Throw)\w*Snapshot\s*\(/g;
const DISABLING_MODIFIER = /\.(skip|todo|skipIf|todoIf|failing)\b/;
const MOCK_RETURN =
  /\.mock(?:Resolved|Return)Value(?:Once)?\s*\(\s*([A-Za-z_$][\w$]*|-?\d[\d_.]*|true|false|null)\s*\)/g;

function inspect(file: string, shown: string): { report: FileReport; flagged: Flagged[] } {
  const source = readFileSync(file, "utf8");
  const code = blank(source);
  const flagged: Flagged[] = [];
  const titles = new Map<string, number>();
  let tests = 0;
  let assertions = 0;

  for (const match of code.matchAll(TEST_CALL)) {
    const members = (match[2] ?? "").split(".").filter((member) => member !== "");
    // `test.extend(...)`, `test.describe(...)`, `it.beforeEach(...)`: not a test.
    if (!members.every((member) => TEST_MODIFIERS.has(member) || TWO_CALL_MODIFIERS.has(member)))
      continue;
    const twoCalls = members.some((member) => TWO_CALL_MODIFIERS.has(member));
    const table = members.some((member) => TABLE_MODIFIERS.has(member));
    let open = match.index + match[0].length - 1;
    let end = closing(code, open);
    // `test.each(table)(title, body)`, `test.for(table)(...)`, `test.runIf(cond)(...)`: the test is the second call.
    const second = /^\s*\(/.exec(code.slice(end));
    if (twoCalls && second !== null) {
      open = end + second[0].length - 1;
      end = closing(code, open);
    }
    const body = code.slice(open, end);
    const bodySource = source.slice(open, end);
    const line = source.slice(0, match.index).split("\n").length;
    const quote = /^\(\s*(["'`])/.exec(body);
    const mark = quote?.[1];
    let title = "(computed title)";
    if (quote !== null && mark !== undefined) {
      const start = open + quote[0].length;
      title = source.slice(start, code.indexOf(mark, start));
    }
    const modifiers = match[2] ?? "";
    tests += 1;

    if (DISABLING_MODIFIER.test(modifiers)) {
      flagged.push({ flag: "disabled", file: shown, line, title });
      continue;
    }
    if (quote !== null && !table) {
      const seen = titles.get(title);
      if (seen !== undefined)
        flagged.push({
          flag: "duplicate",
          file: shown,
          line,
          title: `${title} (also line ${seen})`,
        });
      else titles.set(title, line);
    }

    const found = body.match(ASSERTION)?.length ?? 0;
    assertions += found;
    if (found === 0) {
      flagged.push({ flag: "no-assertion", file: shown, line, title });
      continue;
    }
    const matchers = body.match(ANY_MATCHER)?.length ?? 0;
    const weak = body.match(WEAK_MATCHER)?.length ?? 0;
    const snapshots = body.match(SNAPSHOT_MATCHER)?.length ?? 0;
    if (matchers > 0 && snapshots === matchers)
      flagged.push({ flag: "snapshot-only", file: shown, line, title });
    else if (matchers > 0 && weak === matchers)
      flagged.push({ flag: "weak-only", file: shown, line, title });

    // The value handed to a mock is the value the test then expects: the test checks the mock.
    if (matchers === 1) {
      for (const mock of bodySource.matchAll(MOCK_RETURN)) {
        const returned = mock[1];
        if (returned === undefined) continue;
        const value = returned.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        if (
          new RegExp(`\\.to(?:Be|Equal|StrictEqual)\\s*\\(\\s*${value}\\s*\\)`).test(bodySource)
        ) {
          flagged.push({ flag: "mock-echo", file: shown, line, title });
          break;
        }
      }
    }
  }
  return { report: { file: shown, tests, assertions, lines: codeLines(source) }, flagged };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  let src: string | undefined;
  let top = 10;
  let json = false;
  let strict = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else if (arg === "--src") {
      src = argv[index + 1];
      if (src === undefined) throw new InputError("--src needs a folder");
      index += 1;
    } else if (arg === "--top") {
      const value = argv[index + 1];
      if (value === undefined || !/^\d+$/.test(value))
        throw new InputError("--top needs a whole number");
      top = Number(value);
      index += 1;
    } else if (arg.startsWith("--")) throw new InputError(`unknown argument ${arg}`);
    else paths.push(arg);
  }
  if (paths.length === 0) paths.push(".");

  const found: string[] = [];
  for (const path of paths) {
    if (!existsSync(path)) throw new InputError(`${path} does not exist`);
    walk(resolve(path), found);
  }
  const testFiles = [...new Set(found)].filter((file) => TEST_FILE.test(file));
  if (testFiles.length === 0)
    throw new InputError(`no test file (*.test.*, *.spec.*, __tests__/) under ${paths.join(", ")}`);

  const reports: FileReport[] = [];
  const flagged: Flagged[] = [];
  for (const file of testFiles) {
    const result = inspect(file, relative(process.cwd(), file) || file);
    reports.push(result.report);
    flagged.push(...result.flagged);
  }

  let sourceLines: number | undefined;
  let sourceFiles: number | undefined;
  if (src !== undefined) {
    if (!existsSync(src)) throw new InputError(`${src} does not exist`);
    const all: string[] = [];
    walk(resolve(src), all);
    const sources = all.filter((file) => !TEST_FILE.test(file) && !DECLARATION_FILE.test(file));
    sourceFiles = sources.length;
    sourceLines = sources.reduce((sum, file) => sum + codeLines(readFileSync(file, "utf8")), 0);
  }

  const testLines = reports.reduce((sum, report) => sum + report.lines, 0);
  const totals = {
    testFiles: reports.length,
    tests: reports.reduce((sum, report) => sum + report.tests, 0),
    assertions: reports.reduce((sum, report) => sum + report.assertions, 0),
    testLines,
    sourceFiles,
    sourceLines,
    testToSourceLines:
      sourceLines === undefined || sourceLines === 0
        ? undefined
        : Math.round((testLines / sourceLines) * 100) / 100,
  };
  const largest = reports.toSorted((a, b) => b.tests - a.tests).slice(0, top);
  const byFlag: Record<string, number> = {};
  for (const item of flagged) byFlag[item.flag] = (byFlag[item.flag] ?? 0) + 1;

  if (json) {
    console.log(JSON.stringify({ totals, flags: byFlag, largest, flagged }, null, 2));
  } else {
    console.log(
      `${totals.testFiles} test file(s), ${totals.tests} test(s), ${totals.assertions} assertion(s), ${totals.testLines} line(s) of test code`,
    );
    if (sourceLines !== undefined) {
      console.log(
        `${sourceFiles} source file(s), ${sourceLines} line(s) of source code, ${totals.testToSourceLines ?? "n/a"} line(s) of test per line of source`,
      );
    }
    if (largest.length > 0) {
      console.log("\nLargest test files:");
      for (const report of largest) {
        console.log(
          `  ${String(report.tests).padStart(4)} test(s)  ${String(report.lines).padStart(5)} line(s)  ${report.file}`,
        );
      }
    }
    if (flagged.length > 0) {
      console.log("\nTests that may prove little:");
      for (const item of flagged)
        console.log(`  ${item.flag.padEnd(13)} ${item.file}:${item.line}  ${item.title}`);
      const summary = Object.entries(byFlag).map(([flag, count]) => `${flag} ${count}`);
      console.log(`\n${flagged.length} flagged: ${summary.join(", ")}`);
    } else console.log("\nNo test was flagged.");
  }
  return strict && flagged.length > 0 ? 1 : 0;
}

try {
  process.exit(main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
