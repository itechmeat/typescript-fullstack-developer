/**
 * Laws and controls of scripts/validate-skill.ts for the compact hub.
 *
 * Statements:
 *   V1  A small skill that follows the conventions passes.
 *   V2  A description is accepted up to 500 characters and refused above.
 *   V3  A hub is accepted up to 6000 bytes and refused above.
 *   V4  An overview the hub does not link is reported.
 *   V5  A reference its overview does not link is reported, also when the hub
 *       or a neighbour links it.
 *   V6  A hub that links a reference other than an overview is reported.
 *   V7  A reference is accepted up to 220 lines and up to 15,000 bytes, and
 *       refused above.
 *   V8  Whatever links there are between the hub and the references, the
 *       skill passes exactly when the hub links every overview and nothing
 *       else, and every overview links the other references of its topic.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests
 */

import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCRIPT = join(SKILL, "scripts", "validate-skill.ts");
const HOME = mkdtempSync(join(process.env["TMPDIR"] ?? "/tmp", "validate-skill-"));

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

const SCENARIOS = JSON.stringify(
  ["a", "b", "c"].map((query) => ({ query, expected_behavior: ["x"] })),
);
const HUB_ROW = "[one](references/one/overview.md)\n";

function description(length: number): string {
  return "Use when testing. ".padEnd(length, "x");
}

function hub(text: string, body: string): string {
  return `---\nname: demo\ndescription: ${text}\nmetadata:\n  version: "1.0.0"\n---\n\n${body}`;
}

let count = 0;

/** Writes a skill with one topic, changed by `files`, and validates it. */
function validate(files: Readonly<Record<string, string>> = {}): { status: number; out: string } {
  count += 1;
  const root = join(HOME, String(count), "demo");
  const all: Record<string, string> = {
    "SKILL.md": hub(description(100), HUB_ROW),
    "references/one/overview.md": "[detail](detail.md)\n",
    "references/one/detail.md": "Text.\n",
    "evals/one/scenarios.json": SCENARIOS,
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const run = spawnSync(process.execPath, [SCRIPT, "--root", root], { encoding: "utf8" });
  return { status: run.status ?? -1, out: run.stdout };
}

test("V1: a skill that follows the conventions passes", () => {
  expect(validate()).toEqual({ status: 0, out: "ok: 1 topic(s), 0 warning(s)\n" });
});

test("V2: the description is refused exactly above 500 characters", async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 20, max: 1000 }), (length) => {
      const { status } = validate({ "SKILL.md": hub(description(length), HUB_ROW) });
      expect(status).toBe(length <= 500 ? 0 : 1);
    }),
    { numRuns: 20, examples: [[500], [501]] },
  );
});

test("V3: the hub is refused exactly above 6000 bytes", async () => {
  const empty = Buffer.byteLength(hub(description(100), HUB_ROW));
  await fc.assert(
    fc.property(fc.integer({ min: 5000, max: 7000 }), (bytes) => {
      // One character of two bytes: the limit counts bytes, not characters.
      const body = `${HUB_ROW}\u00e9${"x".repeat(bytes - empty - 2)}`;
      const { status } = validate({ "SKILL.md": hub(description(100), body) });
      expect(status).toBe(bytes <= 6000 ? 0 : 1);
    }),
    { numRuns: 20, examples: [[6000], [6001]] },
  );
});

test("V4: an overview the hub does not link is reported", () => {
  const { status, out } = validate({ "SKILL.md": hub(description(100), "Text.\n") });
  expect(status).toBe(1);
  expect(out).toContain("references/one/overview.md: is not linked from SKILL.md");
});

test("V4: only a link that a reader sees leads to a file", () => {
  const link = "[one](references/one/overview.md)";
  for (const row of [
    `<!-- ${link} -->`,
    `<!--\n${link}\n-->`,
    `\`${link}\``,
    "`references/one/overview.md`",
    `\`\`\`\n${link}\n\`\`\``,
  ]) {
    const { status, out } = validate({ "SKILL.md": hub(description(100), `${row}\n`) });
    expect({ row, status }).toEqual({ row, status: 1 });
    expect(out).toContain("references/one/overview.md: is not linked from SKILL.md");
  }
  const inTopic = validate({ "references/one/overview.md": "`references/one/detail.md`\n" });
  expect(inTopic.out).toContain("references/one/detail.md: is not linked");
});

