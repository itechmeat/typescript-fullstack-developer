#!/usr/bin/env bun
/**
 * Checks the structure of this skill against the Agent Skills format and
 * the conventions written in CONTRIBUTING.md. Run it after every change:
 *
 *   bun scripts/validate-skill.ts [--root <skill folder>]
 *
 * Exit codes:
 *   0  no error (warnings may be printed)
 *   1  at least one error
 *   2  input error (no SKILL.md in the folder, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

// Limits of the Agent Skills format.
const NAME_MAX = 64;
const DESCRIPTION_MAX = 1024;
const COMPATIBILITY_MAX = 500;
const SKILL_BODY_MAX_LINES = 500;
const RESERVED_WORDS = ["anthropic", "claude"];
/** An agent ignores any other field, or gives it a meaning that only this agent knows. */
const FIELDS = ["name", "description", "license", "compatibility", "metadata", "allowed-tools"];
/** A reference longer than this starts with a table of contents. */
const CONTENTS_REQUIRED_ABOVE_LINES = 100;
/** The table of contents must appear within this many lines from the top. */
const CONTENTS_WITHIN_LINES = 30;
/** A good skill has at least this many evaluation scenarios per topic. */
const MIN_SCENARIOS = 3;

// Conventions of this skill.
/** Every agent carries the description in every session, so it is shorter than the format allows. */
const DESCRIPTION_OWN_MAX = 500;
/** The hub is a digest that stays in the context for the whole session. */
const HUB_MAX_BYTES = 6000;
/** The two parts of the hub that a program can recognize. */
const HUB_PARTS = ["## Traps", "## Topics"];
/** A trap that is longer explains; the explanation belongs into its topic. */
const TRAP_MAX_BYTES = 400;
/** Some agents read only about the first 220 lines of a file, and take them for the whole. */
const REFERENCE_MAX_LINES = 220;
/** Two references fit into the 30,000 characters of command output that an agent sees at once. */
const REFERENCE_MAX_BYTES = 15_000;
/** Every topic starts with this file. */
const TOPIC_ENTRY = "overview.md";
/** Folders that hold one sub-folder per topic. */
const TOPIC_DIRS = ["references", "templates", "assets", "scripts", "evals"] as const;
/** Folders whose files must be named in SKILL.md or in a reference of their topic. */
const BUNDLED_DIRS = ["templates", "assets", "scripts"] as const;

const errors: string[] = [];
const warnings: string[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reports a hub that lacks a part, and a trap that is too long or is no list item. */
function checkHubParts(body: string): void {
  const lines = body.split("\n").map((line) => line.trimEnd());
  for (const part of HUB_PARTS) {
    const found = lines.filter((line) => line === part).length;
    if (found !== 1) errors.push(`SKILL.md: has "${part}" ${found} time(s), expected once`);
  }
  const start = lines.indexOf("## Traps");
  if (start === -1) return;
  const length = lines.slice(start + 1).findIndex((line) => line.startsWith("## "));
  const section = lines.slice(start + 1, length === -1 ? undefined : start + 1 + length);
  const items = section.join("\n").split(/^(?=- )/m);
  const traps = items.filter((item) => item.startsWith("- "));
  if (items.some((item) => !item.startsWith("- ") && item.trim() !== ""))
    errors.push("SKILL.md: has text under ## Traps that is no list item");
  if (traps.length === 0) errors.push("SKILL.md: has no trap, a list item under ## Traps");
  for (const trap of traps) {
    const bytes = Buffer.byteLength(trap.trim());
    if (bytes > TRAP_MAX_BYTES) {
      errors.push(
        `SKILL.md: the trap "${trap.slice(2, 30)}" has ${bytes} bytes, the limit is ${TRAP_MAX_BYTES}`,
      );
    }
  }
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .toSorted()
    .flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? listFiles(path) : [path];
    });
}

function subfolders(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => statSync(join(dir, name)).isDirectory())
    .toSorted();
}

