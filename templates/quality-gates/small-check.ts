#!/usr/bin/env bun
/**
 * One rule of a repository, checked in one file: every workspace package has
 * the scripts that the root calls. The default for a check that people read in
 * a terminal or in the log of the pipeline; the larger `check.ts` is for one
 * whose findings a program reads.
 *
 *   bun scripts/check-packages.ts
 *
 * It cannot pass empty: no package found, a workspace entry that matches no
 * folder, or a manifest that cannot be read, is a problem like any other.
 * Exit code 0: no problem. 1: problems.
 */
import { statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// SUBJECT: the rule. One item in, its problems out.
const REQUIRED = ["typecheck", "test"];
function problemsOf(manifest: Record<string, unknown>): string[] {
  const scripts = isRecord(manifest["scripts"]) ? manifest["scripts"] : {};
  // Bun takes an empty script for a missing one.
  return REQUIRED.filter((name) => typeof scripts[name] !== "string" || scripts[name] === "").map(
    (name) => `has no "${name}" script`,
  );
}

const root = resolve(import.meta.dir, "..");
async function manifestOf(folder: string): Promise<Record<string, unknown>> {
  const value: unknown = await Bun.file(join(root, folder, "package.json")).json();
  if (!isRecord(value)) throw new Error("it holds no object");
  return value;
}

const problems: string[] = [];
const { workspaces } = await manifestOf(".").catch((error: unknown) => {
  console.error(`package.json: cannot be read (${String(error)})`);
  process.exit(1);
});
const declared = isRecord(workspaces) ? workspaces["packages"] : workspaces;
const patterns = (Array.isArray(declared) ? declared.map(String) : []).map((pattern) =>
  pattern.replace(/^(!?)\.\//, "$1").replace(/\/+$/, ""),
);
const excluded = patterns.filter((pattern) => pattern.startsWith("!"));
const found = new Set<string>();
for (const pattern of patterns.filter((entry) => !entry.startsWith("!"))) {
  // `**` finds the packages at every depth; elsewhere a folder without a manifest is a problem below.
  const deep = pattern.includes("**");
  const scan = new Bun.Glob(deep ? `${pattern}/package.json` : pattern);
  const folders = [...scan.scanSync({ cwd: root, onlyFiles: false })]
    .map((name) => (deep ? dirname(name) : name))
    .filter((name) => !name.split("/").includes("node_modules"))
    .filter((name) => statSync(join(root, name), { throwIfNoEntry: false })?.isFile() !== true);
  if (folders.length === 0)
    problems.push(`package.json: the workspace ${pattern} matches no folder`);
  for (const folder of folders) found.add(folder);
}
const folders = [...found].filter(
  (name) => !excluded.some((pattern) => new Bun.Glob(pattern.slice(1)).match(name)),
);
if (folders.length === 0) problems.push("package.json: its workspaces match no folder");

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
