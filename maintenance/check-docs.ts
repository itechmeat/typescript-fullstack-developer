#!/usr/bin/env bun
/**
 * For maintainers of the skill: compares what README.md, CHANGELOG.md and
 * the other documents of the repository say with what is in it.
 *
 *   bun maintenance/check-docs.ts [--root <skill>] [--since <tag>]
 *
 * It reports:
 *   topic      the table of README.md lacks a topic, or names one that is gone
 *   count      README.md states another number of topics ("21 sides")
 *   version    the newest entry of CHANGELOG.md is not metadata.version of
 *              SKILL.md, has no date, or the versions do not go down
 *   changelog  a group of the newest entry is empty, stands twice, or has a
 *              name that Keep a Changelog does not know; or there is no group
 *   path       a document names a file of the repository that does not exist
 *   layout     CONTRIBUTING.md does not name a program of maintenance/
 *   untold     with --since: a topic or a program (a .ts file with a "#!" line)
 *              came after that tag, and
 *              the newest entry of CHANGELOG.md does not name it
 *
 * It cannot see whether a sentence is true. That is read, not run.
 *
 * Exit codes:
 *   0  the documents agree with the repository
 *   1  at least one difference; each is printed
 *   2  input error: a document or the topics are missing, an unknown tag
 *
 * Needs only Bun, and git with --since. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  InputError,
  printFindings,
  readArgs,
  readRoot,
  runScript,
} from "../scripts/architecture/source.ts";
import type { Finding } from "../scripts/architecture/source.ts";

const USAGE = `Usage: bun maintenance/check-docs.ts [--root <skill>] [--since <tag>]

Compares README.md, CHANGELOG.md and the other documents with the repository.
--since <tag> also asks that the changelog names what was added after the tag.

Exit codes: 0 they agree, 1 at least one difference, 2 input error.`;

const DOCUMENTS = [
  "README.md",
  "CONTRIBUTING.md",
  "AGENTS.md",
  "SECURITY.md",
  "MAINTAINERS.md",
] as const;
const GROUPS = ["Added", "Changed", "Deprecated", "Removed", "Fixed", "Security"];
const FOLDER = "references|templates|scripts|assets|evals|tests|maintenance|\\.github";
/** A path in a code span, a link or a command. A placeholder such as <topic> ends the match. */
const PATH = new RegExp(`(?<![\\w/.<>-])(?:${FOLDER})/[\\w./*<-]*`, "gu");

interface Entry {
  readonly version: string;
  readonly date: string;
  readonly body: string;
}

function read(root: string, name: string): string {
  const path = join(root, name);
  if (!existsSync(path)) throw new InputError(`${name} is missing`);
  return readFileSync(path, "utf8");
}

function entriesOf(changelog: string): Entry[] {
  return changelog
    .split(/^## /mu)
    .slice(1)
    .map((part) => {
      const end = part.indexOf("\n");
      const title = end === -1 ? part : part.slice(0, end);
      const [, version = "", date = ""] = /^\[([^\]]+)\](?: - (.*))?$/u.exec(title.trim()) ?? [];
      return { version, date, body: end === -1 ? "" : part.slice(end) };
    });
}

function isLower(version: string, than: string): boolean {
  const [left, right] = [version, than].map((text) => text.split(".").map(Number));
  for (const [index, part] of (left ?? []).entries()) {
    const other = right?.[index] ?? 0;
    if (part !== other) return part < other;
  }
  return false;
}

