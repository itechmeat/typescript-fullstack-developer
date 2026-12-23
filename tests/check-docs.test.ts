/**
 * Laws of maintenance/check-docs.ts.
 *
 * Statements:
 *   D1  For every set of topics, a README.md with one row per topic in any
 *       order and the right number agrees.
 *   D2  Whichever row is taken out, renamed or doubled, and whichever other
 *       number is stated, it is reported with the topic or the number.
 *   D3  Versions that go down agree. Any two neighbours swapped are reported,
 *       and so is a newest entry with another version than SKILL.md.
 *   D4  Each fault of the documents has its own kind, and is reported alone.
 *   D5  --since names a new topic and a new program, and no module; an
 *       unknown tag is an input error.
 *   D6  Missing documents or topics are an input error.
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
const SCRIPT = join(SKILL, "maintenance", "check-docs.ts");
const HOME = mkdtempSync(join(process.env["TMPDIR"] ?? "/tmp", "check-docs-"));
const RUNS = { numRuns: 25 };

afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

let count = 0;

const readme = (rows: readonly string[], number: number) =>
  `# Skill\n\nFor ${number} sides of the work.\n\n## Topics\n\n| Topic | Covers |\n| --- | --- |\n${rows
    .map((row) => `| \`${row}\` | Text |\n`)
    .join("")}\n## State\n`;
const entry = (version: string, body = "### Added\n\n- Text.\n") =>
  `## [${version}] - 2026-01-02\n\n${body}\n`;

/** A repository whose documents agree, with some files replaced or, as null, left out. */
function repository(
  topics: readonly string[],
  changes: Readonly<Record<string, string | null>> = {},
): string {
  count += 1;
  const root = join(HOME, String(count));
  const files: Record<string, string | null> = {
    "SKILL.md": '---\nname: x\nmetadata:\n  version: "1.0.0"\n---\n',
    "README.md": readme(topics, topics.length),
    "CHANGELOG.md": `# Changelog\n\n${entry("1.0.0")}`,
    "CONTRIBUTING.md": "Run `maintenance/check.ts`, copy `templates/<topic>/file.ts`.\n",
    "AGENTS.md": "Text\n",
    "SECURITY.md": "Text\n",
    "MAINTAINERS.md": "Text\n",
    "maintenance/check.ts": "#!/usr/bin/env bun\n",
    "scripts/one.ts": "#!/usr/bin/env bun\n",
    ...Object.fromEntries(topics.map((topic) => [`references/${topic}/overview.md`, "Text\n"])),
    ...changes,
  };
  for (const [path, text] of Object.entries(files)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function check(root: string, ...args: readonly string[]): { status: number; out: string } {
  const run = spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { encoding: "utf8" });
  return { status: run.status ?? -1, out: run.stdout };
}

const kinds = (out: string) =>
  out
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(/\s+/u)[0]);

const topicNames = fc.uniqueArray(fc.stringMatching(/^[a-z]{1,6}(-[a-z]{1,4})?$/), {
  minLength: 1,
  maxLength: 6,
});
/** Different versions, the newest first, compared as numbers. */
const versions = fc
  .uniqueArray(fc.tuple(fc.nat(12), fc.nat(12), fc.nat(12)), {
    minLength: 2,
    maxLength: 5,
    selector: (parts) => parts.join("."),
  })
  .map((list) =>
    list
      .toSorted((a, b) => b[0] - a[0] || b[1] - a[1] || b[2] - a[2])
      .map((parts) => parts.join(".")),
  );
const skill = (version: string) => `---\nname: x\nmetadata:\n  version: "${version}"\n---\n`;

test("D1: every topic with its row, in any order, agrees", async () => {
  await fc.assert(
    fc.property(
      topicNames.chain((topics) =>
        fc.tuple(
          fc.constant(topics),
          fc.shuffledSubarray(topics, { minLength: topics.length, maxLength: topics.length }),
        ),
      ),
      ([topics, rows]) => {
        const root = repository(topics, { "README.md": readme(rows, topics.length) });
        expect(check(root).status).toBe(0);
      },
    ),
    RUNS,
  );
});

test("D2: a row that is gone, foreign or doubled and a wrong number are reported", async () => {
  await fc.assert(
    fc.property(
      topicNames,
      fc.nat(),
      fc.constantFrom("gone", "foreign", "doubled", "number"),
      fc.integer({ min: 1, max: 9 }),
      (topics, pick, fault, off) => {
        const victim = topics[pick % topics.length] ?? "";
        const rows = {
          gone: topics.filter((topic) => topic !== victim),
          foreign: [...topics, "zz-foreign"],
          doubled: [...topics, victim],
          number: topics,
        }[fault];
        const number = topics.length + (fault === "number" ? off : 0);
        const { status, out } = check(repository(topics, { "README.md": readme(rows, number) }));
        expect(status).toBe(1);
        expect(kinds(out)).toEqual([fault === "number" ? "count" : "topic"]);
        const about = { gone: victim, foreign: "zz-foreign", doubled: victim, number: `${number}` };
        expect(out).toContain(about[fault]);
      },
    ),
    RUNS,
  );
});

