#!/usr/bin/env bun
/**
 * Compares the compiler options of a project with the options this skill
 * requires, and names options that the installed compiler has removed.
 *
 *   bun tsconfig-audit.ts [--project <tsconfig file or folder>] [--library] [--json]
 *
 * The options are read after `extends` is resolved, by asking the compiler
 * of the project itself (`tsc --showConfig`). So the audit sees what the
 * compiler sees, also when the strict options live in a shared base file.
 *
 * --project  the tsconfig file, or the folder that holds tsconfig.json.
 *            Default: the current folder.
 *
 * A tsconfig with an empty `files` or `include` and `references` (the Vite
 * and PWA layout) holds no file and no checked option of its own. The audit
 * then audits every referenced configuration, at any depth (a reference to
 * a folder means its tsconfig.json), and prefixes each finding with the
 * configuration it is in; a referenced file that does not exist is an input
 * error, as it is for the compiler. References of a configuration with files
 * of its own are listed as not audited.
 *
 * An option that the installed compiler is too old for is listed with the
 * version it needs, and is no finding.
 *
 * --library  also require the options advised for a published library.
 * --json     print one JSON object instead of text.
 *
 * Exit codes:
 *   0  every required option has its value and no removed option is set
 *   1  at least one finding (each is listed)
 *   2  input error (no tsconfig, no compiler in the project, bad argument,
 *      or the compiler refused the configuration and gave no option list:
 *      its errors are printed, with the removed options they name)
 *
 * Needs: Bun, and TypeScript installed in the project. It reads files and
 * changes nothing.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";

const USAGE = `Usage: bun tsconfig-audit.ts [--project <tsconfig file or folder>] [--library] [--json]

Compares the resolved compiler options of a project with the required ones.

Examples:
  bun tsconfig-audit.ts
  bun tsconfig-audit.ts --project packages/api --json
  bun tsconfig-audit.ts --project tsconfig.build.json --library

Exit codes: 0 no finding, 1 findings, 2 input error.`;

type Scalar = string | number | boolean;

interface Rule {
  readonly option: string;
  readonly value: Scalar;
  readonly defaultValue: Scalar;
  /** The first compiler with this default. Before it the option was off. */
  readonly defaultSince?: string;
  /** The first compiler that knows the option. */
  readonly since?: string;
  readonly reason: string;
}

interface Weakening {
  readonly option: string;
  readonly value: Scalar;
}

interface Removed {
  readonly option: string;
  readonly values?: readonly Scalar[];
  readonly instead: string;
}

interface Rules {
  readonly checkedAgainst: string;
  readonly required: readonly Rule[];
  readonly advised: readonly Rule[];
  readonly weakening: readonly Weakening[];
  readonly removed: readonly Removed[];
}

interface Finding {
  config?: string;
  readonly kind: "missing" | "weakened" | "removed" | "compiler";
  readonly option: string;
  readonly found: string;
  readonly expected: string;
  readonly why: string;
}

class InputError extends Error {}

function same(a: unknown, b: Scalar): boolean {
  return typeof a === "string" && typeof b === "string"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b;
}

