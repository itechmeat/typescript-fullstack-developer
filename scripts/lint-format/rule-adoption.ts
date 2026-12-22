#!/usr/bin/env bun
/**
 * Measures one Oxlint rule on a project before it is turned on, and prints
 * the override block that turns it on everywhere except the folders that
 * still have findings. It never writes the configuration.
 *
 *   bun rule-adoption.ts --rule <plugin/rule> [paths...] [--owner <name>] [--depth <n>] [--root <dir>] [--json]
 *
 * It runs the project's own Oxlint (<root>/node_modules/.bin/oxlint) with
 * the project's configuration files and ignores, with every other rule
 * allowed and only <rule> denied, adding the plugin flag and the
 * type-aware flag when the rule needs them. It groups the findings by
 * folder, cut at <depth> path segments (default 2; a file less deep is
 * named itself), and prints:
 *   - the number of findings per folder, largest first;
 *   - an `overrides` entry that turns the rule off for those folders, with
 *     a reason that names the rule, the count, the date and the owner, to
 *     paste into `.oxlintrc.json` next to a top-level "error" entry for the
 *     rule. Without --owner the reason holds `owner SUBJECT`, the place to
 *     fill in before the block is pasted.
 *
 * A rule whose plugin the configuration replaces away (a default plugin
 * missing from "plugins") cannot be measured this way; the script says so.
 *
 * Exit codes:
 *   0  no finding: the rule can be turned on as "error" now
 *   1  findings: the list and the override block are printed
 *   2  input error (unknown rule, Oxlint not installed, Oxlint failed, no
 *      file to lint under the paths, bad argument)
 *
 * Results go to stdout, diagnostics to stderr. It changes nothing.
 * Needs Bun and the project's installed oxlint.
 * Reading: references/lint-format/discipline.md
 */

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

/** Plugins that Oxlint enables without configuration. Their rules need no flag. */
const DEFAULT_PLUGINS = new Set(["eslint", "typescript", "unicorn", "oxc"]);

/** The command line flag that enables a plugin that is off by default. */
const PLUGIN_FLAGS: Readonly<Record<string, string>> = {
  import: "--import-plugin",
  react: "--react-plugin",
  "react-perf": "--react-perf-plugin",
  "jsx-a11y": "--jsx-a11y-plugin",
  jsdoc: "--jsdoc-plugin",
  jest: "--jest-plugin",
  vitest: "--vitest-plugin",
  nextjs: "--nextjs-plugin",
  promise: "--promise-plugin",
  node: "--node-plugin",
  vue: "--vue-plugin",
};

const USAGE = `Usage: bun rule-adoption.ts --rule <plugin/rule> [paths...] [options]

Measures one Oxlint rule on the project and prints the folders that still
have findings, with an override block for an adoption without warnings.

  --rule <name>  the rule, as plugin/rule (eslint/no-console) or a core rule name (no-console)
  paths          files or folders to measure (default: the whole project)
  --owner <name> who removes the override; printed in its reason (default: SUBJECT, to fill in)
  --depth <n>    path segments of a folder in the report (default 2)
  --root <dir>   the project folder with node_modules (default: the current folder)
  --json         print the result as JSON
  --help         print this text

Exit codes: 0 no finding, 1 findings listed, 2 input error.`;

class InputError extends Error {}

interface Options {
  rule: string;
  paths: string[];
  depth: number;
  owner: string;
  root: string;
  json: boolean;
}

interface RuleInfo {
  readonly scope: string;
  readonly value: string;
  readonly category: string;
  readonly type_aware: boolean;
}

