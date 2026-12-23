#!/usr/bin/env bun
/**
 * For maintainers of the skill: compares the tool versions the skill was
 * checked against with the newest releases, and finds places in the skill
 * that state another version of a tool than the list does.
 *
 *   bun maintenance/check-versions.ts [--offline] [--json] [--tool <name>]
 *
 * The list is maintenance/tools.json. For each tool the script asks its
 * source for the newest release: the npm registry, nodejs.org for the
 * newest LTS release of Node.js (`source: node-lts`), GitHub for an action
 * of a workflow (`source: github`). `companions` are packages released
 * together with the tool under the same version. It reports:
 *
 *   newer         a newer release exists. The topics of the tool are
 *                 listed: their facts were checked against the older one
 *   inconsistent  a reference or a template states a version of the tool
 *                 that differs from the list (found by the names or the
 *                 package of the tool followed by a three-part version, and by its
 *                 package name in a dependency list)
 *   unlisted      a template or a reference installs, pins or imports a
 *                 package, or a workflow uses an action, that the list
 *                 does not have: nobody would see its next release
 *   untold        a topic installs, pins or imports a tool whose entry does not
 *                 name the topic: the next upgrade would pass it by
 *   unknown       the source could not be asked for this tool
 *   broken        the list itself is wrong: a topic that does not exist,
 *                 a version that is not a version, an entry of
 *                 otherVersions that matches nothing or has no reason
 *
 * A tool with `within: "<package>"` comes as a dependency of that package: its newest
 * release is the newest one in the range that the listed version of the package
 * asks for, because a project cannot get another.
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
 *   1  at least one finding of the kinds newer, inconsistent, unlisted,
 *      untold or broken
 *   2  input error, or the registry could not be reached for some tool
 *
 * Needs Bun and, without --offline, network access. GITHUB_TOKEN is used
 * for GitHub when it is set. It changes nothing.
 * After an upgrade of a tool: re-run the templates and scripts of the
 * listed topics against the new version, fix the references, then edit
 * the version and the date in maintenance/tools.json by hand.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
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
  readonly source: Source;
  /** Packages released together with this one, under the same version. */
  readonly companions: readonly string[];
  /** The listed package that brings this one and decides which release a project gets. */
  readonly within?: string;
  /** Places that state another version on purpose: an example, a range, the release that changed a behaviour. */
  readonly otherVersions?: readonly {
    readonly path: string;
    readonly version: string;
    readonly why: string;
  }[];
}

type Source = "npm" | "node-lts" | "github";

interface Finding {
  readonly kind: "newer" | "inconsistent" | "unlisted" | "untold" | "unknown" | "broken";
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
    const source = entry["source"] ?? "npm";
    if (source !== "npm" && source !== "node-lts" && source !== "github")
      throw new InputError(`tools[${index}].source must be npm, node-lts or github`);
    const companions = entry["companions"] === undefined ? [] : stringList(entry["companions"]);
    if (companions === undefined)
      throw new InputError(`tools[${index}].companions must be a non-empty list of strings`);
    const otherVersions = readOtherVersions(entry["otherVersions"], index);
    const within =
      entry["within"] === undefined ? undefined : nonEmptyString(entry, "within", index);
    return {
      name,
      package: pkg,
      version,
      names,
      topics,
      docs,
      source,
      companions,
      ...(otherVersions === undefined ? {} : { otherVersions }),
      ...(within === undefined ? {} : { within }),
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

async function fetchJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(20_000),
      headers: { accept: "application/json", ...headers },
    });
    return response.ok ? await response.json() : undefined;
  } catch {
    return undefined;
  }
}

function registryUrl(name: string): string {
  return `https://registry.npmjs.org/${name.replace("/", "%2F")}`;
}