function checkReadme(readme: string, topics: readonly string[]): Finding[] {
  const file = "README.md";
  const table = /^## Topics\n([\s\S]*?)(?=^## |(?![\s\S]))/mu.exec(readme)?.[1] ?? "";
  const rows = [...table.matchAll(/^\| `([^`]+)` \|/gmu)].map((match) => match[1] ?? "");
  const findings: Finding[] = [];
  for (const topic of topics) {
    if (!rows.includes(topic)) findings.push({ kind: "topic", file, detail: `no row: ${topic}` });
  }
  for (const [index, row] of rows.entries()) {
    if (!topics.includes(row)) findings.push({ kind: "topic", file, detail: `is gone: ${row}` });
    if (rows.indexOf(row) !== index) {
      findings.push({ kind: "topic", file, detail: `stands twice: ${row}` });
    }
  }
  for (const [text, number] of readme.matchAll(/\b(\d+)\s+(?:sides|topics)\b/gu)) {
    if (Number(number) !== topics.length) {
      findings.push({ kind: "count", file, detail: `"${text}", there are ${topics.length}` });
    }
  }
  return findings;
}

function checkChangelog(entries: readonly Entry[], version: string): Finding[] {
  const file = "CHANGELOG.md";
  const findings: Finding[] = [];
  const newest = entries[0];
  if (newest?.version !== version) {
    const detail = `the newest entry is ${newest?.version ?? "missing"}, SKILL.md has ${version}`;
    findings.push({ kind: "version", file, detail });
  }
  for (const [index, entry] of entries.entries()) {
    if (!/^\d+\.\d+\.\d+$/u.test(entry.version) || !/^\d{4}-\d{2}-\d{2}$/u.test(entry.date)) {
      const detail = `entry ${index + 1} is not "[x.y.z] - YYYY-MM-DD"`;
      findings.push({ kind: "version", file, detail });
    }
    const above = entries[index - 1];
    if (above !== undefined && !isLower(entry.version, above.version)) {
      const detail = `${entry.version} stands below ${above.version}`;
      findings.push({ kind: "version", file, detail });
    }
  }
  const groups = (newest?.body ?? "").split(/^### /mu).slice(1);
  if (groups.length === 0) {
    findings.push({ kind: "changelog", file, detail: "the newest entry has no group" });
  }
  const seen = new Set<string>();
  for (const group of groups) {
    const [title = "", ...lines] = group.split("\n");
    const name = title.trim();
    if (!GROUPS.includes(name)) {
      findings.push({ kind: "changelog", file, detail: `unknown group: ${name}` });
    }
    if (seen.has(name)) findings.push({ kind: "changelog", file, detail: `twice: ${name}` });
    seen.add(name);
    if (!lines.some((line) => /^- \S/u.test(line))) {
      findings.push({ kind: "changelog", file, detail: `empty group: ${name}` });
    }
  }
  return findings;
}

function checkPaths(root: string, file: string, text: string): Finding[] {
  const findings: Finding[] = [];
  for (const [match] of text.matchAll(PATH)) {
    // "scripts/<topic>/" and "tests/*.ts" speak about many files.
    if (/[<*]/u.test(match)) continue;
    const path = match.replace(/[.]+$/u, "");
    if (!existsSync(join(root, path))) findings.push({ kind: "path", file, detail: path });
  }
  return findings;
}

/** The topics and the TypeScript files of scripts/ and maintenance/ among a list of paths. */
function named(paths: readonly string[]): Set<string> {
  const names = new Set<string>();
  for (const path of paths) {
    const topic = /^references\/([^/]+)\//u.exec(path)?.[1];
    if (topic !== undefined) names.add(topic);
    if (/^(?:scripts|maintenance)\/.*\.ts$/u.test(path)) names.add(path);
  }
  return names;
}

function filesAt(root: string, tag: string): string[] {
  const run = Bun.spawnSync(["git", "ls-tree", "-r", "--name-only", "--end-of-options", tag], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (run.exitCode !== 0) throw new InputError(`git: ${run.stderr.toString().trim()}`);
  return run.stdout.toString().split("\n").filter(Boolean);
}

function checkSince(root: string, tag: string, newest: string): Finding[] {
  const before = named(filesAt(root, tag));
  const now = ["references", "scripts", "maintenance"].flatMap((folder) =>
    readdirSync(join(root, folder), { recursive: true, encoding: "utf8" }).map(
      (name) => `${folder}/${name}`,
    ),
  );
  const isModule = (name: string) =>
    name.endsWith(".ts") && !readFileSync(join(root, name), "utf8").startsWith("#!");
  return [...named(now)]
    .filter((name) => !before.has(name) && !newest.includes(`\`${name}\``) && !isModule(name))
    .toSorted()
    .map((name) => ({ kind: "untold", file: "CHANGELOG.md", detail: `new since ${tag}: ${name}` }));
}

function main(argv: readonly string[]): number {
  const args = readArgs(argv, ["--root", "--since"], []);
  const root = readRoot(args.value("--root") ?? join(import.meta.dir, ".."));
  const since = args.value("--since");
  const head = /^---\n([\s\S]*?)\n---$/mu.exec(read(root, "SKILL.md"))?.[1] ?? "";
  const metadata = /^metadata:\n((?:[ ].*\n?)*)/mu.exec(head)?.[1] ?? "";
  const version = /^ +version: "?([^"\s]+)"?$/mu.exec(metadata)?.[1];
  if (version === undefined) throw new InputError("SKILL.md has no metadata.version");
  const topics = existsSync(join(root, "references"))
    ? readdirSync(join(root, "references"), { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];
  if (topics.length === 0) throw new InputError("references/ holds no topic");

  const documents = DOCUMENTS.map((name) => ({ name, text: read(root, name) }));
  const entries = entriesOf(read(root, "CHANGELOG.md"));
  const newest = entries[0]?.body ?? "";
  const findings = [
    ...checkReadme(read(root, "README.md"), topics),
    ...checkChangelog(entries, version),
    ...documents.flatMap(({ name, text }) => checkPaths(root, name, text)),
    // An older entry may name a file that is gone by now.
    ...checkPaths(root, "CHANGELOG.md", newest),
  ];
  const layout = read(root, "CONTRIBUTING.md");
  const programs = existsSync(join(root, "maintenance"))
    ? readdirSync(join(root, "maintenance")).toSorted()
    : [];
  for (const name of programs) {
    if (!layout.includes(`maintenance/${name}`)) {
      findings.push({ kind: "layout", file: "CONTRIBUTING.md", detail: `maintenance/${name}` });
    }
  }
  if (since !== undefined) findings.push(...checkSince(root, since, newest));
  printFindings(findings);
  if (findings.length === 0) {
    console.log(`ok: ${topics.length} topic(s), version ${version}, the documents agree`);
  }
  return findings.length === 0 ? 0 : 1;
}

runScript(USAGE, main);
