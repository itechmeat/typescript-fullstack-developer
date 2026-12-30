/**
 * The control of every script that reads files: no check passes on
 * nothing.
 *
 * Statements:
 *   E1  Every script that scans or audits files exits 2, with a message on
 *       stderr, when it found no file to look at: an empty folder, a folder
 *       without the files it reads, a change that touches no such file.
 *   E2  The table below names every script under scripts/. A new script is
 *       either a row of the table or named in NO_FILE_INPUT with the reason.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests
 * The rows that need a Git repository run Git; Git must be on the PATH.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

interface Row {
  /** The script, from scripts/. */
  readonly script: string;
  /** What the folder holds, in words. */
  readonly input: string;
  readonly args: readonly string[];
  /** Files written into the folder before the run. */
  readonly files?: Readonly<Record<string, string>>;
  /** The folder is made a Git repository with one commit of its files. */
  readonly git?: boolean;
}

const PACKAGE = '{ "name": "empty", "private": true }\n';

const ARCHITECTURE =
  '{ "packages": { "a": { "path": "a", "kind": "shared", "uses": [] } }, "slices": [{ "root": "a/src", "uses": {} }], "decisions": "docs" }\n';

/** Every row must exit 2 with a message on stderr. */
const ROWS: readonly Row[] = [
  { script: "architecture/decision-check.ts", input: "empty folder", args: [] },
  {
    script: "architecture/decision-check.ts",
    input: "folder of records without a record",
    args: [],
    files: {
      "architecture.json": ARCHITECTURE,
      "package.json": '{ "name": "empty", "scripts": { "verify": "bun test" } }\n',
      "docs/README.md": "x\n",
    },
  },
  { script: "architecture/duplicate-exports.ts", input: "empty folder", args: [] },
  {
    script: "architecture/duplicate-exports.ts",
    input: "package without a source file",
    args: [],
    files: { "architecture.json": ARCHITECTURE, "a/package.json": '{ "name": "a" }\n' },
  },
  { script: "architecture/slice-graph.ts", input: "empty folder", args: [] },
  {
    script: "architecture/slice-graph.ts",
    input: "slice root without a source file",
    args: [],
    files: { "architecture.json": ARCHITECTURE, "a/src/readme.md": "x\n" },
  },
  { script: "architecture/workspace-check.ts", input: "empty folder", args: [] },
  {
    script: "architecture/workspace-check.ts",
    input: "package without a source file",
    args: [],
    files: {
      "architecture.json": ARCHITECTURE,
      "package.json": '{ "name": "empty", "workspaces": ["a"] }\n',
      "a/package.json": '{ "name": "a", "scripts": { "test": "bun test" } }\n',
    },
  },
  { script: "auth/auth-audit.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "auth/auth-audit.ts",
    input: "source file that imports neither Better Auth nor Hono",
    args: ["--root", "."],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  { script: "auth/auth-probe.ts", input: "no module named", args: [] },
  { script: "bun/audit-project.ts", input: "empty folder", args: ["--root", "."] },
  { script: "bun/builtin-scan.ts", input: "empty folder", args: ["--root", "."] },
  { script: "css/baseline-check.ts", input: "empty folder", args: ["."] },
  { script: "css/css-audit.ts", input: "empty folder", args: ["."] },
  { script: "css/contrast-check.ts", input: "empty folder", args: ["."] },
  { script: "css/module-types.ts", input: "empty folder", args: ["."] },
  { script: "database/db-scan.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "database/db-scan.ts",
    input: "package.json, no source file",
    args: ["--root", "."],
    files: { "package.json": PACKAGE },
  },
  { script: "database/migration-audit.ts", input: "empty folder", args: ["--dir", "."] },
  {
    script: "database/migration-audit.ts",
    input: "journal without an entry",
    args: ["--dir", "."],
    files: { "meta/_journal.json": '{ "version": "7", "dialect": "sqlite", "entries": [] }\n' },
  },
  { script: "database/schema-drift.ts", input: "empty folder", args: ["--root", "."] },
  { script: "formal-verification/drift-lock.ts", input: "empty folder", args: [] },
  { script: "formal-verification/verify-models.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "formal-verification/verify-models.ts",
    input: "verification folder without a protocol",
    args: ["--root", "."],
    files: { "verification/readme.md": "x\n" },
  },
  {
    script: "formal-verification/weakening-scan.ts",
    input: "repository, change touches no file",
    args: ["--base", "HEAD"],
    files: { "readme.md": "x\n" },
    git: true,
  },
  { script: "hono/app-probe.ts", input: "no module named", args: [] },
  { script: "hono/hono-audit.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "hono/hono-audit.ts",
    input: "package.json, no source file",
    args: ["--root", "."],
    files: { "package.json": PACKAGE },
  },
  { script: "lint-format/format-changed.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "lint-format/format-changed.ts",
    input: "repository, change touches no file",
    args: ["--root", "."],
    files: { "package.json": PACKAGE },
    git: true,
  },
  { script: "lint-format/lint-setup-audit.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "lint-format/rule-adoption.ts",
    input: "empty folder",
    args: ["--rule", "no-console", "--root", "."],
  },
  { script: "lint-format/suppression-scan.ts", input: "empty folder", args: ["."] },
  {
    script: "lint-format/suppression-scan.ts",
    input: "empty folder, no Git",
    args: ["--root", "."],
  },
  {
    script: "lint-format/suppression-scan.ts",
    input: "folder of files it does not read",
    args: ["."],
    files: { "image.png": "x" },
  },
  {
    script: "lint-format/suppression-scan.ts",
    input: "repository, change touches no file",
    args: ["--base", "HEAD"],
    files: { "readme.md": "x\n" },
    git: true,
  },
  { script: "methodology/mutation-sample.ts", input: "no file named", args: [] },
  { script: "methodology/test-inventory.ts", input: "empty folder", args: ["."] },
  {
    script: "methodology/test-inventory.ts",
    input: "source file, no test file",
    args: ["."],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  {
    script: "observability/log-lines-check.ts",
    input: "empty file",
    args: ["app.log"],
    files: { "app.log": "\n" },
  },
  { script: "observability/log-lines-check.ts", input: "no file named", args: [] },
  { script: "observability/log-scan.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "observability/log-scan.ts",
    input: "folder whose only source file is ignored",
    args: ["--root", ".", "--ignore", "src"],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  {
    script: "observability/symbolicate.ts",
    input: "folder without a map",
    args: ["--maps", ".", "-"],
  },
  {
    script: "observability/symbolicate.ts",
    input: "text without a frame",
    args: ["--maps", ".", "stack.txt"],
    files: {
      "a.js.map": '{ "version": 3, "sources": [], "mappings": "" }\n',
      "stack.txt": "oops\n",
    },
  },
  { script: "pwa/manifest-audit.ts", input: "empty dist", args: ["--dist", "."] },
  { script: "pwa/precache-audit.ts", input: "empty dist", args: ["--dist", "."] },
  {
    script: "pwa/placeholder-images.ts",
    input: "a manifest without images",
    args: ["--manifest", "manifest.json", "--out", "."],
    files: { "manifest.json": '{ "name": "empty" }\n' },
  },
  { script: "quality-gates/layer-check.ts", input: "empty folder", args: [] },
  { script: "react/compiler-report.ts", input: "empty folder", args: ["--root", "."] },
  { script: "react/react-scan.ts", input: "empty folder", args: ["."] },
  { script: "routing/route-audit.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "routing/route-audit.ts",
    input: "source file that does not import the router",
    args: ["--root", "."],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  { script: "routing/route-tree-check.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "routing/route-tree-check.ts",
    input: "a tree without a route",
    args: ["--root", "."],
    files: { "src/routes/.keep": "", "src/routeTree.gen.ts": "export const routeTree = {};\n" },
  },
  { script: "routing/fallback-check.ts", input: "no origin named", args: [] },
  { script: "security/skill-audit.ts", input: "empty folder", args: ["."] },
  {
    script: "security/skill-audit.ts",
    input: "folder without a SKILL.md",
    args: ["."],
    files: { "readme.md": "x\n" },
  },
  { script: "shadcn-base-ui/component-audit.ts", input: "empty folder", args: ["."] },
  {
    script: "shadcn-base-ui/component-audit.ts",
    input: "empty src",
    args: ["--root", "."],
    files: { "src/.keep": "" },
  },
  { script: "shadcn-base-ui/style-hooks-check.ts", input: "empty folder", args: ["."] },
  {
    script: "shadcn-base-ui/style-hooks-check.ts",
    input: "empty src",
    args: ["--root", "."],
    files: { "src/.keep": "" },
  },
  { script: "shadcn-base-ui/upgrade-check.ts", input: "empty folder", args: ["--root", "."] },
  { script: "typescript/escape-hatch-scan.ts", input: "empty folder", args: ["."] },
  {
    script: "typescript/escape-hatch-scan.ts",
    input: "empty folder with a baseline",
    args: ["src", "--baseline", "hatches.json"],
    files: { "src/.keep": "", "hatches.json": '{ "counts": {} }\n' },
  },
  { script: "typescript/tsconfig-audit.ts", input: "empty folder", args: ["--project", "."] },
  { script: "vite/bundle-leak-scan.ts", input: "empty dist", args: ["--dist", "."] },
  { script: "vite/manifest-tags.ts", input: "empty folder", args: [] },
  { script: "vite/vite-audit.ts", input: "empty folder", args: ["--root", "."] },
  { script: "vitest/report-summary.ts", input: "empty folder", args: [] },
  {
    script: "vitest/report-summary.ts",
    input: "report of no test",
    args: ["report.json"],
    files: { "report.json": JSON.stringify({ numTotalTests: 0, success: true, testResults: [] }) },
  },
  { script: "vitest/test-smells.ts", input: "empty folder", args: ["."] },
  {
    script: "vitest/test-smells.ts",
    input: "source file, no test file",
    args: ["."],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  {
    script: "design/design-md-check.ts",
    input: "file without values",
    args: ["DESIGN.md", "--css", "tokens.css"],
    files: { "DESIGN.md": "---\nname: Sample\n---\n", "tokens.css": ":root { --ink: #000; }\n" },
  },
  { script: "vitest/vitest-audit.ts", input: "empty folder", args: ["--root", "."] },
  {
    script: "methodology/page-check.ts",
    input: "plan without a step",
    args: ["plan.json", "--dir", "."],
    files: { "plan.json": '{ "steps": [] }', "index.html": "<h1>Page</h1>" },
  },
  { script: "zod/border-scan.ts", input: "empty folder", args: ["."] },
  { script: "zod/contract-diff.ts", input: "no module named", args: ["check"] },
  { script: "zod/legacy-scan.ts", input: "empty folder", args: ["."] },
  {
    script: "zod/legacy-scan.ts",
    input: "source file that does not import zod",
    args: ["."],
    files: { "src/a.ts": "export const a = 1;\n" },
  },
  { script: "validate-skill.ts", input: "empty folder", args: ["--root", "."] },
];

/** Scripts that read no file, or only explain what they read: no row. */
const NO_FILE_INPUT: Readonly<Record<string, string>> = {
  "vite/workspace.ts":
    "a module the audits of vite, vitest, react and shadcn-base-ui import, not a tool",
  "accessibility/page-audit.ts":
    "loads pages over HTTP; one that does not load or stays empty exits 2 (run by hand)",
  "design/page-look.ts":
    "loads pages over HTTP; one that does not load or shows no text exits 2 (run by hand)",
  "architecture/scaffold.ts": "creates a workspace from templates; it scans no input",
  "architecture/source.ts": "a module the architecture scripts import, not a tool",
  "css/css-colour.ts": "a module the scripts about colours import, not a tool",
  "css/css-source.ts": "a module the css scripts import, not a tool",
  "security/capabilities.ts": "a module the security scripts import, not a tool",
  "css/spring-easing.ts": "prints an easing from numbers; it reads no file",
  "css/fluid-scale.ts": "prints a scale from numbers; it reads no file",
  "bun/env-files.ts": "explains which .env files Bun loads; none is a true answer, not a pass",
};

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".empty-input-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function git(cwd: string, args: readonly string[]): void {
  const run = spawnSync(
    "git",
    [
      "-c",
      "user.name=test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "commit.gpgsign=false",
      ...args,
    ],
    { cwd, encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
}

let counter = 0;
function folder(row: Row): string {
  counter += 1;
  const root = join(scratch, `r${counter}`);
  mkdirSync(root, { recursive: true });
  for (const [path, text] of Object.entries(row.files ?? {})) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  if (row.git === true) {
    git(root, ["init", "--quiet"]);
    git(root, ["add", "."]);
    git(root, ["commit", "--quiet", "-m", "start"]);
  }
  return root;
}

function scripts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return scripts(path);
    return entry.name.endsWith(".ts") ? [relative(join(SKILL, "scripts"), path)] : [];
  });
}

describe("E1: no file to look at is an input error", () => {
  for (const row of ROWS) {
    test(`${row.script} on ${row.input} exits 2`, () => {
      const cwd = folder(row);
      const run = spawnSync(process.execPath, [join(SKILL, "scripts", row.script), ...row.args], {
        cwd,
        encoding: "utf8",
        env: { ...process.env, GIT_CEILING_DIRECTORIES: scratch },
        timeout: 60_000,
      });
      expect({ code: run.status, stderr: run.stderr.trim() !== "" }).toEqual({
        code: 2,
        stderr: true,
      });
    });
  }
});

test("E2: every script is a row of the table or has no file input", () => {
  const covered = new Set([...ROWS.map((row) => row.script), ...Object.keys(NO_FILE_INPUT)]);
  expect(
    scripts(join(SKILL, "scripts"))
      .filter((script) => !covered.has(script))
      .toSorted(),
  ).toEqual([]);
});
