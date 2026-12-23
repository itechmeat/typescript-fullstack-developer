#!/usr/bin/env bun
/**
 * Lists the CSS features a project's stylesheets use with their Baseline
 * status, and reports every use below the project's floor that has no
 * guard: no enclosing @supports whose condition tests the same feature, no
 * fallback declaration of the same property earlier in the same rule, and
 * not a feature whose absence leaves a finished page by design. A fallback
 * declaration is no guard for a custom property or for a value with var():
 * the browser accepts both and drops the value only when it is computed.
 *
 *   bun baseline-check.ts [paths...] [--root <dir>] [--floor widely|newly] [--data <file>]
 *                         [--all] [--json]
 *   bun baseline-check.ts --refresh-asset <web-features data.json>
 *
 * paths      .css files or folders. Default: src/ of the current folder.
 * --root     start in this folder: the default paths, the paths and files
 *            named here and what is read next to the project count from it.
 * --floor    widely (default): a feature must be Baseline widely available
 *            to be used without a guard. newly: Baseline newly available is
 *            enough.
 * --data     web-features data.json to read statuses from. Default: the
 *            project's node_modules/web-features/data.json when it exists,
 *            else the snapshot in assets/css/baseline-features.json. A
 *            feature the file does not have keeps the status of the
 *            snapshot and is named on stderr.
 * --all      list every feature found, not only the ones below the floor.
 * --json     print one JSON object instead of lines.
 * --refresh-asset  print the asset with statuses copied from the given
 *            data.json to stdout. Redirect it over the asset to update it.
 *            Changes nothing by itself.
 *
 * The scan recognises the features listed in the asset, by property names,
 * value patterns, selectors and at-rule preludes. A feature the asset does
 * not list is not reported: look it up before relying on it.
 *
 * Exit codes:
 *   0  no unguarded use below the floor
 *   1  at least one unguarded use below the floor (each is listed)
 *   2  input error: a missing or unreadable path, no .css file, a data
 *      file that is unreadable or has no features, a bad argument
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import {
  collectFiles,
  InputError,
  messageOf,
  parse,
  readText,
  splitTop,
  type Block,
  type Declaration,
  type Statement,
} from "./css-source.ts";

const USAGE = `Usage: bun baseline-check.ts [paths...] [--root <dir>] [--floor widely|newly] [--data <file>] [--all] [--json]
       bun baseline-check.ts --refresh-asset <web-features data.json>

Finds the CSS features a project uses, gives each its Baseline status, and
reports uses below the floor that have no @supports, no fallback and are not
a pure enhancement.

Examples:
  bun baseline-check.ts                      check src/ against Baseline widely available
  bun baseline-check.ts src --floor newly    accept Baseline newly available
  bun baseline-check.ts --all --json         every feature found, as JSON

Exit codes: 0 nothing unguarded below the floor, 1 findings, 2 input error.`;

interface Detector {
  readonly property?: string;
  readonly value?: string;
  readonly selector?: string;
  readonly at?: string;
}

interface Status {
  readonly name: string;
  readonly baseline: "high" | "low" | false;
  readonly low: string | null;
  readonly high: string | null;
  readonly support: Readonly<Record<string, string>>;
}

interface Feature {
  readonly id: string;
  readonly detect: readonly Detector[];
  readonly enhancement?: boolean;
  readonly status?: Status;
}

interface Asset {
  readonly description: string;
  readonly source: string;
  readonly features: readonly Feature[];
}

interface Use {
  readonly file: string;
  readonly line: number;
  readonly column: number;
  readonly guarded: string | null;
}

const ASSET = join(import.meta.dir, "..", "..", "assets", "css", "baseline-features.json");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === "string");
}

function isDetector(value: unknown): value is Detector {
  return (
    isRecord(value) &&
    isOptionalString(value["property"]) &&
    isOptionalString(value["value"]) &&
    isOptionalString(value["selector"]) &&
    isOptionalString(value["at"])
  );
}

function isStatus(value: unknown): value is Status {
  if (!isRecord(value)) return false;
  const { name, baseline, low, high, support } = value;
  return (
    typeof name === "string" &&
    (baseline === "high" || baseline === "low" || baseline === false) &&
    (low === null || typeof low === "string") &&
    (high === null || typeof high === "string") &&
    isStringRecord(support)
  );
}

function isFeature(value: unknown): value is Feature {
  if (!isRecord(value)) return false;
  const { id, detect, enhancement, status } = value;
  return (
    typeof id === "string" &&
    Array.isArray(detect) &&
    detect.every(isDetector) &&
    (enhancement === undefined || typeof enhancement === "boolean") &&
    (status === undefined || isStatus(status))
  );
}

function isAsset(value: unknown): value is Asset {
  if (!isRecord(value)) return false;
  const { description, source, features } = value;
  return (
    typeof description === "string" &&
    typeof source === "string" &&
    Array.isArray(features) &&
    features.every(isFeature)
  );
}

function readJson(path: string, what: string): unknown {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return data;
  } catch (error) {
    throw new InputError(`cannot read ${what} ${path}: ${messageOf(error)}`);
  }
}

function readAsset(): Asset {
  const asset = readJson(ASSET, "the asset");
  if (!isAsset(asset)) throw new InputError(`${ASSET} does not have the shape of the asset`);
  return asset;
}

/** Statuses from a web-features data.json, keyed by feature id. */
function statusesFrom(path: string): Map<string, Status> {
  const data = readJson(path, "web-features data");
  const features = isRecord(data) ? data["features"] : undefined;
  if (features === undefined)
    throw new InputError(`${path} has no "features": is it web-features data.json?`);
  if (!isRecord(features) || Object.keys(features).length === 0)
    throw new InputError(`${path}: "features" is empty or not an object`);
  const map = new Map<string, Status>();
  for (const [id, feature] of Object.entries(features)) {
    if (!isRecord(feature)) throw new InputError(`${path}: feature ${id} is not an object`);
    if (feature["kind"] !== undefined && feature["kind"] !== "feature") continue;
    const name = feature["name"];
    const status = isRecord(feature["status"]) ? feature["status"] : {};
    const baseline = status["baseline"];
    const low = status["baseline_low_date"];
    const high = status["baseline_high_date"];
    const support = status["support"];
    map.set(id, {
      name: typeof name === "string" ? name : id,
      baseline: baseline === "high" || baseline === "low" ? baseline : false,
      low: typeof low === "string" ? low : null,
      high: typeof high === "string" ? high : null,
      support: isRecord(support)
        ? Object.fromEntries(
            Object.entries(support).filter(
              (entry): entry is [string, string] => typeof entry[1] === "string",
            ),
          )
        : {},
    });
  }
  return map;
}