/** The newest release of a package, an action or the LTS line of Node.js. */
async function newest(name: string, source: Source): Promise<string | undefined> {
  if (source === "node-lts") {
    const releases = await fetchJson("https://nodejs.org/dist/index.json");
    if (!Array.isArray(releases)) return undefined;
    const versions = releases
      .filter(isRecord)
      .filter((release) => typeof release["lts"] === "string")
      .map((release) => String(release["version"]).replace(/^v/, ""));
    return versions.toSorted(compare).at(-1);
  }
  if (source === "github") {
    const token = process.env["GITHUB_TOKEN"];
    const body = await fetchJson(
      `https://api.github.com/repos/${name}/releases/latest`,
      token === undefined || token === "" ? {} : { authorization: `Bearer ${token}` },
    );
    const tag = isRecord(body) ? body["tag_name"] : undefined;
    return typeof tag === "string" ? tag.replace(/^v/, "") : undefined;
  }
  const body = await fetchJson(`${registryUrl(name)}/latest`);
  return isRecord(body) && typeof body["version"] === "string" ? body["version"] : undefined;
}

/** The newest release of a package that the given release of its owner accepts. */
async function newestWithin(name: string, owner: Tool | undefined): Promise<string | undefined> {
  if (owner === undefined) return undefined;
  const [parent, own] = await Promise.all([
    fetchJson(`${registryUrl(owner.package)}/${owner.version}`),
    fetchJson(registryUrl(name)),
  ]);
  const dependencies = isRecord(parent) ? parent["dependencies"] : undefined;
  const range = isRecord(dependencies) ? dependencies[name] : undefined;
  const versions = isRecord(own) ? own["versions"] : undefined;
  if (typeof range !== "string" || !isRecord(versions)) return undefined;
  return Object.keys(versions)
    .filter((version) => Bun.semver.satisfies(version, range))
    .toSorted(compare)
    .at(-1);
}

const PACKAGE = String.raw`(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*`;
/** Runtime modules and names a bundler serves: nothing to install. */
const BUILT_IN = new Set<string>([...builtinModules, "bun", "virtual"]);
/** The scope of the packages that live inside the workspace template. */
const LOCAL_SCOPE = "@app/";

/** The packages that a package.json, a template of one or a fragment of one installs. */
function dependenciesOf(value: unknown): string[] {
  if (!isRecord(value)) return [];
  const found: string[] = [];
  for (const [key, inner] of Object.entries(value)) {
    if (!isRecord(inner)) continue;
    if (/^(?:dev|peer|optional)?dependencies$/i.test(key) || key === "catalog")
      found.push(...Object.keys(inner));
    else found.push(...dependenciesOf(inner));
  }
  return found;
}

