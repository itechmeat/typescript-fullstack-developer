#!/usr/bin/env bun
/**
 * Keeps the code of a critical path and the proofs of that path together.
 *
 *   bun drift-lock.ts [--registry verification/paths.json] [--json]
 *   bun drift-lock.ts --confirm <id> [--registry ...]
 *   bun drift-lock.ts --touched <file>... [--registry ...] [--json]
 *   bun drift-lock.ts --base <git ref> [--registry ...] [--json]
 *
 * The registry (templates/formal-verification/paths.json, schema
 * assets/formal-verification/paths.schema.json) lists the critical paths
 * of a system. Each path names the code that owns it, the proofs that
 * cover it (statements, models, laws, trace replays), one end-to-end
 * journey, the command that runs all of them, and a digest of the owner
 * files taken when the proofs were last seen to pass.
 *
 * Without an option it checks the registry:
 *   broken        the registry itself is wrong: an owner pattern that
 *                 matches no file, a proof or a journey that does not
 *                 exist, two paths with one id, an empty command
 *   unconfirmed   a path has no digest yet
 *   drifted       the owner files changed since the proofs were last
 *                 confirmed. The model may no longer describe the code
 *
 * --confirm <id> runs the command of that path. Only when it passes, the
 * new digest is written into the registry. The changed digest is a line
 * in the diff, so a reviewer sees that the proofs were run against the
 * new code, and by whom.
 *
 * --touched and --base answer another question: which paths does a change
 * touch? They print the ids and the commands to run, so a change runs the
 * proofs of the paths it touches and a change that touches none stays
 * fast. --base compares with the merge base of the given ref and includes
 * uncommitted changes; it needs git.
 *
 * It fails closed: a registry with no path, a pattern that matches
 * nothing and a file that cannot be read are errors or findings, never an
 * empty pass.
 *
 * Exit codes:
 *   0  check: every path is confirmed against the current code;
 *      --confirm: the proofs passed and the digest was written;
 *      --touched, --base: the list was printed
 *   1  check: findings; --confirm: the command of the path failed
 *   2  input error (no registry, bad JSON, unknown id, bad argument, not
 *      a git repository for --base)
 *
 * Needs Bun, a shell for --confirm and git for --base. It changes nothing
 * except the registry under --confirm.
 */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage:
  bun drift-lock.ts [--registry verification/paths.json] [--json]     check every path
  bun drift-lock.ts --confirm <id>                                    run the proofs of a path, then record the digest
  bun drift-lock.ts --touched <file>...                               which paths do these files belong to
  bun drift-lock.ts --base <git ref>                                  which paths does the change against that ref touch

Exit codes: 0 confirmed or listed, 1 findings or failed proofs, 2 input error.`;

class InputError extends Error {}

interface PathEntry {
  readonly id: string;
  readonly title: string;
  readonly owners: readonly string[];
  readonly proofs: readonly string[];
  readonly journey: string;
  readonly run: string;
  readonly confirmed?: string;
}

interface Finding {
  readonly kind: "broken" | "unconfirmed" | "drifted";
  readonly id: string;
  readonly detail: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, name: string): string {
  if (typeof value !== "string" || value.trim() === "")
    throw new InputError(`${name} must be a non-empty string`);
  return value;
}

function list(value: unknown, name: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.some((item) => typeof item !== "string" || item === "")
  ) {
    throw new InputError(`${name} must be a list with at least one non-empty string`);
  }
  return value.filter((item): item is string => typeof item === "string");
}

function readRegistry(file: string): { raw: Record<string, unknown>; paths: PathEntry[] } {
  if (!existsSync(file)) throw new InputError(`the registry ${file} does not exist`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(
      `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(raw) || !Array.isArray(raw["paths"]))
    throw new InputError(`${file} must hold an object with a "paths" list`);
  if (raw["paths"].length === 0)
    throw new InputError(`${file} lists no path. A registry with nothing in it guards nothing`);
  const paths = raw["paths"].map((entry, index): PathEntry => {
    if (!isRecord(entry)) throw new InputError(`paths[${index}] must be an object`);
    const id = text(entry["id"], `paths[${index}].id`);
    const confirmed = entry["confirmed"];
    if (confirmed !== undefined && typeof confirmed !== "string")
      throw new InputError(`paths "${id}": "confirmed" must be a string`);
    return {
      id,
      title: text(entry["title"], `paths "${id}".title`),
      owners: list(entry["owners"], `paths "${id}".owners`),
      proofs: list(entry["proofs"], `paths "${id}".proofs`),
      journey: text(entry["journey"], `paths "${id}".journey`),
      run: text(entry["run"], `paths "${id}".run`),
      ...(confirmed === undefined || confirmed === "" ? {} : { confirmed }),
    };
  });
  return { raw, paths };
}

