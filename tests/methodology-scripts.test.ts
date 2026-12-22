/**
 * Laws and controls for the scripts of the topic `methodology`.
 *
 * Statements:
 *   M1  A table test (`test.each(rows)(title, body)`, `test.for(rows)(title,
 *       body)`, the same on `it` and after other modifiers) is one test whose
 *       title and body are those of the second call: an assertion in its
 *       body is counted and the test is not flagged.
 *   M2  A call of a member of `test` or `it` that is not a test (extend,
 *       scoped, override, describe, suite, the hooks) is not counted as a
 *       test.
 *   M3  A conditional test (`runIf(cond)(title, body)`) is read like a table
 *       test, and a skipped one (`skipIf`) is flagged as disabled.
 *
 *   M4  mutation-sample: exit 0 means that every edit made the tests fail with
 *       an ordinary status and that they pass again on the restored file. A
 *       timeout, a signal, a command that cannot start and tests that stay
 *       red are inconclusive (3), a survivor is 1, and the file is restored
 *       every time.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/methodology-scripts.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SAMPLE = join(SKILL, "scripts/methodology/mutation-sample.ts");
const INVENTORY = join(SKILL, "scripts/methodology/test-inventory.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".methodology-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Inventory {
  readonly totals: { readonly tests: number; readonly assertions: number };
  readonly flagged: readonly {
    readonly flag: string;
    readonly file: string;
    readonly title: string;
    readonly line: number;
  }[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFlagged(value: unknown): value is Inventory["flagged"][number] {
  return (
    isRecord(value) &&
    typeof value["flag"] === "string" &&
    typeof value["file"] === "string" &&
    typeof value["title"] === "string" &&
    typeof value["line"] === "number"
  );
}

/** Checks the fields the tests read and keeps the whole object, so toEqual still sees every field. */
function isInventory(value: unknown): value is Inventory {
  if (!isRecord(value)) return false;
  const { totals, flagged } = value;
  return (
    isRecord(totals) &&
    typeof totals["tests"] === "number" &&
    typeof totals["assertions"] === "number" &&
    Array.isArray(flagged) &&
    flagged.every((item: unknown) => isFlagged(item))
  );
}

let counter = 0;
function inventory(source: string): Inventory {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "probe.test.ts"), source);
  const run = spawnSync(process.execPath, [INVENTORY, ".", "--json"], {
    cwd: dir,
    encoding: "utf8",
  });
  rmSync(dir, { recursive: true, force: true });
  if (run.status !== 0) throw new Error(`test-inventory exited ${run.status}: ${run.stderr}`);
  const parsed: unknown = JSON.parse(run.stdout);
  if (!isInventory(parsed)) throw new Error(`test-inventory printed no inventory: ${run.stdout}`);
  return parsed;
}

const HEADER = 'import { expect, it, test } from "vitest";\n';

test("M1: a table test is one test with the title and body of its second call", async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom("test", "it"),
      fc.constantFrom("", ".concurrent", ".only"),
      fc.constantFrom("each", "for"),
      fc.boolean(),
      (name, before, table, oneLine) => {
        const body = oneLine
          ? "{ expect(n * 2).toBe(n + n); }"
          : "{\n  const twice = n * 2;\n  expect(twice).toBe(n + n);\n}";
        const parameter = table === "each" ? "n" : "[n]";
        const source = `${HEADER}${name}${before}.${table}([[1], [2]])("doubles %i", (${parameter}: number) => ${body});\n`;
        const result = inventory(source);
        expect(result.totals).toMatchObject({ tests: 1, assertions: 1 });
        expect(result.flagged).toEqual([]);
      },
    ),
    { numRuns: 40 },
  );
});

test("M1 control: a table test without an assertion is flagged with its title", () => {
  const result = inventory(`${HEADER}test.for([[1], [2]])("doubles %i", ([n]) => { void n; });\n`);
  expect(result.flagged).toEqual([
    { flag: "no-assertion", file: "probe.test.ts", line: 2, title: "doubles %i" },
  ]);
});

test("M2: a member of test or it that is not a test is not counted", async () => {
  await fc.assert(
    fc.property(
      fc.constantFrom("test", "it"),
      fc.constantFrom(
        "extend",
        "scoped",
        "override",
        "describe",
        "suite",
        "beforeEach",
        "afterEach",
        "beforeAll",
        "afterAll",
        "aroundEach",
        "aroundAll",
      ),
      (name, member) => {
        const source = `${HEADER}export const x = ${name}.${member}({ value: 1 });\ntest("real", () => { expect(1).toBe(1); });\n`;
        const result = inventory(source);
        expect(result.totals.tests).toBe(1);
        expect(result.flagged).toEqual([]);
      },
    ),
    { numRuns: 30 },
  );
});

test("M3: a conditional test is read from its second call; a skipped one is disabled", () => {
  const run = inventory(
    `${HEADER}test.runIf(process.env.CI !== undefined)("on CI", () => { expect(1).toBe(1); });\n`,
  );
  expect(run.totals).toMatchObject({ tests: 1, assertions: 1 });
  expect(run.flagged).toEqual([]);
  const skipped = inventory(
    `${HEADER}test.skipIf(process.env.CI === undefined)("off CI", () => { expect(1).toBe(1); });\n`,
  );
  expect(skipped.flagged.map((item) => [item.flag, item.title])).toEqual([["disabled", "off CI"]]);
});

// `on` is what the test command does when it finds an edited file.
test.each([
  { name: "a test fails", on: "exit 1", code: 0, says: "CAUGHT" },
  { name: "nothing fails", on: "exit 0", code: 1, says: "SURVIVED" },
  { name: "the run hangs", on: "exec sleep 5", code: 3, says: "no result after 1 s" },
  { name: "the run is killed", on: "kill -9 $$", code: 3, says: "ended by SIGKILL" },
  { name: "a process of the run is killed", on: "exit 137", code: 3, says: "ended by signal 9" },
  { name: "the runner is missing", on: "no-such-runner", code: 3, says: "could not run" },
  { name: "the tests stay red", on: "touch down; exit 1", code: 3, says: "restored file" },
])("M4: when $name the sample exits $code", ({ on, code, says }) => {
  const dir = mkdtempSync(join(scratch, "sample-"));
  const source = "export const isAdult = (age: number) => age >= limit;\n";
  writeFileSync(join(dir, "age.ts"), source);
  const command = `[ ! -e down ] || exit 1; grep -q "age >= limit" age.ts && exit 0; ${on}`;
  const run = spawnSync(
    process.execPath,
    [SAMPLE, "--file", "age.ts", "--test", command, "--timeout", "1"],
    { cwd: dir, encoding: "utf8" },
  );
  expect({ code: run.status, says: run.stdout.includes(says) }).toEqual({ code, says: true });
  expect(readFileSync(join(dir, "age.ts"), "utf8")).toBe(source);
});