/** Everything the skill makes a project install or use, with the places. */
function usedPackages(files: readonly string[]): Map<string, string[]> {
  const used = new Map<string, string[]>();
  const add = (name: string, file: string) => {
    if (BUILT_IN.has(name) || name.startsWith(LOCAL_SCOPE)) return;
    const places = used.get(name) ?? [];
    if (places.length === 0) used.set(name, places);
    places.push(relative(ROOT, file));
  };
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (/package[\w.-]*\.json$/.test(file)) {
      for (const name of dependenciesOf(JSON.parse(text))) add(name, file);
    }
    if (file.includes("/templates/") && /\.tsx?$/.test(file)) {
      const imports = new RegExp(
        `^(?:import|export|\\})(?:[^"'\`;]*? from)? "(${PACKAGE})(?:/[^"]*)?";`,
        "gm",
      );
      for (const match of text.matchAll(imports)) add(match[1] ?? "", file);
    }
    // A command in a fenced block, with its continuation lines.
    for (const match of text.matchAll(/^\s*bun add ((?:[^\n]*\\\n)*[^\n]*)$/gm)) {
      const command = (match[1] ?? "").replace(/\\\n/g, " ").split(/&&|#|;/)[0] ?? "";
      if (/[`,.]\s|[`<]/.test(command)) continue;
      for (const word of command.split(/\s+/)) {
        const name = new RegExp(`^(${PACKAGE})(?:@[^@/]+)?$`).exec(word)?.[1];
        if (name !== undefined) add(name, file);
      }
    }
    for (const match of text.matchAll(/uses: ([\w-]+\/[\w-]+)@[0-9a-f]{40}\b/g))
      add(match[1] ?? "", file);
  }
  return used;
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
  const packages = [tool.package, ...tool.companions];
  const name = `(?:${packages.map(escape).join("|")})`;
  const named = new RegExp(
    `(?<![\\w@/-])(?:${[...tool.names, ...packages, ...packages.map((one) => `\`${one}\``)].map(escape).join("|")})\\s+v?(\\d+\\.\\d+\\.\\d+)(?![\\w.])`,
    "g",
  );
  const dependency = new RegExp(`"${name}"\\s*:\\s*"[~^]?(\\d+\\.\\d+\\.\\d+)[^"]*"`, "g");
  const pinned = new RegExp(
    `(?<![\\w@/-])${name}@(?:[0-9a-f]{40} # v)?(\\d+\\.\\d+\\.\\d+)(?![\\w.])`,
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

  const all = readTools();
  let tools = all;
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
  for (const folder of ["references", "templates", "assets", "scripts", ".github/workflows"])
    textFiles(join(ROOT, folder), files);
  if (files.length === 0) throw new InputError("the skill has no file to compare with");

  const latest = offline
    ? []
    : await Promise.all(
        tools.map((tool) =>
          Promise.all(
            [tool.package, ...tool.companions].map(async (name) => ({
              name,
              version: await (tool.within === undefined
                ? newest(name, tool.source)
                : newestWithin(
                    name,
                    all.find((other) => other.package === tool.within),
                  )),
            })),
          ),
        ),
      );
  const findings: Finding[] = [];
  if (only === undefined) {
    const listed = new Set(tools.flatMap((tool) => [tool.package, ...tool.companions]));
    const used = usedPackages(files);
    if (used.size === 0) throw new InputError("no template installs or imports a package");
    for (const [name, places] of used) {
      const owner = tools.find((tool) => [tool.package, ...tool.companions].includes(name));
      const told = new Set(owner?.topics);
      for (const place of owner === undefined ? [] : places) {
        const topic = /^(?:references|templates)\/([^/]+)\//.exec(place)?.[1];
        if (topic === undefined || told.has(topic)) continue;
        told.add(topic);
        findings.push({
          kind: "untold",
          tool: name,
          detail: `${place} uses it, its topics do not name ${topic}`,
        });
      }
      if (!listed.has(name))
        findings.push({
          kind: "unlisted",
          tool: name,
          detail: `${places[0]} uses it, maintenance/tools.json does not have it`,
        });
    }
  }
  const rows: { tool: string; listed: string; newest: string }[] = [];

  for (const [index, tool] of tools.entries()) {
    if (!VERSION.test(tool.version))
      findings.push({
        kind: "broken",
        tool: tool.name,
        detail: `"${tool.version}" is not a three-part version`,
      });
    if (tool.within !== undefined && !all.some((other) => other.package === tool.within))
      findings.push({
        kind: "broken",
        tool: tool.name,
        detail: `its owner ${tool.within} is not in the list`,
      });
    for (const topic of tool.topics) {
      if (!topics.has(topic))
        findings.push({
          kind: "broken",
          tool: tool.name,
          detail: `the topic ${topic} does not exist`,
        });
    }
    const releases = latest[index] ?? [];
    rows.push({
      tool: tool.name,
      listed: tool.version,
      newest: offline ? "-" : (releases[0]?.version ?? "?"),
    });
    for (const { name, version: released } of releases) {
      if (released === undefined)
        findings.push({
          kind: "unknown",
          tool: tool.name,
          detail: `the source gave no release for ${name}`,
        });
      else if (VERSION.test(tool.version) && compare(released, tool.version) > 0) {
        findings.push({
          kind: "newer",
          tool: tool.name,
          detail: `${name} ${released} is out, the skill was checked against ${tool.version}. Release notes: ${tool.docs}`,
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