function refreshAsset(dataPath: string): number {
  const asset = readAsset();
  const statuses = statusesFrom(dataPath);
  const version = readVersion(dataPath);
  const missing: string[] = [];
  const features = asset.features.map((feature) => {
    const status = statuses.get(feature.id);
    if (status === undefined) missing.push(feature.id);
    const { status: _old, ...rest } = feature;
    return status === undefined ? rest : { ...rest, status };
  });
  if (missing.length > 0)
    console.error(`not in the data (left without status): ${missing.join(", ")}`);
  const today = new Date().toISOString().slice(0, 10);
  const out = { ...asset, source: `web-features ${version}, read ${today}`, features };
  console.log(formatAsset(out));
  return missing.length > 0 ? 1 : 0;
}

function readVersion(dataPath: string): string {
  const manifest = join(dataPath, "..", "package.json");
  if (!existsSync(manifest)) return "(version unknown)";
  const data = readJson(manifest, "package.json");
  const version = isRecord(data) ? data["version"] : undefined;
  return typeof version === "string" ? version : "(version unknown)";
}

/** One feature per line keeps a diff of the asset readable. */
function formatAsset(asset: Asset): string {
  const lines = asset.features.map((feature) => `    ${JSON.stringify(feature)}`);
  return `{\n  "description": ${JSON.stringify(asset.description)},\n  "source": ${JSON.stringify(asset.source)},\n  "features": [\n${lines.join(",\n")}\n  ]\n}`;
}

interface Tested {
  readonly property?: string;
  readonly value?: string;
  readonly selector?: string;
  readonly at?: string;
}

const patterns = new Map<string, RegExp>();
function test(pattern: string, text: string | undefined): boolean {
  if (text === undefined) return false;
  const regex = patterns.get(pattern) ?? new RegExp(pattern, "i");
  patterns.set(pattern, regex);
  return regex.test(text);
}