interface Finding {
  readonly code: string;
  readonly filename: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRuleInfo(value: unknown): value is RuleInfo {
  return (
    isRecord(value) &&
    typeof value["scope"] === "string" &&
    typeof value["value"] === "string" &&
    typeof value["category"] === "string" &&
    typeof value["type_aware"] === "boolean"
  );
}

/** The findings of a JSON report of Oxlint, and the number of rules that ran. */
function readReport(value: unknown): { findings: Finding[]; rules: number; files: number } | null {
  if (!isRecord(value) || !Array.isArray(value["diagnostics"])) return null;
  const findings: Finding[] = [];
  for (const item of value["diagnostics"]) {
    if (
      isRecord(item) &&
      typeof item["code"] === "string" &&
      typeof item["filename"] === "string"
    ) {
      findings.push({ code: item["code"], filename: item["filename"] });
    }
  }
  const rules = value["number_of_rules"];
  const files = value["number_of_files"];
  return {
    findings,
    rules: typeof rules === "number" ? rules : 0,
    files: typeof files === "number" ? files : 0,
  };
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = {
    rule: "",
    paths: [],
    depth: 2,
    owner: "SUBJECT",
    root: process.cwd(),
    json: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    const value = (): string => {
      const next = argv[++index];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--rule") options.rule = value();
    else if (arg === "--owner") options.owner = value();
    else if (arg === "--depth") {
      const depth = Number(value());
      if (!Number.isInteger(depth) || depth < 1)
        throw new InputError("--depth must be a whole number above 0");
      options.depth = depth;
    } else if (arg === "--root") options.root = resolve(value());
    else if (arg === "--json") options.json = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else options.paths.push(arg);
  }
  if (options.rule === "") throw new InputError("--rule is required");
  return options;
}

function oxlint(
  root: string,
  args: readonly string[],
): { code: number; stdout: string; stderr: string } {
  const bin = join(root, "node_modules", ".bin", "oxlint");
  if (!existsSync(bin))
    throw new InputError(`oxlint is not installed in ${root}/node_modules; run bun install`);
  const run = spawnSync(bin, [...args], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
  });
  if (run.error !== undefined)
    throw new InputError(`oxlint could not be started: ${run.error.message}`);
  return { code: run.status ?? 2, stdout: run.stdout, stderr: run.stderr };
}

/** The rule as Oxlint lists it, so a typo is an error and not a silent zero. */
function findRule(root: string, name: string): RuleInfo {
  const slash = name.indexOf("/");
  const scope = slash === -1 ? "eslint" : name.slice(0, slash);
  const value = slash === -1 ? name : name.slice(slash + 1);
  const listed = oxlint(root, ["--rules", "-f", "json"]);
  let rules: unknown;
  try {
    rules = JSON.parse(listed.stdout);
  } catch {
    throw new InputError(`oxlint --rules did not print JSON: ${listed.stderr.trim()}`);
  }
  if (!Array.isArray(rules)) throw new InputError("oxlint --rules printed an unexpected shape");
  for (const entry of rules) {
    if (isRuleInfo(entry) && entry.value === value && entry.scope.replaceAll("_", "-") === scope)
      return entry;
  }
  throw new InputError(`unknown rule: ${name} (see oxlint --rules)`);
}

/**
 * The folder of a file cut at <depth> segments, as a glob for
 * `overrides.files`. A file that lies less deep than <depth> is named
 * itself, so that a file in `src/` never turns the rule off for `src/**`.
 */
function folderGlob(file: string, depth: number): string {
  const parts = file.split(sep).join("/").split("/");
  if (parts.length - 1 < depth) return parts.join("/");
  return `${parts.slice(0, depth).join("/")}/**`;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(argv);
  const info = findRule(options.root, options.rule);
  const scope = info.scope.replaceAll("_", "-");
  const fullName = `${scope}/${info.value}`;
  const code = `${scope}(${info.value})`;

  const args = ["-f", "json", "-A", "all"];
  const flag = PLUGIN_FLAGS[scope];
  if (flag !== undefined) args.push(flag);
  else if (!DEFAULT_PLUGINS.has(scope))
    throw new InputError(`no command line flag enables the plugin of ${fullName}`);
  if (info.type_aware) args.push("--type-aware");
  args.push("-D", fullName, ...options.paths);

  const run = oxlint(options.root, args);
  const where = options.paths.length > 0 ? options.paths.join(", ") : options.root;
  // Oxlint 1.99.0 prints this line before its JSON and exits 1 when no path holds a file it lints.
  if (/No files found to lint/.test(`${run.stdout}${run.stderr}`))
    throw new InputError(`no file to lint under ${where}`);
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(run.stdout);
  } catch {
    parsed = null;
  }
  const report = readReport(parsed);
  if (report === null) {
    throw new InputError(`oxlint failed (exit ${run.code}): ${(run.stderr || run.stdout).trim()}`);
  }
  if (report.files === 0) throw new InputError(`no file to lint under ${where}`);
  if (report.rules === 0) {
    throw new InputError(
      `${fullName} did not run; if the configuration lists "plugins", it must include "${scope}"`,
    );
  }

  const counts = new Map<string, number>();
  let total = 0;
  for (const diagnostic of report.findings) {
    if (diagnostic.code !== code) continue;
    const file = isAbsolute(diagnostic.filename)
      ? relative(options.root, diagnostic.filename)
      : diagnostic.filename;
    const folder = folderGlob(file, options.depth);
    counts.set(folder, (counts.get(folder) ?? 0) + 1);
    total++;
  }
  const folders = [...counts.entries()]
    .map(([folder, count]) => ({ folder, count }))
    .toSorted((a, b) => b.count - a.count || a.folder.localeCompare(b.folder));
  const date = new Date().toISOString().slice(0, 10);
  const reason = `Adoption of ${fullName}: ${total} findings left on ${date}, owner ${options.owner}. Remove a folder when it is clean.`;
  const override =
    folders.length === 0
      ? null
      : { files: folders.map((entry) => entry.folder), rules: { [fullName]: "off" } };

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          rule: fullName,
          category: info.category,
          typeAware: info.type_aware,
          total,
          folders,
          reason,
          override,
        },
        null,
        2,
      ),
    );
  } else if (total === 0) {
    console.log(`${fullName}: no finding. Turn it on as "error" now.`);
  } else {
    console.log(
      `${fullName} (${info.category}${info.type_aware ? ", type-aware" : ""}): ${total} findings in ${folders.length} folders`,
    );
    for (const entry of folders) console.log(`${String(entry.count).padStart(6)}  ${entry.folder}`);
    console.log("");
    console.log(`Top level of .oxlintrc.json, "rules":  "${fullName}": "error"`);
    console.log('Add to "overrides":');
    console.log("{");
    console.log(`  "files": ${JSON.stringify(override?.files ?? [])},`);
    console.log('  "rules": {');
    console.log(`    // ${reason}`);
    console.log(`    "${fullName}": "off"`);
    console.log("  }");
    console.log("}");
  }
  return total === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`rule-adoption: ${error.message}`);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
