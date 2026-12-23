/**
 * Laws of maintenance/moved-text.ts.
 *
 * Statements:
 *   M1  However the sections of the references are dealt out to files, in
 *       whatever order, and whatever the lists of contents say, nothing is
 *       reported.
 *   M2  Whichever single line is taken out, also one that occurs twice,
 *       exactly one line is reported, and it is that one.
 *   M3  A side without references, or with empty ones, is an input error.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests
 */

import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCRIPT = join(SKILL, "maintenance", "moved-text.ts");
const HOME = mkdtempSync(join(process.env["TMPDIR"] ?? "/tmp", "moved-text-"));

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

let count = 0;

/** Writes one side: a folder with references/one/<index>.md per text. */
function side(files: readonly string[]): string {
  count += 1;
  const root = join(HOME, String(count));
  mkdirSync(join(root, "references", "one"), { recursive: true });
  for (const [index, content] of files.entries()) {
    writeFileSync(join(root, "references", "one", `${index}.md`), content);
  }
  return root;
}

function compare(before: string, now: string): { status: number; out: string } {
  const run = spawnSync(process.execPath, [SCRIPT, "--before", before, "--root", now], {
    encoding: "utf8",
  });
  return { status: run.status ?? -1, out: run.stdout };
}

/** Few different words, so that equal lines are common. */
const line = fc.constantFrom("a", "b", "- c", "| d |", "# in code", "## e");
const section = fc.array(line, { minLength: 1, maxLength: 5 });
const sections = fc.array(section, { minLength: 1, maxLength: 6 });

function text(parts: readonly (readonly string[])[]): string {
  return parts
    .map((lines, index) => `## S${index}\n\n\`\`\`\n${lines.join("\n")}\n\`\`\`\n`)
    .join("\n");
}

test("M1: sections may move to any file in any order", async () => {
  await fc.assert(
    fc.property(
      sections.chain((parts) =>
        fc.tuple(
          fc.constant(parts),
          fc.array(fc.nat({ max: 2 }), { minLength: parts.length, maxLength: parts.length }),
          fc.boolean(),
        ),
      ),
      ([parts, places, reversed]) => {
        const blocks = parts.map((lines) => `## S\n\n${lines.map((l) => `x ${l}`).join("\n\n")}\n`);
        // A section that becomes a file has a heading of another level.
        const moved = blocks.map((block, i) => (i === 0 ? block.replace("## ", "# ") : block));
        const order = reversed ? moved.toReversed() : moved;
        const files = [0, 1, 2].map(
          (file) =>
            `## Contents\n\n- S\n\n${order.filter((_, i) => places[i] === file).join("\n")}`,
        );
        // Every block has the same heading, so its level and place carry no information.
        const { status } = compare(
          side([`## Contents\n\n- Old\n\n${blocks.join("\n")}`]),
          side(files),
        );
        expect(status).toBe(0);
      },
    ),
    { numRuns: 25 },
  );
});

test("M2: any single line taken out is reported", async () => {
  await fc.assert(
    fc.property(sections, fc.nat(), (parts, pick) => {
      const spots = parts.flatMap((lines, s) => lines.map((_, l) => [s, l] as const));
      const spot = spots[pick % spots.length];
      if (spot === undefined) throw new Error("no line to take out");
      const lost = parts[spot[0]]?.[spot[1]];
      const now = parts.map((lines, s) => lines.filter((_, l) => s !== spot[0] || l !== spot[1]));
      const { status, out } = compare(side([text(parts)]), side([text(now)]));
      const total = spots.length + 3 * parts.length;
      expect(status).toBe(1);
      expect(out).toBe(`references/one/0.md: ${lost}\n1 of ${total} line(s) are missing\n`);
    }),
    { numRuns: 25 },
  );
});

test("M2: a line right behind the list of contents is reported too", () => {
  const before = side(["## Contents\n\n- One\n  goes on\n\nA rule.\n\n## One\n\nText.\n"]);
  const now = side(["## Contents\n\n- Other\n\n## One\n\nText.\n"]);
  expect(compare(before, now)).toEqual({
    status: 1,
    out: "references/one/0.md: A rule.\n1 of 3 line(s) are missing\n",
  });
});

test("M3: a side with nothing to compare is an input error", () => {
  const full = side(["Text.\n"]);
  for (const empty of [side([]), side(["\n"]), join(HOME, "missing")]) {
    expect(compare(empty, full).status).toBe(2);
    expect(compare(full, empty).status).toBe(2);
  }
});