/** `**` crosses folders, `*` stays inside one name. A pattern without a star also covers everything below it. */
function globToRegExp(pattern: string): RegExp {
  const clean = pattern.replace(/^\.\//, "").replace(/\/+$/, "");
  let source = "";
  for (let index = 0; index < clean.length; index += 1) {
    const char = clean.charAt(index);
    if (char === "*" && clean[index + 1] === "*") {
      source += ".*";
      index += clean[index + 2] === "/" ? 2 : 1;
    } else if (char === "*") source += "[^/]*";
    else source += char.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${source}(?:/.*)?$`);
}

function walk(root: string, dir: string, into: string[]): void {
  for (const name of readdirSync(dir).toSorted()) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(root, path, into);
    else into.push(relative(root, path).split("\\").join("/"));
  }
}

/** One digest over the names and contents of the files, in a fixed order. */
function digestOf(root: string, files: readonly string[]): string {
  const hash = createHash("sha256");
  for (const file of files.toSorted()) {
    hash.update(file);
    hash.update("\0");
    hash.update(readFileSync(join(root, file)));
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}

interface Resolved {
  readonly entry: PathEntry;
  readonly ownerFiles: readonly string[];
  readonly problems: readonly string[];
}

function resolveEntries(
  root: string,
  paths: readonly PathEntry[],
  allFiles: readonly string[],
): Resolved[] {
  const seen = new Set<string>();
  return paths.map((entry) => {
    const problems: string[] = [];
    if (seen.has(entry.id)) problems.push(`the id "${entry.id}" is used twice`);
    seen.add(entry.id);
    const ownerFiles = new Set<string>();
    for (const pattern of entry.owners) {
      const matcher = globToRegExp(pattern);
      const matched = allFiles.filter((file) => matcher.test(file));
      if (matched.length === 0) problems.push(`the owner pattern ${pattern} matches no file`);
      for (const file of matched) ownerFiles.add(file);
    }
    for (const proof of [...entry.proofs, entry.journey]) {
      if (!existsSync(join(root, proof))) problems.push(`${proof} does not exist`);
      // A proof that is also an owner would change the digest whenever the proof is improved.
      ownerFiles.delete(proof);
    }
    return { entry, ownerFiles: [...ownerFiles].toSorted(), problems };
  });
}

function changedAgainst(root: string, base: string): string[] {
  const git = (args: readonly string[]): { ok: boolean; out: string } => {
    const run = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    return { ok: run.status === 0, out: run.stdout ?? "" };
  };
  if (!git(["rev-parse", "--is-inside-work-tree"]).ok)
    throw new InputError(`${root} is not inside a git repository`);
  if (!git(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]).ok)
    throw new InputError(`the ref ${base} does not resolve to a commit`);
  const mergeBase = git(["merge-base", base, "HEAD"]);
  if (!mergeBase.ok) throw new InputError(`no merge base between ${base} and HEAD`);
  const top = git(["rev-parse", "--show-toplevel"]).out.trim();
  const names = new Set<string>();
  for (const args of [
    ["diff", "--name-only", "--no-renames", mergeBase.out.trim()],
    ["ls-files", "--others", "--exclude-standard"],
  ]) {
    const result = git(args);
    if (!result.ok) throw new InputError(`git ${args.join(" ")} failed`);
    for (const line of result.out.split("\n")) {
      if (line.trim() === "") continue;
      // `git diff` prints paths from the top of the repository, `ls-files` from the current folder.
      const absolute = args[0] === "diff" ? join(top, line) : join(root, line);
      names.add(relative(root, absolute).split("\\").join("/"));
    }
  }
  return [...names].filter((name) => !name.startsWith("..")).toSorted();
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let registryPath = "verification/paths.json";
  let json = false;
  let confirm: string | undefined;
  let base: string | undefined;
  let touched: string[] | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === undefined) break;
    const value = argv[index + 1];
    if (arg === "--json") json = true;
    else if (arg === "--registry" || arg === "--confirm" || arg === "--base") {
      if (value === undefined || value.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      if (arg === "--registry") registryPath = value;
      else if (arg === "--confirm") confirm = value;
      else base = value;
      index += 1;
    } else if (arg === "--touched") {
      touched = [];
      for (
        let next = argv[index + 1];
        next !== undefined && !next.startsWith("--");
        next = argv[index + 1]
      ) {
        touched.push(next);
        index += 1;
      }
      if (touched.length === 0) throw new InputError("--touched needs at least one file");
    } else throw new InputError(`unknown argument ${arg}`);
  }
  if ([confirm, base, touched].filter((mode) => mode !== undefined).length > 1) {
    throw new InputError("use one of --confirm, --touched and --base");
  }

  const registryFile = resolve(registryPath);
  const { raw, paths } = readRegistry(registryFile);
  // The registry sits in verification/ by convention; paths in it are relative to the folder above.
  const root = resolve(dirname(registryFile), typeof raw["root"] === "string" ? raw["root"] : "..");
  if (!existsSync(root)) throw new InputError(`the root ${root} does not exist`);
  const allFiles: string[] = [];
  walk(root, root, allFiles);
  const resolved = resolveEntries(root, paths, allFiles);

  // Which paths does a set of files touch?
  const files =
    touched !== undefined
      ? touched.map((file) => relative(root, resolve(file)).split("\\").join("/"))
      : base !== undefined
        ? changedAgainst(root, base)
        : undefined;
  if (files !== undefined) {
    const hit = resolved.filter(({ entry, ownerFiles }) => {
      const proofFiles = new Set([...entry.proofs, entry.journey]);
      return files.some((file) => ownerFiles.includes(file) || proofFiles.has(file));
    });
    const registryChanged = files.includes(relative(root, registryFile).split("\\").join("/"));
    // A change to the registry itself may have re-scoped every path, so every path runs.
    const selected = registryChanged ? resolved : hit;
    if (json) {
      console.log(
        JSON.stringify(
          {
            files: files.length,
            registryChanged,
            touched: selected.map(({ entry }) => ({ id: entry.id, run: entry.run })),
          },
          null,
          2,
        ),
      );
    } else {
      console.log(
        `${files.length} changed file(s)${registryChanged ? ", the registry among them: every path is selected" : ""}`,
      );
      if (selected.length === 0) console.log("no critical path is touched");
      for (const { entry } of selected) console.log(`${entry.id}\t${entry.run}`);
    }
    return 0;
  }

  if (confirm !== undefined) {
    const target = resolved.find(({ entry }) => entry.id === confirm);
    if (target === undefined)
      throw new InputError(
        `no path with the id "${confirm}". Known: ${paths.map((entry) => entry.id).join(", ")}`,
      );
    if (target.problems.length > 0)
      throw new InputError(`the path "${confirm}" is broken: ${target.problems.join("; ")}`);
    console.error(`running the proofs of "${confirm}": ${target.entry.run}`);
    const run = spawnSync("sh", ["-c", target.entry.run], { cwd: root, stdio: ["ignore", 2, 2] });
    if (run.status !== 0) {
      console.log(
        `the proofs of "${confirm}" did not pass (exit ${run.status ?? "signal"}). The digest was not changed`,
      );
      return 1;
    }
    const digest = digestOf(root, target.ownerFiles);
    const rawPaths = raw["paths"];
    const rawEntry: unknown = Array.isArray(rawPaths)
      ? rawPaths.find((entry: unknown) => isRecord(entry) && entry["id"] === confirm)
      : undefined;
    // readRegistry checked every entry of "paths", and target was found by this id.
    if (!isRecord(rawEntry)) throw new InputError(`no path with the id "${confirm}"`);
    rawEntry["confirmed"] = digest;
    writeFileSync(registryFile, `${JSON.stringify(raw, null, 2)}\n`);
    console.log(`confirmed "${confirm}": ${target.ownerFiles.length} owner file(s), ${digest}`);
    return 0;
  }

  const findings: Finding[] = [];
  for (const { entry, ownerFiles, problems } of resolved) {
    for (const problem of problems)
      findings.push({ kind: "broken", id: entry.id, detail: problem });
    if (problems.length > 0) continue;
    if (entry.confirmed === undefined) {
      findings.push({
        kind: "unconfirmed",
        id: entry.id,
        detail: `no digest yet. Run: bun drift-lock.ts --confirm ${entry.id}`,
      });
    } else if (entry.confirmed !== digestOf(root, ownerFiles)) {
      findings.push({
        kind: "drifted",
        id: entry.id,
        detail: `the owner files changed since the proofs were confirmed. Update the proofs if the behaviour changed, then run: bun drift-lock.ts --confirm ${entry.id}`,
      });
    }
  }

  const ownerCount = resolved.reduce((sum, { ownerFiles }) => sum + ownerFiles.length, 0);
  if (json)
    console.log(JSON.stringify({ paths: paths.length, ownerFiles: ownerCount, findings }, null, 2));
  else {
    for (const finding of findings)
      console.log(`${finding.kind.toUpperCase().padEnd(12)} ${finding.id}: ${finding.detail}`);
    console.log(
      findings.length === 0
        ? `ok: ${paths.length} path(s), ${ownerCount} owner file(s), every digest matches`
        : `${findings.length} finding(s) in ${paths.length} path(s)`,
    );
  }
  return findings.length === 0 ? 0 : 1;
}

try {
  process.exit(main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
