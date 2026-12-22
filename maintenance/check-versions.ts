#!/usr/bin/env bun
/**
 * For maintainers of the skill: compares the tool versions the skill was
 * checked against with the newest releases, and finds places in the skill
 * that state another version of a tool than the list does.
 *
 *   bun maintenance/check-versions.ts [--offline] [--json] [--tool <name>]
 *
 * The list is maintenance/tools.json. For each tool with a package the
 * script asks the npm registry for the newest release and reports:
 *
 *   newer         a newer release exists. The topics of the tool are
 *                 listed: their facts were checked against the older one
 *   inconsistent  a reference or a template states a version of the tool
 *                 that differs from the list (found by the names or the
 *                 package of the tool followed by a three-part version, and by its
 *                 package name in a dependency list)
 *   unknown       the registry could not be asked for this tool
 *   broken        the list itself is wrong: a topic that does not exist,
 *                 a version that is not a version, an entry of
 *                 otherVersions that matches nothing or has no reason
 *
 * --offline  do not ask the registry; only check the list and the
 *            consistency of the skill with it.
 * --tool     limit the run to one tool, by its name or package.
 *
 * It fails closed: a list with no tool, a tool whose release could not be
 * read (without --offline) and a topic that does not exist are findings
 * or errors, never a silent pass.
 *
 * Exit codes:
 *   0  every tool is at its newest release and the skill states no other
 *      version
 *   1  at least one finding of the kinds newer, inconsistent or broken
 *   2  input error, or the registry could not be reached for some tool
 *
 * Needs Bun and, without --offline, network access. It changes nothing.
 * After an upgrade of a tool: re-run the templates and scripts of the
 * listed topics against the new version, fix the references, then edit
 * the version and the date in maintenance/tools.json by hand.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun maintenance/check-versions.ts [--offline] [--json] [--tool <name>]

Compares maintenance/tools.json with the newest releases and with the versions stated in the skill.

Exit codes: 0 current and consistent, 1 findings, 2 input error or registry unreachable.`;

class InputError extends Error {}

interface Tool {
  readonly name: string;
  readonly package: string;
  readonly version: string;
  readonly names: readonly string[];
  readonly topics: readonly string[];
  readonly docs: string;
  /** Places that state another version on purpose: an example, a range, the release that changed a behaviour. */
  readonly otherVersions?: readonly {
    readonly path: string;
    readonly version: string;
    readonly why: string;
  }[];
}

interface Finding {
  readonly kind: "newer" | "inconsistent" | "unknown" | "broken";
  readonly tool: string;
  readonly detail: string;
  readonly topics?: readonly string[];
}

const ROOT = resolve(import.meta.dir, "..");
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.]+)?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    items.push(item);
  }
  return items;
}

function nonEmptyString(entry: Record<string, unknown>, key: string, index: number): string {
  const value = entry[key];
  if (typeof value !== "string" || value === "")
    throw new InputError(`tools[${index}].${key} must be a non-empty string`);
  return value;
}

type OtherVersion = NonNullable<Tool["otherVersions"]>[number];

/**
 * An entry with a wrong field is a broken entry of the list, not an input
 * error: a path or a version that is no string is kept as its text (it then
 * matches nothing and is reported), a reason that is no string becomes ""
 * (reported as missing). Only a list that is no list, or an empty entry, is
 * an input error.
 */
function readOtherVersions(value: unknown, index: number): OtherVersion[] | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) throw new InputError(`tools[${index}].otherVersions must be a list`);
  return value.map((item: unknown, position): OtherVersion => {
    if (item === undefined || item === null)
      throw new InputError(`tools[${index}].otherVersions[${position}] must be an object`);
    const fields: Record<string, unknown> = isRecord(item) ? item : {};
    const { path, version, why } = fields;
    return {
      path: typeof path === "string" ? path : String(path),
      version: typeof version === "string" ? version : String(version),
      why: typeof why === "string" ? why : "",
    };
  });
}

