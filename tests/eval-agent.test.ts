/**
 * Laws of maintenance/eval-agent.ts.
 *
 *   A1  The install before a run leaves no lockfile of another package manager: an agent
 *       would read it as a choice of the project.
 */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as EvalAgent from "../maintenance/eval-agent.ts";

const ROOT = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is a variable, so that a copy can be tested
const { installOf } = (await import(join(ROOT, "maintenance/eval-agent.ts"))) as typeof EvalAgent;

const LOCKS: Readonly<Record<string, string>> = {
  "bun.lock": "bun",
  "package-lock.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
};

test("A1 a project is installed by the owner of its lockfile, or not at all", async () => {
  await fc.assert(
    fc.property(fc.subarray(Object.keys(LOCKS)), fc.boolean(), (locks, manifest) => {
      const work = mkdtempSync(join(tmpdir(), "install-of-"));
      try {
        for (const name of manifest ? [...locks, "package.json"] : locks)
          writeFileSync(join(work, name), "{}");
        const program = installOf(work)?.[0];
        if (!manifest) expect(program).toBeUndefined();
        else if (locks.length === 0) expect(program).toBe("bun");
        else if (program !== undefined) expect(locks.map((lock) => LOCKS[lock])).toContain(program);
        if (manifest && locks.some((lock) => lock === "bun.lock" || lock === "package-lock.json"))
          expect(program).toBeDefined();
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    }),
  );
});
