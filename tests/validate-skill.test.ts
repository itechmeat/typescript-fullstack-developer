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
 *   V10 Starting files of a scenario belong to one and hold what it names.
 *   V11 A trap is accepted up to 400 bytes and refused above, wherever it stands
 *       in the list. A hub without traps, or without one of its parts, is refused.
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
const PARTS = "## Traps\n\n- **A.** Do b.\n\n## Topics\n\n";
const HUB_ROW = `${PARTS}[one](references/one/overview.md)\n`;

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
  const { status, out } = validate({ "SKILL.md": hub(description(100), `${PARTS}Text.\n`) });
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
    const { status, out } = validate({ "SKILL.md": hub(description(100), `${PARTS}${row}\n`) });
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
          "SKILL.md": hub(
            description(100),
            PARTS + hubTargets.map((path) => `[x](${path})\n`).join(""),
          ),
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

test("V10: starting files belong to a scenario and hold every file it names", () => {
  const scenarios = (files: readonly string[]) =>
    JSON.stringify(
      ["a", "b", "c"].map((id) => ({ id, query: id, expected_behavior: ["x"], files })),
    );
  const start = { "evals/one/files/a/src/a.ts": "export {};\n" };
  const named = { ...start, "evals/one/scenarios.json": scenarios(["src/a.ts"]) };
  expect(validate(named).status).toBe(0);
  const lacking = validate({ ...start, "evals/one/scenarios.json": scenarios(["src/b.ts"]) });
  expect(lacking).toMatchObject({ status: 1 });
  expect(lacking.out).toContain("evals/one/files/a: has no src/b.ts");
  const foreign = validate({ ...named, "evals/one/files/z/a.ts": "export {};\n" });
  expect(foreign).toMatchObject({ status: 1 });
  expect(foreign.out).toContain("evals/one/files/z: there is no scenario");
});

test("V11: a trap is refused exactly above 400 bytes, wherever it stands", async () => {
  const row = "[one](references/one/overview.md)\n";
  await fc.assert(
    fc.property(
      fc.integer({ min: 300, max: 500 }),
      fc.integer({ min: 0, max: 3 }),
      fc.boolean(),
      fc.boolean(),
      (bytes, place, wrapped, spaced) => {
        const text = `- \u00e9${wrapped ? "\n  " : "x".repeat(3)}${"x".repeat(bytes - 7)}`;
        const traps = ["- one", "- two", "- three"].toSpliced(place, 0, text);
        const body = `## Traps\n${spaced ? "\n" : ""}${traps.join("\n")}\n\n## Topics\n\n${row}`;
        const { status } = validate({ "SKILL.md": hub(description(100), body) });
        expect(status).toBe(bytes <= 400 ? 0 : 1);
      },
    ),
    {
      numRuns: 25,
      examples: [
        [400, 3, true, true],
        [401, 3, true, true],
        [401, 0, false, false],
      ],
    },
  );
});

test("V11: text under Traps that is no list item is refused", () => {
  const row = "[one](references/one/overview.md)\n";
  const body = `## Traps\n\nRead this first.\n\n- one\n\n## Topics\n\n${row}`;
  const { status, out } = validate({ "SKILL.md": hub(description(100), body) });
  expect(status).toBe(1);
  expect(out).toContain("no list item");
});

test("V11: a hub without traps or without one of its parts is refused", () => {
  const row = "[one](references/one/overview.md)\n";
  for (const [body, message] of [
    [`## Traps\n\nText.\n\n## Topics\n\n- ${row}`, "has no trap"],
    [`## Topics\n\n${row}`, 'has "## Traps" 0 time(s)'],
    [`## Traps\n\n- a\n\n${row}`, 'has "## Topics" 0 time(s)'],
    [`## Traps\n\n- a\n\n## Traps\n\n- a\n\n## Topics\n\n${row}`, '"## Traps" 2 time(s)'],
  ] as const) {
    const { status, out } = validate({ "SKILL.md": hub(description(100), body) });
    expect({ body, status }).toEqual({ body, status: 1 });
    expect(out).toContain(message);
  }
});