test("V5: a reference its overview does not link is reported", () => {
  const { status, out } = validate({
    "references/one/overview.md": "[other](other.md)\n",
    "references/one/other.md": "[detail](detail.md)\n",
  });
  expect(status).toBe(1);
  expect(out).toContain("references/one/detail.md: is not linked from references/one/overview.md");
  expect(out).not.toContain("other.md: is not linked");
});

test("V6: a hub that links another reference is reported", () => {
  const { status, out } = validate({
    "SKILL.md": hub(description(100), `${HUB_ROW}[detail](references/one/detail.md)\n`),
  });
  expect(status).toBe(1);
  expect(out).toContain("SKILL.md: links references/one/detail.md");
});

test("V7: a reference is refused exactly above 220 lines", async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 100, max: 400 }), (lines) => {
      const text = `## Contents\n${"x\n".repeat(lines - 1)}`;
      expect(validate({ "references/one/detail.md": text }).status).toBe(lines <= 220 ? 0 : 1);
    }),
    { numRuns: 20, examples: [[220], [221]] },
  );
});

test("V7: a reference is refused exactly above 15,000 bytes", async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 14_000, max: 16_000 }), (bytes) => {
      const text = `\u00e9${"x".repeat(bytes - 2)}`;
      expect(validate({ "references/one/detail.md": text }).status).toBe(bytes <= 15_000 ? 0 : 1);
    }),
    { numRuns: 20, examples: [[15_000], [15_001]] },
  );
});

test("V9: a field that the format does not have is refused", () => {
  const withField = (field: string) =>
    validate({
      "SKILL.md": hub(description(100), HUB_ROW).replace("metadata:", `${field}\nmetadata:`),
    });
  for (const field of ["hooks: x", "hooks:\n  SessionStart: x", "agent: x", "model: x"]) {
    expect(withField(field).status).toBe(1);
  }
  expect(withField("license: MIT\ncompatibility: Bun\nallowed-tools: Read").status).toBe(0);
});

test("V8: a skill passes exactly when each reference is two steps from the hub", async () => {
  const topics = ["one", "two"];
  const files = topics.flatMap((topic) =>
    ["overview", "a", "b"].map((name) => `references/${topic}/${name}.md`),
  );
  // For the hub and for each file: which of the files it links. Half of the skills get every
  // link that is needed, so that both outcomes are common.
  const links = fc.array(
    fc.array(fc.constantFrom(true, true, true, true, true, false), {
      minLength: files.length,
      maxLength: files.length,
    }),
    { minLength: files.length, maxLength: files.length },
  );
  const seen = { pass: 0, fail: 0 };
  await fc.assert(
    fc.property(
      fc.boolean(),
      links,
      fc.array(fc.constantFrom(true, true, true, false), { minLength: 2, maxLength: 2 }),
      fc.constantFrom("none", "none", "none", ...files),
      (complete, some, hubLinks, extra) => {
        const table = some.map((row) => row.map((link) => complete || link));
        const hubTargets = topics
          .filter((_, index) => complete || hubLinks[index])
          .map((topic) => `references/${topic}/overview.md`);
        if (!complete && extra !== "none") hubTargets.push(extra);
        const written: Record<string, string> = {
          "references/one/detail.md": "",
          "SKILL.md": hub(description(100), hubTargets.map((path) => `[x](${path})\n`).join("")),
          "evals/two/scenarios.json": SCENARIOS,
        };
        for (const [from, path] of files.entries()) {
          const targets = files.filter((_, to) => table[from]?.[to]);
          written[path] = `x\n${targets.map((target) => `[x](../../${target})\n`).join("")}`;
        }
        // The fixture has one more file, linked from its overview, so that only the table decides.
        written["references/one/overview.md"] += "[detail](detail.md)\n";

        const expected =
          topics.every((topic) => hubTargets.includes(`references/${topic}/overview.md`)) &&
          hubTargets.every((path) => path.endsWith("/overview.md")) &&
          topics.every((topic) =>
            files.every((path, to) => {
              const from = files.indexOf(`references/${topic}/overview.md`);
              return (
                !path.startsWith(`references/${topic}/`) ||
                to === from ||
                table[from]?.[to] === true
              );
            }),
          );
        seen[expected ? "pass" : "fail"] += 1;
        expect(validate(written).status).toBe(expected ? 0 : 1);
      },
    ),
    { numRuns: 60 },
  );
  // The law says nothing when only one outcome was built.
  expect(Math.min(seen.pass, seen.fail)).toBeGreaterThan(4);
});
