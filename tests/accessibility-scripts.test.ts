/**
 * Laws of scripts/accessibility/. The part of page-audit.ts that judges what
 * the browser measured is checked for every walk; the refusals are checked
 * by running the script. The measuring itself needs Chromium and is run by
 * hand on pages with seeded faults (references/accessibility/page-audit.md).
 */
import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as PageAudit from "../scripts/accessibility/page-audit.ts";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(SKILL, "scripts/accessibility/page-audit.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const { judgeWalk, withoutRepeats } = (await import(SCRIPT)) as typeof PageAudit;

const stop = fc.record({
  where: fc.string({ minLength: 1 }),
  ringVisible: fc.boolean(),
  obscured: fc.boolean(),
  inDialog: fc.boolean(),
});
const end = fc.constantFrom<PageAudit.WalkEnd>("left", "cycle", "stuck", "limit");
const count = (findings: readonly PageAudit.Finding[], check: string) =>
  findings.filter((finding) => finding.check === check).length;

test("every hidden stop and every visible stop without a ring is reported once", async () => {
  await fc.assert(
    fc.property(fc.array(stop, { minLength: 1 }), end, (stops, how) => {
      const findings = judgeWalk(stops, how);
      expect(count(findings, "obscured")).toBe(stops.filter((s) => s.obscured).length);
      expect(count(findings, "ring")).toBe(
        stops.filter((s) => !s.obscured && !s.ringVisible).length,
      );
    }),
  );
});

test("a trap is wrong when Tab cannot leave, never for a round in a dialog, and to look at on its only stop", async () => {
  await fc.assert(
    fc.property(fc.array(stop, { minLength: 1 }), end, (stops, how) => {
      const inDialog = stops.at(-1)?.inDialog === true;
      const alone = inDialog && stops.filter((s) => s.inDialog).length === 1;
      const level = how === "stuck" ? (alone ? "look" : "wrong") : "wrong";
      const trapped = how === "stuck" || (how === "cycle" && !inDialog);
      const traps = judgeWalk(stops, how).filter(({ check }) => check === "trap");
      expect(traps.map((finding) => finding.level)).toEqual(trapped ? [level] : []);
    }),
  );
});

test("a page where Tab reaches nothing is wrong, however the walk ended", () => {
  for (const how of ["left", "cycle", "stuck", "limit"] as const)
    expect(judgeWalk([], how).map(({ level }) => level)).toEqual(["wrong"]);
});

test("removing repeats keeps every different finding, in its order", async () => {
  const finding = fc.record({
    level: fc.constantFrom("wrong" as const, "look" as const),
    check: fc.constantFrom("axe", "ring"),
    where: fc.constantFrom("a", "b"),
    message: fc.constantFrom("x", "y"),
  });
  await fc.assert(
    fc.property(fc.array(finding), (findings) => {
      const once = withoutRepeats(findings);
      expect(new Set(once.map((f) => JSON.stringify(f))).size).toBe(once.length);
      expect(withoutRepeats([...findings, ...findings])).toEqual(once);
      expect(new Set(once.map((f) => JSON.stringify(f)))).toEqual(
        new Set(findings.map((f) => JSON.stringify(f))),
      );
    }),
  );
});

const run = (...args: string[]) => {
  const child = Bun.spawnSync([process.execPath, SCRIPT, ...args], { cwd: tmpdir() });
  return { code: child.exitCode, err: child.stderr.toString(), out: child.stdout.toString() };
};

test.each([
  ["no address", [], "at least one address"],
  ["an address of a file", ["file:///etc/hostname"], "not an http address"],
  ["an unknown option", ["http://127.0.0.1/", "--fast"], "unknown argument"],
  ["an option without a value", ["http://127.0.0.1/", "--ready"], "needs a value"],
  ["a status that is none", ["http://127.0.0.1/", "--status", "ok"], "needs a number"],
  ["a missing storage state", ["http://127.0.0.1/", "--state", "/no/such/file"], "no such file"],
  ["a project without the packages", ["http://127.0.0.1/", "--root", "/"], "bun add -d"],
])("refuses %s with exit code 2", (_name, args, message) => {
  const { code, err, out } = run(...args);
  expect(err).toContain(message);
  expect({ code, out }).toEqual({ code: 2, out: "" });
});

test("prints its usage", () => {
  const { code, out } = run("--help");
  expect(code).toBe(0);
  expect(out).toContain("Usage: bun page-audit.ts");
});
