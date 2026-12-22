#!/usr/bin/env bun
/**
 * The skeleton of a check script that guards one rule of a repository.
 *
 * Invariant of the skeleton: it cannot pass without having checked
 * something. Nothing found to check, nothing that could be read, an input
 * of an unexpected shape: each is a failure with its own reason, never an
 * empty list of findings.
 *
 * Shape to keep when replacing the SUBJECT:
 *   discover  list the items the rule applies to, from a declared source
 *   check     one item in, findings out; a pure function, tested directly
 *   report    per item, with a closed `reason` for programs and a
 *             message for people, on every exit path
 *
 *   bun check.ts [--root <folder>] [--json]
 *
 * Exit codes:
 *   0  every discovered item was checked and none has a finding
 *   1  findings, or nothing was checked
 *   2  input error (bad argument, the root does not exist)
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

/** Closed set: programs switch on it, people read the message next to it. */
export const REASONS = [
  "nothing-discovered",
  "nothing-checked",
  "unreadable",
  "rule-broken",
] as const;
export type Reason = (typeof REASONS)[number];

export interface Finding {
  readonly reason: Reason;
  /** The item the finding belongs to. Empty for a finding about the run as a whole. */
  readonly item: string;
  readonly message: string;
}

export interface Report {
  readonly ok: boolean;
  readonly discovered: number;
  readonly checked: number;
  readonly findings: readonly Finding[];
}

/** One item as the check sees it: a name for the report and its content. */
export interface Item {
  readonly name: string;
  /** `null` when the item exists and could not be read or parsed. */
  readonly content: unknown;
}

/**
 * Runs `check` over the items and builds the report. It is the part that
 * makes an empty pass impossible, so keep it as it is.
 */
export function run(items: readonly Item[], check: (item: Item) => readonly Finding[]): Report {
  const findings: Finding[] = [];
  let checked = 0;
  for (const item of items) {
    if (item.content === null) {
      // An item that cannot be read is a finding, not an item to leave out.
      findings.push({
        reason: "unreadable",
        item: item.name,
        message: `${item.name} could not be read or parsed`,
      });
      continue;
    }
    checked += 1;
    findings.push(...check(item));
  }
  if (items.length === 0) {
    findings.push({
      reason: "nothing-discovered",
      item: "",
      message: "no item was found to check. The rule guards nothing as configured",
    });
  } else if (checked === 0) {
    findings.push({
      reason: "nothing-checked",
      item: "",
      message: `${items.length} item(s) found and none could be checked`,
    });
  }
  return { ok: findings.length === 0, discovered: items.length, checked, findings };
}

// SUBJECT ----------------------------------------------------------------------
// The rule: every dependency of every package.json is pinned to an exact
// version. Replace `discover` and `checkItem` with the rule of the project.

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
/** An exact version, or a reference that is not a range (workspace, catalog, a file, a git ref). */
const EXACT =
  /^(\d+\.\d+\.\d+(-[\w.]+)?(\+[\w.]+)?|workspace:.*|catalog:.*|file:.*|link:.*|git\+.*|https?:.*)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function checkItem(item: Item): Finding[] {
  if (!isRecord(item.content)) {
    return [
      { reason: "unreadable", item: item.name, message: `${item.name} does not hold an object` },
    ];
  }
  const findings: Finding[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = item.content[field];
    if (dependencies === undefined) continue;
    if (!isRecord(dependencies)) {
      findings.push({
        reason: "unreadable",
        item: item.name,
        message: `${field} of ${item.name} is not an object`,
      });
      continue;
    }
    for (const [name, version] of Object.entries(dependencies)) {
      if (typeof version !== "string" || !EXACT.test(version)) {
        findings.push({
          reason: "rule-broken",
          item: item.name,
          message: `${field}.${name} is ${JSON.stringify(version)}. Pin the exact version`,
        });
      }
    }
  }
  return findings;
}

/** Every package.json below the root, outside node_modules and dot folders. */
export function discover(root: string): Item[] {
  const items: Item[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).toSorted()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name === "package.json") {
        let content: unknown;
        try {
          content = JSON.parse(readFileSync(path, "utf8"));
        } catch {
          content = null;
        }
        items.push({ name: relative(root, path) || "package.json", content });
      }
    }
  };
  walk(root);
  return items;
}

// END OF SUBJECT -----------------------------------------------------------------

function print(report: Report, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  for (const finding of report.findings) {
    const where = finding.item === "" ? "" : `${finding.item}: `;
    console.log(`${finding.reason.toUpperCase().padEnd(18)} ${where}${finding.message}`);
  }
  // The count says what was measured, so a pass cannot claim more than happened.
  console.log(
    report.ok
      ? `ok: ${report.checked} of ${report.discovered} item(s) checked, no finding`
      : `${report.findings.length} finding(s); ${report.checked} of ${report.discovered} item(s) checked`,
  );
}

function main(argv: readonly string[]): number {
  const json = argv.includes("--json");
  // An argument error honours the same output contract as every other exit.
  const fail = (message: string): number => {
    if (json)
      console.log(
        JSON.stringify(
          { ok: false, discovered: 0, checked: 0, findings: [], error: message },
          null,
          2,
        ),
      );
    else console.error(`input error: ${message}\nUsage: bun check.ts [--root <folder>] [--json]`);
    return 2;
  };
  if (argv.includes("--help")) {
    console.log(
      "Usage: bun check.ts [--root <folder>] [--json]\n\nExit codes: 0 no finding, 1 findings or nothing checked, 2 input error.",
    );
    return 0;
  }
  let root = ".";
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") continue;
    if (arg === "--root") {
      const value = argv[index + 1];
      if (value === undefined) return fail("--root needs a folder");
      root = value;
      index += 1;
    } else return fail(`unknown argument ${arg}`);
  }
  const path = resolve(root);
  if (!existsSync(path) || !statSync(path).isDirectory()) return fail(`${root} is not a folder`);
  const report = run(discover(path), checkItem);
  print(report, json);
  return report.ok ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
