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
 *   bun scripts/check.ts [--root <folder>] [--json]
 *
 * Without --root it checks the folder above its own.
 *
 * Exit codes:
 *   0  every discovered item was checked and none has a finding
 *   1  findings, or nothing was checked
 *   2  input error (bad argument, the root does not exist, a folder that
 *      cannot be read)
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
// version. A peer dependency states a range on purpose and is left out.
// Replace `discover` and `checkItem` with the rule of the project.

const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "optionalDependencies"] as const;
/**
 * An exact version, also behind an alias, or a reference that is not a range:
 * a workspace, a catalog (its own list is checked), a file, a git commit, a
 * tarball, `$name` of an override. A branch, a tag or `#semver:` moves.
 */
const EXACT =
  /^((npm:(@[^@/]+\/)?[^@/]+@)?\d+\.\d+\.\d+(-[\w.-]+)?(\+[\w.-]+)?|(workspace|catalog|file|link):.*|(git\+|github:|https?:)[^#]+#([0-9a-f]{40}|[0-9a-f]{64})|https?:(?!.*\.git$)[^#]+|\$.+)$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An override can hold overrides of its own: one list per level. */
function overrideLists(field: string, value: unknown): (readonly [string, unknown])[] {
  if (!isRecord(value)) return [[field, value]];
  const entries = Object.entries(value);
  return [
    [field, Object.fromEntries(entries.filter(([, version]) => !isRecord(version)))],
    ...entries
      .filter(([, version]) => isRecord(version))
      .flatMap(([name, version]) => overrideLists(`${field}.${name}`, version)),
  ];
}

/** The dependency fields, the overrides, and the catalogs at the top or under `workspaces`. */
function dependencyLists(content: Record<string, unknown>): (readonly [string, unknown])[] {
  const lists: (readonly [string, unknown])[] = DEPENDENCY_FIELDS.map((field) => [
    field,
    content[field],
  ]);
  for (const field of ["overrides", "resolutions"])
    lists.push(...overrideLists(field, content[field]));
  for (const holder of [content, content["workspaces"]]) {
    if (!isRecord(holder)) continue;
    lists.push(["catalog", holder["catalog"]]);
    const named = holder["catalogs"];
    if (isRecord(named))
      for (const [name, list] of Object.entries(named)) lists.push([`catalogs.${name}`, list]);
    else lists.push(["catalogs", named]);
  }
  return lists;
}

export function checkItem(item: Item): Finding[] {
  if (!isRecord(item.content)) {
    return [
      { reason: "unreadable", item: item.name, message: `${item.name} does not hold an object` },
    ];
  }
  const findings: Finding[] = [];
  for (const [field, dependencies] of dependencyLists(item.content)) {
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

/**
 * Every package.json below the root, and pnpm-workspace.yaml, which holds the
 * catalogs of pnpm. Left out: node_modules, dot folders, links. This rule is
 * about every manifest on disk; a rule about the packages takes them from the
 * workspace list, and a declared one that is missing is an item with `null`.
 */
export function discover(root: string): Item[] {
  const items: Item[] = [];
  const walk = (dir: string): void => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries.toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const { name } = entry;
      if (name === "node_modules" || name.startsWith(".")) continue;
      const path = join(dir, name);
      if (entry.isDirectory()) walk(path);
      else if (name === "package.json" || name === "pnpm-workspace.yaml") {
        let content: unknown;
        try {
          const text = readFileSync(path, "utf8");
          content = name === "package.json" ? JSON.parse(text) : (Bun.YAML.parse(text) ?? {});
        } catch {
          content = null;
        }
        items.push({ name: relative(root, path), content });
      }
    }
  };
  walk(root);
  return items;
}

// END OF SUBJECT -----------------------------------------------------------------

/** A log is read from its start: the summary, then so many findings. */
const SHOWN = 100;

function print(report: Report, json: boolean): void {
  if (json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  // The count says what was measured, so a pass cannot claim more than happened.
  console.log(
    report.ok
      ? `ok: ${report.checked} of ${report.discovered} item(s) checked, no finding`
      : `${report.findings.length} finding(s); ${report.checked} of ${report.discovered} item(s) checked`,
  );
  for (const finding of report.findings.slice(0, SHOWN)) {
    const where = finding.item === "" ? "" : `${finding.item}: `;
    console.log(`${finding.reason.toUpperCase().padEnd(18)} ${where}${finding.message}`);
  }
  const rest = report.findings.length - SHOWN;
  if (rest > 0) console.log(`... and ${rest} more, see --json`);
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
  let root = resolve(import.meta.dir, "..");
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--json") continue;
    if (arg === "--root") {
      const value = argv[index + 1];
      if (value === undefined || value === "") return fail("--root needs a folder");
      root = value;
      index += 1;
    } else return fail(`unknown argument ${arg}`);
  }
  const path = resolve(root);
  if (!existsSync(path) || !statSync(path).isDirectory()) return fail(`${root} is not a folder`);
  let items: Item[];
  try {
    items = discover(path);
  } catch (error) {
    return fail(`${root} cannot be read: ${String(error)}`);
  }
  const report = run(items, checkItem);
  print(report, json);
  return report.ok ? 0 : 1;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