function readTools(): Tool[] {
  const file = join(ROOT, "maintenance", "tools.json");
  if (!existsSync(file)) throw new InputError(`${file} does not exist`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new InputError(
      `${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!isRecord(raw) || !Array.isArray(raw["tools"]) || raw["tools"].length === 0) {
    throw new InputError(`${file} must hold a non-empty "tools" list`);
  }
  return raw["tools"].map((entry: unknown, index): Tool => {
    if (!isRecord(entry)) throw new InputError(`tools[${index}] must be an object`);
    const name = nonEmptyString(entry, "name", index);
    const pkg = nonEmptyString(entry, "package", index);
    const version = nonEmptyString(entry, "version", index);
    const docs = nonEmptyString(entry, "docs", index);
    const names = stringList(entry["names"]);
    if (names === undefined)
      throw new InputError(`tools[${index}].names must be a non-empty list of strings`);
    const topics = stringList(entry["topics"]);
    if (topics === undefined)
      throw new InputError(`tools[${index}].topics must be a non-empty list of strings`);
    const otherVersions = readOtherVersions(entry["otherVersions"], index);
    return {
      name,
      package: pkg,
      version,
      names,
      topics,
      docs,
      ...(otherVersions === undefined ? {} : { otherVersions }),
    };
  });
}

function versionParts(version: string): number[] {
  return (version.split(/[-+]/)[0] ?? "").split(".").map(Number);
}

function compare(a: string, b: string): number {
  const [x, y] = [versionParts(a), versionParts(b)];
  for (let index = 0; index < 3; index += 1) {
    const difference = (x[index] ?? 0) - (y[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

async function newest(pkg: string): Promise<string | undefined> {
  try {
    const response = await fetch(`https://registry.npmjs.org/${pkg.replace("/", "%2F")}/latest`, {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: "application/json" },
    });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    return isRecord(body) && typeof body["version"] === "string" ? body["version"] : undefined;
  } catch {
    return undefined;
  }
}