/** Reads the simple front matter this format uses: `key: value` lines and one level of nesting. */
function parseFrontMatter(text: string): { fields: Map<string, string>; body: string } | null {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text);
  if (match === null) return null;
  // Both groups always take part in a match, so the defaults never apply.
  const [, head = "", body = ""] = match;
  const fields = new Map<string, string>();
  let parent = "";
  for (const line of head.split("\n")) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    const pair = /^(\s*)([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
    if (pair === null) {
      errors.push(`SKILL.md: front matter line is not "key: value": ${line}`);
      continue;
    }
    const [, indent = "", key = "", rawValue = ""] = pair;
    const value = rawValue.replace(/^(["'])(.*)\1$/, "$2");
    if (indent === "") {
      parent = value === "" ? key : "";
      fields.set(key, value);
    } else if (parent !== "") {
      fields.set(`${parent}.${key}`, value);
    }
  }
  return { fields, body };
}

function checkFrontMatter(root: string, fields: Map<string, string>): void {
  for (const field of fields.keys()) {
    if (!field.includes(".") && !FIELDS.includes(field)) {
      errors.push(`SKILL.md: "${field}" is no field of the format`);
    }
  }
  const name = fields.get("name") ?? "";
  if (name === "") errors.push("SKILL.md: front matter has no name");
  else {
    if (name.length > NAME_MAX) errors.push(`SKILL.md: name is longer than ${NAME_MAX} characters`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name)) {
      errors.push(
        "SKILL.md: name must be lowercase letters, digits and single hyphens, not at the ends",
      );
    }
    if (name !== basename(root))
      errors.push(`SKILL.md: name "${name}" is not the folder name "${basename(root)}"`);
    for (const word of RESERVED_WORDS) {
      if (name.includes(word)) errors.push(`SKILL.md: name holds the reserved word "${word}"`);
    }
  }

  const description = fields.get("description") ?? "";
  if (description === "") errors.push("SKILL.md: front matter has no description");
  else {
    if (description.length > DESCRIPTION_MAX) {
      errors.push(
        `SKILL.md: description has ${description.length} characters, the limit of the format is ${DESCRIPTION_MAX}`,
      );
    } else if (description.length > DESCRIPTION_OWN_MAX) {
      errors.push(
        `SKILL.md: description has ${description.length} characters, the limit of this skill is ${DESCRIPTION_OWN_MAX}`,
      );
    }
    if (/<[^>]+>/.test(description)) errors.push("SKILL.md: description holds an XML tag");
    if (/^(I|You|We)\b/.test(description))
      errors.push("SKILL.md: description must be written in the third person");
    if (!/\buse (it )?when\b/i.test(description)) {
      warnings.push('SKILL.md: description does not say when to use the skill ("Use when ...")');
    }
  }

  const compatibility = fields.get("compatibility");
  if (compatibility !== undefined && compatibility.length > COMPATIBILITY_MAX) {
    errors.push(`SKILL.md: compatibility is longer than ${COMPATIBILITY_MAX} characters`);
  }
  if (!fields.has("metadata.version")) errors.push("SKILL.md: metadata has no version");
}

/** Link targets that a reader sees, and code spans, of a Markdown file without its fenced blocks and comments. */
function linksAndSpans(text: string): { links: string[]; spans: string[] } {
  const prose = text.replace(/^```[\s\S]*?^```/gm, "").replace(/<!--[\s\S]*?(?:-->|$)/g, "");
  const links = [...prose.replace(/`[^`\n]+`/g, "``").matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)].flatMap(
    (match) => (match[1] === undefined ? [] : [match[1]]),
  );
  const spans = [...prose.matchAll(/`([^`\n]+)`/g)].flatMap((match) =>
    match[1] === undefined ? [] : [match[1]],
  );
  return { links, spans };
}

function isExternal(target: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("#");
}

/** Checks the links of one Markdown file. Returns the skill-relative paths it links, and all that it names. */
function checkMarkdown(root: string, file: string): { linked: Set<string>; named: Set<string> } {
  const shown = relative(root, file);
  const text = readFileSync(file, "utf8");
  const linked = new Set<string>();
  const { links, spans } = linksAndSpans(text);

  for (const link of links) {
    if (isExternal(link)) continue;
    const target = link.split("#")[0] ?? "";
    if (target === "") continue;
    if (target.includes("\\")) errors.push(`${shown}: link "${link}" uses a backslash`);
    if (target.startsWith("/")) {
      errors.push(`${shown}: link "${link}" is absolute`);
      continue;
    }
    const path = resolve(dirname(file), target);
    if (!existsSync(path)) errors.push(`${shown}: link "${link}" points at a missing file`);
    else linked.add(relative(root, path));
  }

  const named = new Set(linked);
  // A code span that starts with a bundled folder is a path from the skill root.
  for (const span of spans) {
    if (!TOPIC_DIRS.some((dir) => span.startsWith(`${dir}/`))) continue;
    if (/[<>*\s]/.test(span)) continue;
    const path = join(root, span);
    if (!existsSync(path)) errors.push(`${shown}: path \`${span}\` does not exist in the skill`);
    else named.add(relative(root, path));
  }
  return { linked, named };
}

function checkScenarios(root: string, topic: string): void {
  const path = join(root, "evals", topic, "scenarios.json");
  if (!existsSync(path)) {
    warnings.push(
      `evals/${topic}/scenarios.json is missing: the topic has no evaluation scenarios`,
    );
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    errors.push(
      `evals/${topic}/scenarios.json: ${error instanceof Error ? error.message : String(error)}`,
    );
    return;
  }
  if (!Array.isArray(parsed)) {
    errors.push(`evals/${topic}/scenarios.json: must be a list of scenarios`);
    return;
  }
  if (parsed.length < MIN_SCENARIOS) {
    warnings.push(
      `evals/${topic}/scenarios.json: has ${parsed.length} scenarios, at least ${MIN_SCENARIOS} are advised`,
    );
  }
  for (const [index, scenario] of parsed.entries()) {
    const ok =
      isRecord(scenario) &&
      typeof scenario["query"] === "string" &&
      Array.isArray(scenario["expected_behavior"]);
    if (!ok)
      errors.push(
        `evals/${topic}/scenarios.json: scenario ${index + 1} needs "query" and "expected_behavior"`,
      );
  }
  checkStartingFiles(root, topic, parsed.filter(isRecord));
}

/** A folder of starting files belongs to a scenario and has every file the scenario names. */
function checkStartingFiles(root: string, topic: string, scenarios: Record<string, unknown>[]) {
  const folder = join(root, "evals", topic, "files");
  for (const id of subfolders(folder)) {
    const scenario = scenarios.find((one) => one["id"] === id);
    if (scenario === undefined) {
      errors.push(`evals/${topic}/files/${id}: there is no scenario with this id`);
      continue;
    }
    const files: unknown = scenario["files"];
    for (const file of Array.isArray(files) ? files : []) {
      if (typeof file !== "string" || !existsSync(join(folder, id, file)))
        errors.push(`evals/${topic}/files/${id}: has no ${String(file)}, which the scenario names`);
    }
  }
}

function main(): number {
  const argv = process.argv.slice(2);
  const usage =
    "Usage: bun scripts/validate-skill.ts [--root <skill folder>]\n\nExit codes: 0 no error, 1 errors were found, 2 input error.";
  if (argv.includes("--help")) {
    console.log(usage);
    return 0;
  }
  let root = resolve(import.meta.dir, "..");
  if (argv[0] === "--root" && argv[1] !== undefined && argv.length === 2) root = resolve(argv[1]);
  else if (argv.length > 0) {
    console.error(`input error: unknown arguments\n${usage}`);
    return 2;
  }
  const skillFile = join(root, "SKILL.md");
  if (!existsSync(skillFile)) {
    console.error(`input error: ${skillFile} does not exist`);
    return 2;
  }

  // 1. Front matter and the size of the hub.
  const skillText = readFileSync(skillFile, "utf8");
  const parsed = parseFrontMatter(skillText);
  if (parsed === null) errors.push("SKILL.md: does not start with front matter between --- lines");
  else {
    checkFrontMatter(root, parsed.fields);
    const bodyLines = parsed.body.trimEnd().split("\n").length;
    if (bodyLines > SKILL_BODY_MAX_LINES) {
      errors.push(`SKILL.md: body has ${bodyLines} lines, the limit is ${SKILL_BODY_MAX_LINES}`);
    }
    const bytes = Buffer.byteLength(skillText);
    if (bytes > HUB_MAX_BYTES) {
      errors.push(
        `SKILL.md: has ${bytes} bytes, the limit is ${HUB_MAX_BYTES}. It is a hub: move text into an overview`,
      );
    }
    checkHubParts(parsed.body);
  }

  // 2. Topics: one folder per topic, the same names in every bundled folder.
  const topics = subfolders(join(root, "references"));
  if (topics.length === 0) errors.push("references/: has no topic folder");
  for (const name of existsSync(join(root, "references"))
    ? readdirSync(join(root, "references"))
    : []) {
    if (!statSync(join(root, "references", name)).isDirectory()) {
      errors.push(`references/${name}: a reference must live in a topic folder`);
    }
  }
  for (const dir of TOPIC_DIRS) {
    for (const topic of subfolders(join(root, dir))) {
      if (!topics.includes(topic))
        errors.push(`${dir}/${topic}: there is no references/${topic}/ for this topic`);
    }
  }
  for (const dir of ["templates", "assets", "evals"]) {
    for (const name of existsSync(join(root, dir)) ? readdirSync(join(root, dir)) : []) {
      if (!statSync(join(root, dir, name)).isDirectory())
        errors.push(`${dir}/${name}: must live in a topic folder`);
    }
  }

  // 3. Links and paths in the hub and in every reference.
  const hub = checkMarkdown(root, skillFile);
  for (const path of hub.named) {
    if (path.startsWith("references/") && basename(path) !== TOPIC_ENTRY)
      errors.push(`SKILL.md: links ${path}. The hub links the ${TOPIC_ENTRY} of a topic only`);
  }
  const namedInTopic = new Map<string, Set<string>>();
  for (const topic of topics) {
    const topicDir = join(root, "references", topic);
    if (!existsSync(join(topicDir, TOPIC_ENTRY)))
      errors.push(`references/${topic}: has no ${TOPIC_ENTRY}`);
    let linkedInEntry = new Set<string>();
    const inTopic: string[] = [];
    const named = new Set<string>();
    for (const file of listFiles(topicDir)) {
      const shown = relative(root, file);
      if (!file.endsWith(".md")) {
        errors.push(`${shown}: a reference is a Markdown file`);
        continue;
      }
      if (dirname(file) !== topicDir)
        errors.push(`${shown}: references are not nested inside a topic`);
      inTopic.push(shown);
      const here = checkMarkdown(root, file);
      if (basename(file) === TOPIC_ENTRY) linkedInEntry = here.linked;
      for (const path of here.named) named.add(path);
      const text = readFileSync(file, "utf8");
      const lines = text.trimEnd().split("\n");
      if (lines.length > REFERENCE_MAX_LINES) {
        errors.push(
          `${shown}: has ${lines.length} lines, the limit is ${REFERENCE_MAX_LINES}. Move whole sections into a file of their own`,
        );
      }
      const bytes = Buffer.byteLength(text);
      if (bytes > REFERENCE_MAX_BYTES) {
        errors.push(`${shown}: has ${bytes} bytes, the limit is ${REFERENCE_MAX_BYTES}`);
      }
      if (
        lines.length > CONTENTS_REQUIRED_ABOVE_LINES &&
        !lines.slice(0, CONTENTS_WITHIN_LINES).some((line) => /^##\s+Contents\s*$/.test(line))
      ) {
        errors.push(`${shown}: has ${lines.length} lines and no "## Contents" near the top`);
      }
    }
    // Two steps and no more: the hub links the entry, the entry links the rest.
    const entry = `references/${topic}/${TOPIC_ENTRY}`;
    for (const shown of inTopic) {
      if (shown === entry) {
        if (!hub.linked.has(shown)) errors.push(`${shown}: is not linked from SKILL.md`);
      } else if (!linkedInEntry.has(shown)) errors.push(`${shown}: is not linked from ${entry}`);
    }
    namedInTopic.set(topic, named);
    checkScenarios(root, topic);
  }

  // 4. No orphan among the bundled files.
  for (const dir of BUNDLED_DIRS) {
    for (const topic of subfolders(join(root, dir))) {
      for (const file of listFiles(join(root, dir, topic))) {
        const shown = relative(root, file);
        if (!hub.named.has(shown) && !(namedInTopic.get(topic)?.has(shown) ?? false)) {
          errors.push(`${shown}: is named neither in SKILL.md nor in a reference of ${topic}`);
        }
      }
    }
  }

  for (const warning of warnings) console.log(`warning: ${warning}`);
  for (const error of errors) console.log(`error: ${error}`);
  console.log(
    errors.length === 0
      ? `ok: ${topics.length} topic(s), ${warnings.length} warning(s)`
      : `${errors.length} error(s), ${warnings.length} warning(s)`,
  );
  return errors.length === 0 ? 0 : 1;
}

process.exit(main());