/** `none`, a CSS-wide keyword, or the `auto` that means no timeline and no anchor: the feature is off. */
const OFF = /^(none|normal|inherit|initial|unset|revert|revert-layer)$/i;
const isOff = (property: string, value: string): boolean =>
  OFF.test(value) ||
  (/^auto$/i.test(value) && /^(animation-timeline|position-anchor)$/.test(property));

/** `tested`: the text is the condition of an @supports, where any value will do. */
function uses(feature: Feature, text: Tested, tested = false): boolean {
  return feature.detect.some((detector) => {
    if (detector.selector !== undefined) return test(detector.selector, text.selector);
    if (detector.at !== undefined) return test(detector.at, text.at);
    if (text.property === undefined || text.value === undefined) return false;
    if (detector.property !== undefined && detector.property !== text.property) return false;
    if (detector.value !== undefined) return test(detector.value, text.value);
    return tested || !isOff(text.property, text.value);
  });
}

/** True when the condition of an @supports holds only where the feature is supported. */
function requires(condition: string, feature: Feature): boolean {
  const text = condition.trim();
  const alternatives = splitTop(text, /\bor\b/);
  if (alternatives.length > 1) return alternatives.every((part) => requires(part, feature));
  const parts = splitTop(text, /\band\b/);
  if (parts.length > 1) return parts.some((part) => requires(part, feature));
  const [, name = "", inner = ""] = /^([\w-]*)\s*\(([\s\S]*)\)$/.exec(text) ?? [];
  if (/^selector$/i.test(name)) return uses(feature, { selector: inner });
  if (/^at-rule$/i.test(name)) return uses(feature, { at: inner.trim() });
  if (name !== "") return false; // `not (...)`, and functions this script does not know
  const declaration = /^\s*([\w-]+)\s*:([\s\S]*)$/.exec(inner);
  if (declaration === null) return inner !== "" && requires(inner, feature);
  const property = (declaration[1] ?? "").toLowerCase().replace(/^-(webkit|moz|ms)-/, "");
  return uses(feature, { property, value: (declaration[2] ?? "").trim() }, true);
}