function show(value: unknown): string {
  return value === undefined ? "not set" : JSON.stringify(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is Scalar {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Checks the shape of the rule list and returns it typed; a broken list is an input error. */
function parseRules(data: unknown, path: string): Rules {
  const broken = (what: string): InputError =>
    new InputError(`the rule list ${path} is broken: ${what}`);
  if (!isRecord(data)) throw broken("not a JSON object");
  const { checkedAgainst } = data;
  if (typeof checkedAgainst !== "string") throw broken('"checkedAgainst" must be a string');
  const entries = (key: string): Record<string, unknown>[] => {
    const value: unknown = data[key];
    const list = Array.isArray(value) ? value.filter(isRecord) : [];
    if (!Array.isArray(value) || list.length !== value.length)
      throw broken(`"${key}" must be a list of objects`);
    return list;
  };
  const rule =
    (key: string) =>
    (entry: Record<string, unknown>): Rule => {
      const { option, value, defaultValue, defaultSince, since, reason } = entry;
      if (
        typeof option !== "string" ||
        !isScalar(value) ||
        !isScalar(defaultValue) ||
        typeof reason !== "string"
      )
        throw broken(`an entry of "${key}" needs option, value, defaultValue and reason`);
      return {
        option,
        value,
        defaultValue,
        reason,
        ...(typeof defaultSince === "string" && { defaultSince }),
        ...(typeof since === "string" && { since }),
      };
    };
  const weakening = entries("weakening").map((entry): Weakening => {
    const { option, value } = entry;
    if (typeof option !== "string" || !isScalar(value))
      throw broken('an entry of "weakening" needs option and value');
    return { option, value };
  });
  const removed = entries("removed").map((entry): Removed => {
    const { option, values, instead } = entry;
    if (typeof option !== "string" || typeof instead !== "string")
      throw broken('an entry of "removed" needs option and instead');
    if (values === undefined) return { option, instead };
    const scalars = Array.isArray(values) ? values.filter(isScalar) : [];
    if (!Array.isArray(values) || scalars.length !== values.length)
      throw broken(`"values" of the removed option ${option} must be a list of values`);
    return { option, values: scalars, instead };
  });
  return {
    checkedAgainst,
    required: entries("required").map(rule("required")),
    advised: entries("advised").map(rule("advised")),
    weakening,
    removed,
  };
}

function readRules(): Rules {
  const path = join(import.meta.dir, "..", "..", "assets", "typescript", "compiler-options.json");
  if (!existsSync(path)) throw new InputError(`the rule list ${path} is missing`);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`the rule list ${path} is not valid JSON: ${messageOf(error)}`);
  }
  return parseRules(data, path);
}

interface Plan {
  /** The configurations to audit. */
  readonly configs: string[];
  /** References of a configuration with files of its own. */
  readonly left: string[];
}

const isEmpty = (list: unknown): boolean => Array.isArray(list) && list.length === 0;

/** Adds the configuration, or what it refers to when it holds no file. */
function planAudit(config: string, plan: Plan, seen: Set<string>): Plan {
  if (seen.has(config)) return plan;
  seen.add(config);
  let raw: unknown;
  try {
    raw = Bun.JSONC.parse(readFileSync(config, "utf8"));
  } catch (error) {
    throw new InputError(`${config} is not valid JSON with comments: ${messageOf(error)}`);
  }
  const { files, include, references } = isRecord(raw) ? raw : {};
  const holdsNoFile =
    (isEmpty(files) && (include === undefined || isEmpty(include))) ||
    (files === undefined && isEmpty(include));
  const targets = (Array.isArray(references) ? references : []).map((reference: unknown) => {
    const path = isRecord(reference) ? reference.path : undefined;
    if (typeof path !== "string") throw new InputError(`${config}: a reference without a path`);
    const target = resolve(dirname(config), path);
    const file =
      existsSync(target) && statSync(target).isDirectory() ? join(target, "tsconfig.json") : target;
    return { path, file };
  });
  if (!holdsNoFile || targets.length === 0) {
    plan.configs.push(config);
    plan.left.push(...targets.map(({ file }) => file));
    return plan;
  }
  for (const { path, file } of targets) {
    if (!existsSync(file))
      throw new InputError(`${config} references ${path}, and ${file} does not exist`);
    planAudit(file, plan, seen);
  }
  return plan;
}

function findConfig(project: string): string {
  const path = resolve(project);
  if (!existsSync(path)) throw new InputError(`${path} does not exist`);
  const isFolder = statSync(path).isDirectory();
  // The compiler is installed above the real folder, not above a link to it.
  const folder = realpathSync(isFolder ? path : dirname(path));
  const file = join(folder, isFolder ? "tsconfig.json" : basename(path));
  if (!existsSync(file)) throw new InputError(`${file} does not exist`);
  return file;
}

/** Walks up from the tsconfig to the nearest installed compiler. */
function findCompiler(configFile: string): string {
  let dir = dirname(configFile);
  for (;;) {
    const candidate = join(dir, "node_modules", ".bin", "tsc");
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new InputError(
    `no TypeScript compiler found above ${dirname(configFile)}. Install it in the project: bun add -d typescript`,
  );
}

interface Resolved {
  readonly options: Record<string, unknown>;
  readonly version: string;
  readonly diagnostics: readonly string[];
}

/** Is the version `a` older than `b`? A pre-release counts as its release. */
function isOlder(a: string, b: string): boolean {
  const [major = 0, minor = 0] = a.split(".").map((part) => Number.parseInt(part, 10));
  const [needMajor = 0, needMinor = 0] = b.split(".").map(Number);
  return major < needMajor || (major === needMajor && minor < needMinor);
}

function resolveOptions(rules: Rules, configFile: string): Resolved {
  const tsc = findCompiler(configFile);
  const run = (args: readonly string[]): string => {
    const child = spawnSync(process.execPath, ["--bun", tsc, ...args], {
      cwd: dirname(configFile),
      encoding: "utf8",
      // The output lists every file of the project.
      maxBuffer: Number.POSITIVE_INFINITY,
    });
    if (child.error !== undefined)
      throw new InputError(`cannot run ${tsc}: ${child.error.message}`);
    return `${child.stdout}\n${child.stderr}`.trim();
  };

  const version = /\d+\.\d+\S*/.exec(run(["--version"]))?.[0];
  if (version === undefined) throw new InputError(`${tsc} does not print its version`);
  const shown = run(["--showConfig", "-p", configFile]);
  const diagnostics = shown
    .split("\n")
    .filter((line) => /error TS\d+/.test(line))
    .map((line) => line.trim());

  let parsed: unknown;
  try {
    parsed = JSON.parse(shown.slice(shown.search(/^\{/m), shown.lastIndexOf("}") + 1));
  } catch {
    // The compiler printed diagnostics instead of a configuration.
  }
  if (!isRecord(parsed) || !isRecord(parsed.compilerOptions)) {
    const removed = rules.removed
      .filter(({ option }) =>
        diagnostics.some((line) => line.includes(`'${option}'`) || line.includes(`'--${option}'`)),
      )
      .map(({ option, instead }) => `\nREMOVED   ${option}: ${instead}`);
    throw new InputError(
      `the compiler gave no option list for ${configFile}, so nothing was audited:\n${shown.slice(0, 2000)}${removed.join("")}`,
    );
  }
  return { options: parsed.compilerOptions, version, diagnostics };
}

function wantedRules(rules: Rules, library: boolean): readonly Rule[] {
  return library ? [...rules.required, ...rules.advised] : rules.required;
}

function isTooNew(rule: Rule, version: string): boolean {
  return rule.since !== undefined && isOlder(version, rule.since);
}

function audit(rules: Rules, resolved: Resolved, library: boolean): Finding[] {
  const findings: Finding[] = [];
  const { options } = resolved;

  for (const rule of wantedRules(rules, library)) {
    const found = options[rule.option];
    if (found === undefined && isTooNew(rule, resolved.version)) continue;
    const hasDefault =
      rule.defaultSince === undefined || !isOlder(resolved.version, rule.defaultSince);
    if (same(found ?? (hasDefault ? rule.defaultValue : false), rule.value)) continue;
    findings.push({
      kind: found === undefined ? "missing" : "weakened",
      option: rule.option,
      found: show(found),
      expected: show(rule.value),
      why: rule.reason,
    });
  }

  for (const weak of rules.weakening) {
    if (weak.option === "strict") continue; // already reported as a required option
    const found = options[weak.option];
    if (found === undefined || !same(found, weak.value)) continue;
    findings.push({
      kind: "weakened",
      option: weak.option,
      found: show(found),
      expected: "not set",
      why: "This turns off a check.",
    });
  }

  for (const gone of rules.removed) {
    const found = options[gone.option];
    if (found === undefined) continue;
    if (gone.values !== undefined && !gone.values.some((value) => same(found, value))) continue;
    findings.push({
      kind: "removed",
      option: gone.option,
      found: show(found),
      expected: "not set",
      why: `Removed in ${rules.checkedAgainst}. ${gone.instead}`,
    });
  }

  // Whatever else the compiler itself refuses in the configuration.
  for (const line of resolved.diagnostics) {
    const named = /Option '([A-Za-z]+)/.exec(line)?.[1] ?? /option '([A-Za-z]+)'/.exec(line)?.[1];
    if (named !== undefined && findings.some((finding) => finding.option === named)) continue;
    findings.push({
      kind: "compiler",
      option: named ?? "(configuration)",
      found: "",
      expected: "",
      why: line,
    });
  }
  return findings;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let project = ".";
  let library = false;
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--library") library = true;
    else if (arg === "--json") json = true;
    else if (arg === "--project") {
      const value = argv[index + 1];
      if (value === undefined) throw new InputError("--project needs a path");
      project = value;
      index += 1;
    } else throw new InputError(`unknown argument ${arg}`);
  }

  const rules = readRules();
  const configFile = findConfig(project);
  const { configs, left } = planAudit(configFile, { configs: [], left: [] }, new Set());
  const notAudited = left.filter((file) => !configs.includes(file));
  if (configs.length === 0)
    throw new InputError(`${configFile} and its references hold no configuration with files`);
  const delegated = configs.length > 1 || configs[0] !== configFile;
  let version = "";
  const findings: Finding[] = [];
  const tooNew = new Set<string>();
  for (const config of configs) {
    const resolved = resolveOptions(rules, config);
    version = resolved.version;
    for (const rule of wantedRules(rules, library))
      if (resolved.options[rule.option] === undefined && isTooNew(rule, version))
        tooNew.add(`${rule.option} needs TypeScript ${rule.since}`);
    for (const finding of audit(rules, resolved, library)) {
      if (delegated) finding.config = config;
      findings.push(finding);
    }
  }

  if (json) {
    console.log(
      JSON.stringify(
        {
          config: configFile,
          audited: configs,
          notAudited,
          tooNew: [...tooNew],
          compiler: version,
          rulesCheckedAgainst: rules.checkedAgainst,
          findings,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`config:   ${configFile}`);
    if (delegated) console.log(`audited:  ${configs.join(", ")} (the root has no file of its own)`);
    console.log(`compiler: TypeScript ${version} (rules checked against ${rules.checkedAgainst})`);
    if (notAudited.length > 0)
      console.log(`not audited: ${notAudited.join(", ")} (referenced; run --project on each)`);
    for (const option of tooNew) console.log(`too new:  ${option}`);
    if (findings.length === 0)
      console.log(
        `ok: every required option${tooNew.size > 0 ? " this compiler knows" : ""} has its value`,
      );
    for (const finding of findings) {
      const where = finding.config === undefined ? "" : `${finding.config}: `;
      if (finding.kind === "compiler") console.log(`COMPILER  ${where}${finding.why}`);
      else {
        console.log(
          `${finding.kind.toUpperCase().padEnd(9)} ${where}${finding.option}: found ${finding.found}, expected ${finding.expected}`,
        );
        console.log(`          ${finding.why}`);
      }
    }
    if (findings.length > 0) console.log(`${findings.length} finding(s)`);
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
