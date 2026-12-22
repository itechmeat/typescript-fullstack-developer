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
 * A root tsconfig with `"files": []` and `references` (the Vite and PWA
 * layout) holds no file and no checked option of its own. The audit then
 * audits every referenced configuration (a reference to a folder means its
 * tsconfig.json) and prefixes each finding with the configuration it is
 * in; a referenced file that does not exist is an input error, as it is
 * for the compiler.
 * --library  also require the options advised for a published library.
 * --json     print one JSON object instead of text.
 *
 * Exit codes:
 *   0  every required option has its value and no removed option is set
 *   1  at least one finding (each is listed)
 *   2  input error (no tsconfig, no compiler in the project, bad argument,
 *      or the compiler refused the configuration and no option list could
 *      be read)
 *
 * Needs: Bun, and TypeScript installed in the project. It reads files and
 * changes nothing.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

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
      const { option, value, defaultValue, reason } = entry;
      if (
        typeof option !== "string" ||
        !isScalar(value) ||
        !isScalar(defaultValue) ||
        typeof reason !== "string"
      )
        throw broken(`an entry of "${key}" needs option, value, defaultValue and reason`);
      return { option, value, defaultValue, reason };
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

/**
 * The configurations a root delegates to: its references, when it lists no
 * file of its own (`"files": []` and no `include`). Otherwise just the root.
 */
function configsToAudit(root: string): string[] {
  let raw: unknown;
  try {
    raw = Bun.JSONC.parse(readFileSync(root, "utf8"));
  } catch (error) {
    throw new InputError(`${root} is not valid JSON with comments: ${messageOf(error)}`);
  }
  if (!isRecord(raw)) return [root];
  const config = raw;
  const noFiles =
    Array.isArray(config.files) && config.files.length === 0 && config.include === undefined;
  if (!noFiles || !Array.isArray(config.references) || config.references.length === 0)
    return [root];
  return config.references.map((reference: unknown) => {
    const path = isRecord(reference) ? reference.path : undefined;
    if (typeof path !== "string") throw new InputError(`${root}: a reference without a path`);
    const target = resolve(dirname(root), path);
    const file =
      existsSync(target) && statSync(target).isDirectory() ? join(target, "tsconfig.json") : target;
    if (!existsSync(file))
      throw new InputError(`${root} references ${path}, and ${file} does not exist`);
    return file;
  });
}

function findConfig(project: string): string {
  const path = resolve(project);
  if (!existsSync(path)) throw new InputError(`${path} does not exist`);
  const file = statSync(path).isDirectory() ? join(path, "tsconfig.json") : path;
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

function resolveOptions(configFile: string): Resolved {
  const tsc = findCompiler(configFile);
  const run = (args: readonly string[]) =>
    spawnSync(process.execPath, ["--bun", tsc, ...args], {
      cwd: dirname(configFile),
      encoding: "utf8",
    });

  const version = run(["--version"])
    .stdout.trim()
    .replace(/^Version\s+/, "");
  const shown = run(["--showConfig", "-p", configFile]);
  const text = shown.stdout.trim();
  const diagnostics = `${shown.stdout}\n${shown.stderr}`
    .split("\n")
    .filter((line) => /error TS\d+/.test(line))
    .map((line) => line.trim());

  let options: Record<string, unknown> = {};
  const start = text.indexOf("{");
  if (start >= 0) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start));
      if (isRecord(parsed) && isRecord(parsed.compilerOptions)) options = parsed.compilerOptions;
    } catch {
      // The compiler printed diagnostics instead of a configuration.
    }
  }
  if (start < 0 && diagnostics.length === 0) {
    throw new InputError(
      `the compiler printed no configuration for ${configFile}:\n${shown.stderr || shown.stdout}`,
    );
  }
  return { options, version, diagnostics };
}

function audit(rules: Rules, resolved: Resolved, library: boolean): Finding[] {
  const findings: Finding[] = [];
  const { options } = resolved;
  const strictOff = options["strict"] === false;

  const wanted = library ? [...rules.required, ...rules.advised] : rules.required;
  for (const rule of wanted) {
    const found = options[rule.option];
    const effective = found === undefined ? rule.defaultValue : found;
    if (same(effective, rule.value)) continue;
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
      why: strictOff
        ? "A check is turned off, and strict is off as well."
        : "This turns off a check that strict would otherwise run.",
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
  const configs = configsToAudit(configFile);
  const delegated = configs.length > 1 || configs[0] !== configFile;
  let version = "";
  const findings: Finding[] = [];
  for (const config of configs) {
    const resolved = resolveOptions(config);
    version = resolved.version;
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
    if (findings.length === 0) console.log("ok: every required option has its value");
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