function guardOf(
  feature: Feature,
  context: readonly Block[],
  declaration: Declaration | null,
  siblings: readonly Declaration[],
): string | null {
  if (feature.enhancement === true) return "enhancement";
  if (
    context.some(
      (block) =>
        block.atName === "supports" && requires(block.prelude.replace(/^@supports/i, ""), feature),
    )
  )
    return "@supports";
  // With var() the declaration is accepted and fails only when it is computed: no fallback is left.
  if (
    declaration !== null &&
    !declaration.property.startsWith("--") &&
    !/\b(var|env)\(/i.test(declaration.value) &&
    siblings
      .slice(0, siblings.indexOf(declaration))
      .some((other) => other.property === declaration.property && !uses(feature, other))
  )
    return "fallback";
  return null;
}

/**
 * Goes into the folder of --root before a path is read, so every path and
 * default means what it means when the script is started there.
 */
function enterRoot(argv: readonly string[]): void {
  const at = argv.indexOf("--root");
  if (at === -1) return;
  const root = argv[at + 1];
  if (root === undefined || root.startsWith("--")) throw new InputError("--root needs a folder");
  if (argv.includes("--root", at + 1)) throw new InputError("--root is given twice");
  if (statSync(root, { throwIfNoEntry: false })?.isDirectory() !== true)
    throw new InputError(`--root ${root} is not a folder: files go into [paths...]`);
  process.chdir(root);
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const paths: string[] = [];
  let floor: "widely" | "newly" = "widely";
  let dataPath: string | null = null;
  let all = false;
  let json = false;
  enterRoot(argv);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--refresh-asset") {
      const value = argv[index + 1];
      if (value === undefined || argv.length !== 2)
        throw new InputError("--refresh-asset takes one data.json and nothing else");
      return refreshAsset(resolve(value));
    }
    if (arg === "--root") index += 1;
    else if (arg === "--json") json = true;
    else if (arg === "--all") all = true;
    else if (arg === "--floor") {
      const value = argv[++index];
      if (value !== "widely" && value !== "newly")
        throw new InputError("--floor needs widely or newly");
      floor = value;
    } else if (arg === "--data") {
      const value = argv[++index];
      if (value === undefined) throw new InputError("--data needs a file");
      dataPath = resolve(value);
    } else if (arg.startsWith("--")) throw new InputError(`unknown option ${arg}`);
    else paths.push(resolve(arg));
  }
  if (paths.length === 0) paths.push(resolve("src"));

  const asset = readAsset();
  const local = resolve("node_modules", "web-features", "data.json");
  if (dataPath === null && existsSync(local)) dataPath = local;
  const live = dataPath === null ? null : statusesFrom(dataPath);
  const source =
    dataPath === null
      ? asset.source
      : `web-features ${readVersion(dataPath)} (${relative(process.cwd(), dataPath)})`;

  const files = collectFiles(paths, [".css"]);
  if (files.length === 0) throw new InputError("no .css file to check");

  const found = new Map<string, Use[]>();
  for (const path of files) {
    const shown = relative(process.cwd(), path);
    const sheet = parse(readText(path));
    const byBlock = new Map<Block | undefined, Declaration[]>();
    for (const d of sheet.declarations) {
      const owner = d.context.at(-1);
      const list = byBlock.get(owner);
      if (list === undefined) byBlock.set(owner, [d]);
      else list.push(d);
    }
    for (const feature of asset.features) {
      const record = (at: Block | Declaration | Statement, guarded: string | null): void => {
        const list = found.get(feature.id) ?? [];
        list.push({ file: shown, line: at.line, column: at.column, guarded });
        found.set(feature.id, list);
      };
      for (const d of sheet.declarations)
        if (uses(feature, d))
          record(d, guardOf(feature, d.context, d, byBlock.get(d.context.at(-1)) ?? []));
      for (const block of sheet.blocks)
        if (
          uses(feature, block.kind === "rule" ? { selector: block.prelude } : { at: block.prelude })
        )
          record(block, guardOf(feature, block.context, null, []));
      for (const statement of sheet.statements)
        if (uses(feature, { at: statement.text }))
          record(statement, guardOf(feature, statement.context, null, []));
    }
  }
  const fromSnapshot = live === null ? [] : [...found.keys()].filter((id) => !live.has(id));
  if (fromSnapshot.length > 0)
    console.error(`status from the snapshot (${asset.source}): ${fromSnapshot.join(", ")}`);

  const below = (status: Status | undefined): boolean =>
    status === undefined ||
    (floor === "widely" ? status.baseline !== "high" : status.baseline === false);
  const rows = [...found.entries()].map(([id, list]) => {
    const feature = asset.features.find((f) => f.id === id);
    const status = live?.get(id) ?? feature?.status;
    const unguarded = list.filter((use) => use.guarded === null);
    return {
      id,
      name: status?.name ?? id,
      status: status ?? null,
      belowFloor: below(status),
      uses: list.length,
      unguarded: below(status) ? unguarded : [],
    };
  });
  rows.sort((a, b) => Number(b.belowFloor) - Number(a.belowFloor) || a.id.localeCompare(b.id));
  const failing = rows.filter((row) => row.unguarded.length > 0);

  if (json) {
    console.log(
      JSON.stringify(
        {
          source,
          floor,
          files: files.length,
          features: all ? rows : rows.filter((row) => row.belowFloor),
          failing: failing.length,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`statuses: ${source}; floor: Baseline ${floor} available`);
    for (const row of rows) {
      if (!all && !row.belowFloor) continue;
      const s = row.status;
      const label =
        s === null
          ? "unknown"
          : s.baseline === "high"
            ? `widely available since ${s.high}`
            : s.baseline === "low"
              ? `newly available since ${s.low}`
              : `limited (${
                  Object.entries(s.support)
                    .map(([b, v]) => `${b} ${v}`)
                    .join(", ") || "no browser"
                })`;
      console.log(`${row.id}: ${label}; ${row.uses} use(s)`);
      for (const use of row.unguarded)
        console.log(
          `  ${use.file}:${use.line}:${use.column} unguarded: wrap in an @supports that tests it, add a fallback declaration first (no guard for a value with var()), or keep it out`,
        );
    }
    console.log(
      `${files.length} file(s), ${rows.length} feature(s) found, ${failing.length} with unguarded uses below the floor`,
    );
  }
  return failing.length > 0 ? 1 : 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
