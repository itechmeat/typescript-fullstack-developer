#!/usr/bin/env bun
/**
 * For maintainers of the skill, and for whoever holds a copy of it: the
 * SHA-256 of every file of a release, and the comparison of a copy with them.
 *
 *   bun maintenance/checksums.ts                          print the list
 *   bun maintenance/checksums.ts --verify <list> <copy>   compare a copy
 *
 * The list has the format of `sha256sum`, one line per file that git tracks,
 * sorted by path. It is made from a clean working tree only, so that it
 * describes a commit and not somebody's edits.
 *
 * The comparison reports:
 *   changed  the file differs from the release
 *   added    the copy holds a file that the release does not have
 *   missing  the copy lacks a file. An installer leaves some out, so this alone
 *            does not fail, except for SKILL.md
 *
 * A .git folder at the top belongs to a clone and is not compared; the output
 * says so. One further down is an added file like any other.
 *
 * Run it from a clone of the official repository, not from the copy: a copy
 * that was tampered with can bring its own version of this program.
 *
 * Exit codes:
 *   0  the list was printed, or the copy holds nothing but files of the release
 *   1  a file was changed or added, or SKILL.md is missing
 *   2  input error: a tree with changes, a list that is broken, empty or without
 *      SKILL.md, no folder
 *
 * Needs Bun, and git to print the list. It changes nothing.
 */

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { InputError, printFindings, readRoot, runScript } from "../scripts/architecture/source.ts";
import type { Finding } from "../scripts/architecture/source.ts";

const USAGE = `Usage: bun maintenance/checksums.ts [--verify <list> <copy>]

Prints the SHA-256 of every tracked file, or compares a copy with such a list.

Exit codes: 0 printed or equal, 1 a changed or added file, 2 input error.`;

const digest = (path: string): string =>
  new Bun.CryptoHasher("sha256").update(readFileSync(path)).digest("hex");

function git(root: string, ...args: readonly string[]): string {
  const run = spawnSync("git", ["-C", root, ...args], { encoding: "utf8" });
  if (run.status !== 0) throw new InputError(`git ${args[0]} failed: ${run.stderr}`);
  return run.stdout;
}

function print(root: string): number {
  if (git(root, "status", "--porcelain") !== "") {
    throw new InputError("the working tree has changes; commit them first");
  }
  const files = git(root, "ls-files", "-z").split("\0").filter(Boolean).toSorted();
  if (files.length === 0) throw new InputError("git tracks no file here");
  for (const file of files) console.log(`${digest(join(root, file))}  ${file}`);
  return 0;
}

/** Every file under the folder. The paths are written with "/", as in the list. */
function filesOf(folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name);
    return lstatSync(path).isDirectory() ? filesOf(path) : [path];
  });
}

function readList(path: string): Map<string, string> {
  if (!existsSync(path)) throw new InputError(`${path} does not exist`);
  const list = new Map<string, string>();
  for (const line of readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean)) {
    const [, sum, file] = /^([0-9a-f]{64}) [ *](.+)$/.exec(line) ?? [];
    if (sum === undefined || file === undefined) throw new InputError(`not a checksum: ${line}`);
    list.set(file, sum);
  }
  if (list.size === 0) throw new InputError(`${path} is empty`);
  if (!list.has("SKILL.md")) throw new InputError(`${path} is not the list of a skill`);
  return list;
}

function verify(listPath: string, folder: string): number {
  const list = readList(listPath);
  const root = readRoot(folder);
  const all = filesOf(root).map((path) => relative(root, path).split(sep).join("/"));
  const copy = new Set(all.filter((path) => !path.startsWith(".git/")));
  const findings: Finding[] = [];
  for (const file of [...copy].toSorted()) {
    const sum = list.get(file);
    if (sum === undefined) findings.push({ kind: "added", file, detail: "not in the release" });
    else if (lstatSync(join(root, file)).isSymbolicLink() || digest(join(root, file)) !== sum) {
      findings.push({ kind: "changed", file, detail: "differs from the release" });
    }
  }
  const missing = [...list.keys()].filter((file) => !copy.has(file));
  if (missing.includes("SKILL.md")) {
    findings.push({ kind: "missing", file: "SKILL.md", detail: "this is not a copy of the skill" });
  }
  printFindings(findings);
  if (copy.size < all.length) console.log("not compared: the .git folder at the top");
  console.log(
    `${copy.size} file(s): ${findings.length} finding(s); ${missing.length} file(s) of the release are not in the copy`,
  );
  return findings.length === 0 ? 0 : 1;
}

runScript(USAGE, (argv) => {
  if (argv.length === 0) return print(join(import.meta.dir, ".."));
  const [flag, list, copy, ...rest] = argv;
  if (flag !== "--verify" || list === undefined || copy === undefined || rest.length > 0) {
    throw new InputError("expected no argument, or --verify <list> <copy>");
  }
  return verify(list, copy);
});
