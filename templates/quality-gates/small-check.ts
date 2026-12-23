#!/usr/bin/env bun
/**
 * One rule of a repository, checked in one file: every workspace package has
 * the scripts that the root calls. The default for a check that people read in
 * a terminal or in the log of the pipeline; the larger `check.ts` is for one
 * whose findings a program reads.
 *
 *   bun scripts/check-packages.ts
 *
 * It cannot pass empty: no package found, or a manifest that cannot be read,
 * is a problem like any other. Exit code 0: no problem. 1: problems.
 */
import { statSync } from "node:fs";
import { join, resolve } from "node:path";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// SUBJECT: the rule. One item in, its problems out.
const REQUIRED = ["typecheck", "test"];
function problemsOf(manifest: Record<string, unknown>): string[] {
  const scripts = isRecord(manifest["scripts"]) ? manifest["scripts"] : {};
  return REQUIRED.filter((name) => typeof scripts[name] !== "string").map(
    (name) => `has no "${name}" script`,
  );
}

const root = resolve(import.meta.dir, "..");
async function manifestOf(folder: string): Promise<Record<string, unknown>> {
  const value: unknown = await Bun.file(join(root, folder, "package.json")).json();
  if (!isRecord(value)) throw new Error("it holds no object");
  return value;
}

const { workspaces } = await manifestOf(".");
const declared = isRecord(workspaces) ? workspaces["packages"] : workspaces;
const patterns = Array.isArray(declared) ? declared.map(String) : [];
// A folder without a manifest is found as well, and is a problem below.
const found = patterns.flatMap((pattern) => [
  ...new Bun.Glob(pattern).scanSync({ cwd: root, onlyFiles: false }),
]);
const folders = [...new Set(found)].filter((name) => statSync(join(root, name)).isDirectory());

const problems = folders.length === 0 ? ["package.json: its workspaces match no folder"] : [];
for (const folder of folders.toSorted()) {
  try {
    const missing = problemsOf(await manifestOf(folder));
    problems.push(...missing.map((problem) => `${folder}: ${problem}`));
  } catch (error) {
    problems.push(`${folder}: package.json cannot be read (${String(error)})`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`ok: ${folders.length} package(s) checked`);