test("D3: versions go down, and the newest is the one of SKILL.md", async () => {
  await fc.assert(
    fc.property(versions, fc.nat(), (list, pick) => {
      const newest = list[0] ?? "";
      const log = (order: readonly string[]) => order.map((version) => entry(version)).join("");
      const good = { "SKILL.md": skill(newest), "CHANGELOG.md": log(list) };
      expect(check(repository(["one"], good)).status).toBe(0);

      const at = pick % (list.length - 1);
      const swapped = list.with(at, list[at + 1] ?? "").with(at + 1, list[at] ?? "");
      const bad = check(repository(["one"], { ...good, "CHANGELOG.md": log(swapped) }));
      expect(new Set(kinds(bad.out))).toEqual(new Set(["version"]));

      const other = check(repository(["one"], { ...good, "SKILL.md": skill("99.0.0") }));
      expect(kinds(other.out)).toEqual(["version"]);
    }),
    RUNS,
  );
});

const FAULTS: readonly (readonly [string, string, Record<string, string>])[] = [
  ["no group", "changelog", { "CHANGELOG.md": entry("1.0.0", "Text.\n") }],
  ["an empty group", "changelog", { "CHANGELOG.md": entry("1.0.0", "### Added\n\nText.\n") }],
  ["an unknown group", "changelog", { "CHANGELOG.md": entry("1.0.0", "### News\n\n- Text.\n") }],
  [
    "a group that stands twice",
    "changelog",
    { "CHANGELOG.md": entry("1.0.0", "### Added\n\n- A.\n\n### Added\n\n- B.\n") },
  ],
  ["no date", "version", { "CHANGELOG.md": "## [1.0.0]\n\n### Added\n\n- Text.\n" }],
  ["a dead path", "path", { "SECURITY.md": "See [this](assets/one/list.json).\n" }],
  [
    "a dead path in the entry",
    "path",
    { "CHANGELOG.md": entry("1.0.0", "### Added\n\n- `tests/a.ts`.\n") },
  ],
  ["a program without a line", "layout", { "maintenance/new.ts": "#!/usr/bin/env bun\n" }],
];

test("D4: each fault has its kind and is reported alone", () => {
  for (const [name, kind, changes] of FAULTS) {
    const { status, out } = check(repository(["one"], changes));
    expect({ name, status, kinds: kinds(out) }).toEqual({ name, status: 1, kinds: [kind] });
  }
  const older = `${entry("1.0.0")}${entry("0.9.0", "### Added\n\n- `tests/gone.ts`.\n")}`;
  expect(check(repository(["one"], { "CHANGELOG.md": older })).status).toBe(0);
});

test("D5: what came after a tag stands in the newest entry", () => {
  const root = repository(["one"]);
  const git = (...args: readonly string[]) => {
    const user = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    expect(spawnSync("git", [...user, ...args], { cwd: root }).status).toBe(0);
  };
  git("init", "--quiet");
  git("add", ".");
  git("commit", "--quiet", "-m", "start");
  git("tag", "v1");
  expect(check(root, "--since", "v1").status).toBe(0);

  mkdirSync(join(root, "references", "two"));
  writeFileSync(join(root, "references", "two", "overview.md"), "Text\n");
  writeFileSync(join(root, "README.md"), readme(["one", "two"], 2));
  writeFileSync(join(root, "scripts", "new.ts"), "#!/usr/bin/env bun\n");
  writeFileSync(join(root, "scripts", "module.ts"), "export const a = 1;\n");
  const { status, out } = check(root, "--since", "v1");
  expect({ status, kinds: kinds(out) }).toEqual({ status: 1, kinds: ["untold", "untold"] });
  expect(out).toContain("scripts/new.ts");
  expect(out).toContain(": two");

  const told = entry("1.0.0", "### Added\n\n- Topic `two` with `scripts/new.ts`.\n");
  writeFileSync(join(root, "CHANGELOG.md"), told);
  expect(check(root, "--since", "v1").status).toBe(0);
  expect(check(root, "--since", "v404").status).toBe(2);
  expect(check(root, "--since", "--output=x").status).toBe(2);
});

test("D6: nothing to compare is an input error", () => {
  expect(check(repository([])).status).toBe(2);
  for (const name of ["README.md", "CHANGELOG.md", "SECURITY.md"]) {
    expect(check(repository(["one"], { [name]: null })).status).toBe(2);
  }
  for (const text of [
    "Text\n",
    '---\nname: x\n---\n\n```yaml\nmetadata:\n  version: "1.0.0"\n```\n',
    '---\nother:\n  version: "1.0.0"\n---\n',
  ]) {
    expect(check(repository(["one"], { "SKILL.md": text })).status).toBe(2);
  }
});
