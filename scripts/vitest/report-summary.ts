#!/usr/bin/env bun
/**
 * Summarises a Vitest JSON report: the tests that failed, the tests that
 * passed only after a retry, the files that failed outside any test, the
 * slowest tests, and what was skipped or left as todo. Use it after a CI
 * run or a long local run instead of reading the whole terminal output.
 *
 *   bun report-summary.ts [report.json] [--slow <ms>] [--top <n>] [--json] [--strict]
 *
 * Write the report with `vitest run --reporter=json` (Vitest 5 writes it to
 * .vitest/json/output.json) or merge shards with
 * `vitest --merge-reports --reporter=json`.
 *
 * A test that passed after a retry is listed as flaky: the report marks it
 * passed but keeps the failure messages of the earlier attempts. Flaky
 * tests count as a failure of the run here, because a retry that hides
 * them is the problem the summary exists to show.
 *
 * The JSON report does not record unhandled errors: a run with a leaked
 * rejection exits 1 while the report says success. The exit code of the
 * Vitest run is the verdict; this summary is a reading aid.
 *
 * report.json  the report (default: .vitest/json/output.json)
 * --slow <ms>  a test at or above this duration is listed as slow (default 1000)
 * --top <n>    how many slow tests and skipped titles to list (default 10)
 * --json       print one JSON object
 * --strict     also exit 1 when a test is slow, skipped or todo
 *
 * Exit codes:
 *   0  nothing failed and nothing flaky (with --strict: also nothing slow, skipped or todo)
 *   1  a test or a file failed, or a test passed only after a retry (with --strict: or the above)
 *   2  input error (no report, not a Vitest JSON report, a report of no
 *      test file, bad argument)
 *
 * Needs: Bun only. It reads the report and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

const USAGE = `Usage: bun report-summary.ts [report.json] [--slow <ms>] [--top <n>] [--json] [--strict]

Summarises a Vitest JSON report: failed, flaky, broken files, slow, skipped.

Examples:
  bun report-summary.ts
  bun report-summary.ts .vitest/json/output.json --slow 500
  bun report-summary.ts merged.json --json

Exit codes: 0 clean, 1 failed or flaky (with --strict: also slow, skipped, todo), 2 input error.`;

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface AssertionResult {
  readonly fullName: string;
  readonly status: string;
  readonly duration?: number | null;
  readonly failureMessages: readonly string[];
}

interface FileResult {
  readonly name: string;
  readonly status: string;
  readonly message: string;
  readonly assertionResults: readonly AssertionResult[];
}

interface Report {
  readonly success: boolean;
  readonly numTotalTests: number;
  readonly testResults: readonly FileResult[];
}

interface Entry {
  readonly file: string;
  readonly test: string;
  readonly detail: string;
}

function parseArgs(argv: readonly string[]) {
  const options = {
    report: ".vitest/json/output.json",
    slow: 1000,
    top: 10,
    json: false,
    strict: false,
    help: false,
  };
  let positional = 0;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    const number = (): number => {
      const next = argv[i + 1]?.trim() ?? "";
      const value = Number(next);
      if (next === "" || !Number.isFinite(value) || value < 0)
        throw new InputError(`${arg} needs a number`);
      i += 1;
      return value;
    };
    if (arg === "--slow") options.slow = number();
    else if (arg === "--top") {
      options.top = number();
      if (!Number.isInteger(options.top)) throw new InputError("--top needs a whole number");
    } else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else if (positional === 0) {
      options.report = arg;
      positional += 1;
    } else throw new InputError(`only one report can be read: ${arg}`);
  }
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAssertionResult(value: unknown): value is AssertionResult {
  if (!isRecord(value)) return false;
  const { fullName, status, duration, failureMessages } = value;
  return (
    typeof fullName === "string" &&
    typeof status === "string" &&
    (duration === undefined || duration === null || typeof duration === "number") &&
    Array.isArray(failureMessages) &&
    failureMessages.every((message) => typeof message === "string")
  );
}

function isFileResult(value: unknown): value is FileResult {
  if (!isRecord(value)) return false;
  const { name, status, message, assertionResults } = value;
  return (
    typeof name === "string" &&
    typeof status === "string" &&
    typeof message === "string" &&
    Array.isArray(assertionResults) &&
    assertionResults.every(isAssertionResult)
  );
}

function isReport(value: Record<string, unknown>): value is Record<string, unknown> & Report {
  const { success, numTotalTests, testResults } = value;
  return (
    typeof success === "boolean" &&
    typeof numTotalTests === "number" &&
    Array.isArray(testResults) &&
    testResults.every(isFileResult)
  );
}

function loadReport(path: string): Report {
  if (!existsSync(path)) {
    throw new InputError(`no report at ${path}; write one with \`vitest run --reporter=json\``);
  }
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot parse ${path}: ${messageOf(error)}`);
  }
  if (
    !isRecord(data) ||
    !Array.isArray(data["testResults"]) ||
    typeof data["success"] !== "boolean"
  ) {
    throw new InputError(`${path} is not a Vitest JSON report (no testResults or success)`);
  }
  const testResults: readonly unknown[] = data["testResults"];
  if (testResults.length === 0)
    throw new InputError(`${path} holds no test file: the run tested nothing`);
  if (!isReport(data))
    throw new InputError(
      `${path} is not a Vitest JSON report (a file or a test result has another shape, or numTotalTests is missing)`,
    );
  return data;
}

const firstLine = (text: string): string =>
  (text.split("\n").find((line) => line.trim() !== "") ?? "").trim().slice(0, 200);

function summarise(report: Report, options: { slow: number; top: number }) {
  const cwd = process.cwd();
  const failed: Entry[] = [];
  const flaky: Entry[] = [];
  const brokenFiles: Entry[] = [];
  const slow: (Entry & { readonly ms: number })[] = [];
  const skipped: Entry[] = [];
  const todo: Entry[] = [];

  for (const fileResult of report.testResults) {
    const file = relative(cwd, fileResult.name) || fileResult.name;
    const hasFailedTest = fileResult.assertionResults.some((test) => test.status === "failed");
    // A failed test leaves `message` empty; a hook or an import that failed fills it.
    if (fileResult.status === "failed" && (!hasFailedTest || fileResult.message.trim() !== "")) {
      brokenFiles.push({
        file,
        test: "",
        detail: firstLine(fileResult.message) || "the file failed outside its tests",
      });
    }
    for (const test of fileResult.assertionResults) {
      const entry = { file, test: test.fullName };
      if (test.status === "failed")
        failed.push({ ...entry, detail: firstLine(test.failureMessages[0] ?? "") });
      else if (test.status === "passed" && test.failureMessages.length > 0) {
        flaky.push({
          ...entry,
          detail: `passed after ${test.failureMessages.length} failed attempt(s): ${firstLine(test.failureMessages[0] ?? "")}`,
        });
      } else if (test.status === "skipped" || test.status === "pending")
        skipped.push({ ...entry, detail: "" });
      else if (test.status === "todo") todo.push({ ...entry, detail: "" });
      const ms = test.duration ?? 0;
      if (ms >= options.slow) slow.push({ ...entry, detail: `${Math.round(ms)} ms`, ms });
    }
  }
  slow.sort((a, b) => b.ms - a.ms);
  return {
    total: report.numTotalTests,
    success: report.success,
    failed,
    flaky,
    brokenFiles,
    slow,
    skipped,
    todo,
  };
}

function printList(title: string, entries: readonly Entry[], limit?: number): void {
  if (entries.length === 0) return;
  console.log(`${title} (${entries.length})`);
  for (const entry of entries.slice(0, limit ?? entries.length)) {
    const name = entry.test === "" ? entry.file : `${entry.file} > ${entry.test}`;
    console.log(`  ${name}${entry.detail === "" ? "" : `\n      ${entry.detail}`}`);
  }
  if (limit !== undefined && entries.length > limit)
    console.log(`  ... and ${entries.length - limit} more`);
}

function main(): number {
  const options = parseArgs(Bun.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const summary = summarise(loadReport(resolve(options.report)), options);
  const bad = summary.failed.length + summary.flaky.length + summary.brokenFiles.length;
  const noted = summary.slow.length + summary.skipped.length + summary.todo.length;

  if (options.json) {
    console.log(
      JSON.stringify(
        { ...summary, slow: summary.slow.slice(0, options.top), slowThresholdMs: options.slow },
        null,
        2,
      ),
    );
  } else {
    printList("FAILED", summary.failed);
    printList("FAILED OUTSIDE A TEST", summary.brokenFiles);
    printList("FLAKY (passed only after a retry)", summary.flaky);
    printList(`SLOW (>= ${options.slow} ms)`, summary.slow, options.top);
    printList("SKIPPED", summary.skipped, options.top);
    printList("TODO", summary.todo, options.top);
    console.log(
      `${summary.total} test(s): ${summary.failed.length} failed, ${summary.brokenFiles.length} broken file(s), ` +
        `${summary.flaky.length} flaky, ${summary.slow.length} slow, ${summary.skipped.length} skipped, ${summary.todo.length} todo`,
    );
    if (summary.success && bad === 0) {
      console.log(
        "note: the report does not record unhandled errors; the exit code of the Vitest run is the verdict",
      );
    }
  }
  if (bad > 0) return 1;
  return options.strict && noted > 0 ? 1 : 0;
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