function textFiles(dir: string, into: string[]): void {
  if (!existsSync(dir)) return;
  for (const name of readdirSync(dir).toSorted()) {
    if (name.startsWith(".") || name === "node_modules") continue;
    const path = join(dir, name);
    if (statSync(path).isDirectory()) textFiles(path, into);
    else if (/\.(md|json|ts|tsx|toml|yml|yaml|css|html)$/.test(name) || !name.includes("."))
      into.push(path);
  }
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Places where the skill states a three-part version of the tool that is not the listed one. */
function mismatches(tool: Tool, files: readonly string[]): string[] {
  const named = new RegExp(
    `(?<![\\w@/-])(?:${[...tool.names, tool.package].map(escape).join("|")})\\s+v?(\\d+\\.\\d+\\.\\d+)(?![\\w.])`,
    "g",
  );
  const dependency = new RegExp(
    `"${escape(tool.package)}"\\s*:\\s*"[~^]?(\\d+\\.\\d+\\.\\d+)[^"]*"`,
    "g",
  );
  const pinned = new RegExp(
    `(?<![\\w@/-])${escape(tool.package)}@(\\d+\\.\\d+\\.\\d+)(?![\\w.])`,
    "g",
  );
  const found: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const pattern of [named, dependency, pinned]) {
      for (const match of text.matchAll(pattern)) {
        const stated = match[1];
        if (stated === undefined) continue;
        if (compare(stated, tool.version) === 0) continue;
        const line = text.slice(0, match.index).split("\n").length;
        found.push(`${relative(ROOT, file)}:${line} states ${stated}`);
      }
    }
  }
  return found;
}

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let offline = false;
  let json = false;
  let only: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--offline") offline = true;
    else if (arg === "--json") json = true;
    else if (arg === "--tool") {
      only = argv[index + 1];
      if (only === undefined) throw new InputError("--tool needs a name");
      index += 1;
    } else throw new InputError(`unknown argument ${arg}`);
  }

  let tools = readTools();
  if (only !== undefined) {
    const wanted = only.toLowerCase();
    tools = tools.filter(
      (tool) => tool.name.toLowerCase() === wanted || tool.package.toLowerCase() === wanted,
    );
    if (tools.length === 0) throw new InputError(`no tool named ${only} in the list`);
  }

  const topics = new Set(
    readdirSync(join(ROOT, "references")).filter((name) =>
      statSync(join(ROOT, "references", name)).isDirectory(),
    ),
  );
  const files: string[] = [];
  for (const folder of ["references", "templates", "assets", "scripts"])
    textFiles(join(ROOT, folder), files);
  if (files.length === 0) throw new InputError("the skill has no file to compare with");

  const latest = offline ? [] : await Promise.all(tools.map((tool) => newest(tool.package)));
  const findings: Finding[] = [];
  const rows: { tool: string; listed: string; newest: string }[] = [];

  for (const [index, tool] of tools.entries()) {
    if (!VERSION.test(tool.version))
      findings.push({
        kind: "broken",
        tool: tool.name,
        detail: `"${tool.version}" is not a three-part version`,
      });
    for (const topic of tool.topics) {
      if (!topics.has(topic))
        findings.push({
          kind: "broken",
          tool: tool.name,
          detail: `the topic ${topic} does not exist`,
        });
    }
    const released = latest[index];
    rows.push({ tool: tool.name, listed: tool.version, newest: offline ? "-" : (released ?? "?") });
    if (!offline) {
      if (released === undefined)
        findings.push({
          kind: "unknown",
          tool: tool.name,
          detail: `the registry gave no release for ${tool.package}`,
        });
      else if (VERSION.test(tool.version) && compare(released, tool.version) > 0) {
        findings.push({
          kind: "newer",
          tool: tool.name,
          detail: `${tool.package} ${released} is out, the skill was checked against ${tool.version}. Release notes: ${tool.docs}`,
          topics: tool.topics,
        });
      }
    }
    const allowed = tool.otherVersions ?? [];
    const used = new Set<number>();
    for (const place of mismatches(tool, files)) {
      const allowedAt = allowed.findIndex(
        (entry) => place.startsWith(`${entry.path}:`) && place.endsWith(` states ${entry.version}`),
      );
      if (allowedAt >= 0) used.add(allowedAt);
      else
        findings.push({
          kind: "inconsistent",
          tool: tool.name,
          detail: `${place}, the list says ${tool.version}`,
        });
    }
    for (const [position, entry] of allowed.entries()) {
      if (entry.why.trim().length < 10) {
        findings.push({
          kind: "broken",
          tool: tool.name,
          detail: `otherVersions ${entry.path} ${entry.version} needs a reason`,
        });
      } else if (!used.has(position)) {
        findings.push({
          kind: "broken",
          tool: tool.name,
          detail: `otherVersions ${entry.path} ${entry.version} matches nothing any more. Remove the entry`,
        });
      }
    }
  }

  const unknown = findings.filter((finding) => finding.kind === "unknown").length;
  const real = findings.length - unknown;
  if (json) console.log(JSON.stringify({ tools: rows, findings }, null, 2));
  else {
    for (const row of rows)
      console.log(`${row.tool.padEnd(34)} ${row.listed.padEnd(12)} ${row.newest}`);
    console.log("");
    for (const finding of findings) {
      console.log(`${finding.kind.toUpperCase().padEnd(13)} ${finding.tool}: ${finding.detail}`);
      if (finding.topics !== undefined)
        console.log(`              revisit the topics: ${finding.topics.join(", ")}`);
    }
    console.log(
      findings.length === 0
        ? `ok: ${rows.length} tool(s)${offline ? " (offline: the registry was not asked)" : " at their newest release"}, ${files.length} file(s) of the skill state no other version`
        : `${real} finding(s), ${unknown} tool(s) the registry did not answer for`,
    );
  }
  if (real > 0) return 1;
  return unknown > 0 ? 2 : 0;
}

try {
  process.exit(await main());
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
