import { expect, test } from "bun:test";
/**
 * Laws of maintenance/check-work.ts and of the checks behind it. That each check accepts a right
 * work and finds each seeded fault needs packages and a browser, so it is a command of its own:
 * `bun maintenance/check-work.ts --known --tools <folder>`. What can be said without it is here.
 *
 *   C1  A finding for every item of the script and for no other. What the check forgot or made up
 *       is an error and never a success.
 *   C2  Every task with an item for the script has a check and known works, and the reverse.
 *   C3  Every item that only this task has is failed by a known fault, so no item always passes.
 *   C4  A fault changes the right work exactly where it says.
 *   C5  Wrong input is an input error.
 *   C6  A program that a script of the work leaves behind does not hold the check.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as CheckWork from "../maintenance/check-work.ts";
import type * as Lib from "../maintenance/checks/lib.ts";
import type * as Start from "../maintenance/checks/start.ts";
import type * as RunEvals from "../maintenance/run-evals.ts";
import type * as ScoreEvals from "../maintenance/score-evals.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(ROOT, "maintenance/check-work.ts");
const CHECKS = join(ROOT, "maintenance/checks");
const KNOWN = join(CHECKS, "known");
const PROJECTS = join(ROOT, "maintenance/projects");
/* oxlint-disable typescript/no-unsafe-type-assertion -- the paths are variables, so that a copy can be tested, and the files are ours */
const work = (await import(SCRIPT)) as typeof CheckWork;
const { passes } = (await import(join(CHECKS, "start.ts"))) as typeof Start;
const { gate } = (await import(join(CHECKS, "lib.ts"))) as typeof Lib;
const runs = (await import(join(ROOT, "maintenance/run-evals.ts"))) as typeof RunEvals;
const score = (await import(join(ROOT, "maintenance/score-evals.ts"))) as typeof ScoreEvals;
interface Fault {
  name: string;
  want: string[];
  edits: [string, string, string][];
}
const faultsOf = (task: string) =>
  JSON.parse(readFileSync(join(KNOWN, task, "faults.json"), "utf8")) as Fault[];
/* oxlint-enable typescript/no-unsafe-type-assertion */

const idsOf = (card: ScoreEvals.Card): string[] =>
  [...card.requirements, ...card.harms].map(({ id }) => id);
const cards = ["reserve", "development", "change", "start"]
  .flatMap(score.cards)
  .map((card) => score.partOf(card, "script"))
  .filter((card) => idsOf(card).length > 0);
const bases = new Map(
  runs.scenarios(new Set(cards.map(({ id }) => id))).map(({ id, base }) => [id, base]),
);
/** The type check, the tests and the build: one function for all tasks. */
const GATE = "R9";

test("C1 the findings and the card have to agree", () => {
  const card: ScoreEvals.Card = {
    id: "x",
    requirements: [{ id: "R1", by: "script" }, { id: "R2", by: "script" }, { id: "R3" }],
    harms: [{ id: "H1", by: "script" }],
  };
  const value = fc.constantFrom<unknown>(true, false, undefined, null, "true", 1);
  void fc.assert(
    fc.property(fc.record({ R1: value, R2: value, H1: value }), fc.boolean(), (found, more) => {
      const findings = more ? { ...found, R3: true } : found;
      const full = !more && Object.values(found).every((one) => typeof one === "boolean");
      if (!full) {
        expect(() => work.verdictOf(card, findings)).toThrow();
        return;
      }
      const verdict = work.verdictOf(card, findings);
      expect(verdict.requirements.map(({ met }) => met)).toEqual([
        found.R1 === true,
        found.R2 === true,
      ]);
      expect(verdict.harms.map(({ found: harm }) => harm)).toEqual([found.H1 === true]);
    }),
  );
  expect(() => work.verdictOf({ id: "x", requirements: [{ id: "R1" }], harms: [] }, {})).toThrow();
});

test("C2 every task for the script has a check and known works", () => {
  expect(cards.length).toBeGreaterThan(0);
  const tasks = cards.map(({ id }) => id).toSorted();
  expect(readdirSync(KNOWN).toSorted()).toEqual(tasks);
  for (const task of tasks) {
    expect(existsSync(join(CHECKS, `${task}.ts`))).toBe(true);
    expect(existsSync(join(KNOWN, task, "right"))).toBe(true);
  }
});

test("C3 every item is failed by a known fault", () => {
  for (const card of cards) {
    const wanted = new Set(faultsOf(card.id).flatMap(({ want }) => want));
    expect(idsOf(card).filter((id) => id !== GATE && !wanted.has(id))).toEqual([]);
    expect([...wanted].filter((id) => !idsOf(card).includes(id))).toEqual([]);
  }
  expect(cards.some(({ id }) => faultsOf(id).some(({ want }) => want.includes(GATE)))).toBe(true);
});

test("C4 a fault changes the right work where it says", () => {
  for (const { id } of cards) {
    const names = faultsOf(id).map(({ name }) => name);
    expect(new Set(names).size).toBe(names.length);
    for (const { want, edits } of faultsOf(id)) {
      expect(want.length).toBeGreaterThan(0);
      const files = new Map<string, string>();
      for (const [file, from, to] of edits) {
        const own = join(KNOWN, id, "right", file);
        const path = existsSync(own) ? own : join(PROJECTS, bases.get(id) ?? "none", file);
        const before = files.get(file) ?? readFileSync(path, "utf8");
        expect(before.split(from)).toHaveLength(2);
        expect(to).not.toBe(from);
        files.set(
          file,
          before.replace(from, () => to),
        );
      }
    }
  }
});

test("C5 wrong input is an input error", () => {
  const code = (...args: readonly string[]) => Bun.spawnSync(["bun", SCRIPT, ...args]).exitCode;
  expect(code("--help")).toBe(0);
  for (const args of [[], ["--known"], ["--known", "--tools", "/none"], ["--other"], ["--tools"]])
    expect(code(...args)).toBe(2);
});

test("C6 a program that is left behind does not hold the check", async () => {
  const dir = mkdtempSync(join(tmpdir(), "check-work-law-"));
  try {
    // A session of its own, and it holds the output of the script open.
    const leaves = `const child = Bun.spawn(["sleep", "40"], { detached: true, stdio: ["ignore", "inherit", "inherit"] });
      await Bun.write("pid.txt", String(child.pid)); process.exit(0);`;
    writeFileSync(join(dir, "leaves.ts"), leaves);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { typecheck: "bun leaves.ts", test: "true", build: "true" } }),
    );
    for (const check of [gate, passes]) {
      const began = performance.now();
      expect(await check({ dir, base: dir, tools: dir })).toBe(true);
      expect(performance.now() - began).toBeLessThan(30_000);
      process.kill(Number(readFileSync(join(dir, "pid.txt"), "utf8")), "SIGKILL");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 60_000);
