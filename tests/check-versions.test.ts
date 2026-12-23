/**
 * Laws of maintenance/check-versions.ts, run with --offline on a small skill
 * made for each case: a package or an action that the list does not have is
 * reported wherever the skill makes a project use it, and nothing is reported
 * when the list has it.
 */
import { afterAll, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const made: string[] = [];
afterAll(() => {
  for (const folder of made) rmSync(folder, { recursive: true, force: true });
});

const SHA = "a".repeat(40);
/** Each way in which the skill makes a project use a package. */
const USES: Record<string, { file: string; text: string; name: string; source?: string }> = {
  "a dependency of a template": {
    file: "templates/demo/package.template.json",
    text: '{ "devDependencies": { "@scope/tool": "1.2.3" } }',
    name: "@scope/tool",
  },
  "a dependency in a catalog": {
    file: "templates/demo/package.json",
    text: '{ "workspaces": { "catalog": { "tool": "1.2.3" } } }',
    name: "tool",
  },
  "an import of a template": {
    file: "templates/demo/main.ts",
    text: 'import {\n  one,\n  two,\n} from "tool/part";\n',
    name: "tool",
  },
  "a side effect import": {
    file: "templates/demo/main.tsx",
    text: 'import "@scope/tool/styles.css";\n',
    name: "@scope/tool",
  },
  "an install command with a continuation line": {
    file: "references/demo/setup.md",
    text: "```bash\nbun add -d zod \\\n  tool\n```\n",
    name: "tool",
  },
  "an action of a workflow": {
    file: "templates/demo/ci.yml",
    text: `steps:\n  - uses: owner/tool@${SHA} # v1.2.3\n`,
    name: "owner/tool",
    source: "github",
  },
};

function entry(name: string, version: string, source = "npm") {
  return { name, package: name, version, names: [name], topics: ["demo"], docs: "x", source };
}

function run(files: Record<string, string>, tools: readonly unknown[]) {
  const root = mkdtempSync(join(tmpdir(), "check-versions-"));
  made.push(root);
  const all: Record<string, string> = {
    "references/demo/overview.md": "# Demo\n",
    "templates/demo/base.ts": 'import { z } from "zod";\n',
    "maintenance/tools.json": JSON.stringify({ tools }),
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const script = join(root, "maintenance/check-versions.ts");
  cpSync(join(SKILL, "maintenance/check-versions.ts"), script);
  const child = Bun.spawnSync(["bun", script, "--offline"]);
  return { code: child.exitCode, output: `${child.stdout.toString()}${child.stderr.toString()}` };
}

const zod = entry("zod", "4.0.0");

for (const [title, use] of Object.entries(USES)) {
  test(`${title}: reported when the list does not have it, silent when it does`, () => {
    const missing = run({ [use.file]: use.text }, [zod]);
    expect(missing.output).toContain(`${use.name}: ${use.file} uses it`);
    expect(missing.code).toBe(1);

    const present = run({ [use.file]: use.text }, [zod, entry(use.name, "1.2.3", use.source)]);
    expect(present.output).toContain("ok:");
    expect(present.code).toBe(0);
  });
}

test("a companion counts as listed, and its stated version must be the one of the tool", () => {
  const tools = [{ ...zod, companions: ["tool"] }];
  const file = "templates/demo/package.json";
  const pinned = (version: string) => ({ [file]: `{ "dependencies": { "tool": "${version}" } }` });
  expect(run(pinned("4.0.0"), tools).code).toBe(0);
  const other = run(pinned("3.9.0"), tools);
  expect(other.output).toContain("states 3.9.0");
  expect(other.code).toBe(1);
});

test("a topic that uses a tool stands in its entry", () => {
  const files = {
    "references/other/overview.md": "# Other\n",
    "templates/other/main.ts": 'import { z } from "zod";\n',
  };
  const lacking = run(files, [zod]);
  expect(lacking.output).toContain("its topics do not name other");
  expect(lacking.code).toBe(1);
  expect(run(files, [{ ...zod, topics: ["demo", "other"] }]).code).toBe(0);
});

test("text that is no use of a package is not reported", () => {
  const files = {
    "references/demo/prose.md": "Run `bun add something` when needed.\nbun add <package>\n",
    "templates/demo/quiet.ts":
      'import { join } from "node:path";\nimport { local } from "./local.ts";\nconst text = `see "other"`;\n',
  };
  expect(run(files, [zod]).code).toBe(0);
});

test("a skill whose templates use no package is an input error, not a pass", () => {
  expect(run({ "templates/demo/base.ts": "export {};\n" }, [zod]).code).toBe(2);
});

test("an owner that the list does not have is reported, also offline", () => {
  const held = { ...entry("tool", "1.2.3"), within: "zod" };
  expect(run({}, [zod, held]).code).toBe(0);
  const lost = run({}, [zod, { ...held, within: "zodd" }]);
  expect(lost.code).toBe(1);
  expect(lost.output).toContain("its owner zodd is not in the list");
});
