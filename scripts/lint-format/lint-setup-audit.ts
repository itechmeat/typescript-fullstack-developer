#!/usr/bin/env bun
/**
 * Checks the lint and format setup of a project against the rules of the
 * lint-format topic of this skill, and lists every place that breaks one.
 *
 *   bun lint-setup-audit.ts [--root <dir>] [--json]
 *
 * It reads package.json, the Oxlint and Oxfmt configuration files, the
 * hook file, .gitignore and the installed packages. When Oxlint is
 * installed it also asks it for the effective configuration
 * (`oxlint --print-config`), so a TypeScript configuration file is checked
 * too.
 *
 * Checks (the name is printed with each finding):
 *   config-missing       no Oxlint or no Oxfmt configuration file at the root
 *   config-name          a configuration under a name the editor does not find, or a script passing -c
 *   warn-severity        a category, rule or override entry set to "warn"
 *   correctness-off      the correctness category is not "error"
 *   off-without-reason   an "off" entry with no comment on the line above or at the end of its line
 *   plugin-not-enabled   a rule of a plugin that "plugins" does not enable (Oxlint drops it silently)
 *   option-missing       typeAware, denyWarnings or reportUnusedDisableDirectives not set as required
 *   backend              type-aware linting on with no backend installed, or both backends installed
 *   version-range        a lint, format or hook tool not pinned to an exact version
 *   script-name          a script under an old name: check, lint and fmt are run by Bun 1.5 in
 *                        place of its built-in bun check, bun lint and bun fmt; fmt:check and
 *                        check:* are the old names of format:check and verify:*
 *   script-missing       no format:check, lint:check, typecheck, test, verify:fast or verify script
 *   gate-order           verify:fast does not run format:check, lint:check, typecheck in that
 *                        order, verify does not run verify:fast and then test, or verify:full
 *                        does not run verify (scripts called with bun run are followed)
 *   script-flag          a gate script with --quiet, --max-warnings above 0, -A/-W, --fix-suggestions,
 *                        --fix-dangerously, a write-mode formatter, or --disable-nested-config
 *   leftover             an ESLint, Prettier or Biome configuration or script still present
 *   gitignore            .gitignore missing or not ignoring node_modules (Oxlint would lint it)
 *   hook                 the hook file rewrites files (stage_fixed) or runs the formatter in write mode
 *   nested-config        a nested Oxlint configuration that does not extend the root one
 *
 * Exit codes:
 *   0  no finding
 *   1  findings (each is listed as check: file: detail)
 *   2  input error (no package.json, unreadable configuration, bad argument)
 *
 * Results go to stdout, diagnostics to stderr. It changes nothing.
 * Needs only Bun; Oxlint in the project for the effective configuration.
 * Reading: references/lint-format/setup.md, references/lint-format/discipline.md
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const OXLINT_FILES = [".oxlintrc.json", ".oxlintrc.jsonc", "oxlint.config.ts", "oxlint.config.mts"];
const OXFMT_FILES = [".oxfmtrc.json", ".oxfmtrc.jsonc", "oxfmt.config.ts", "oxfmt.config.mts"];
const ODD_CONFIG_NAMES = [
  "oxlint.json",
  ".oxlintrc",
  "oxlintrc.json",
  "oxfmt.json",
  ".oxfmtrc",
  "oxfmtrc.json",
];
const LEFTOVER_FILES = [
  ".eslintrc",
  ".eslintrc.json",
  ".eslintrc.js",
  ".eslintrc.cjs",
  ".eslintrc.yml",
  ".eslintrc.yaml",
  "eslint.config.js",
  "eslint.config.mjs",
  "eslint.config.cjs",
  "eslint.config.ts",
  ".eslintignore",
  ".prettierrc",
  ".prettierrc.json",
  ".prettierrc.js",
  ".prettierrc.cjs",
  ".prettierrc.mjs",
  ".prettierrc.yml",
  ".prettierrc.yaml",
  "prettier.config.js",
  "prettier.config.mjs",
  "prettier.config.cjs",
  ".prettierignore",
  "biome.json",
  "biome.jsonc",
];
const PINNED_PACKAGES = ["oxlint", "oxfmt", "oxlint-tsgolint", "tsrs", "lefthook"];
const DEFAULT_PLUGINS = ["eslint", "typescript", "unicorn", "oxc"];
const FAST_STEPS = ["format:check", "lint:check", "typecheck"];
const GATE_STEPS = [...FAST_STEPS, "test"];
/** Old script names and the names that replace them. */
const RENAMED: Readonly<Record<string, string>> = {
  check: "verify",
  lint: "lint:check",
  fmt: "format",
  "fmt:check": "format:check",
  "check:fast": "verify:fast",
  "check:structure": "verify:structure",
  "check:full": "verify:full",
};
const BUN_BUILTINS = new Set(["check", "lint", "fmt"]);
/** Bun commands that win over a script of the same name when called as bare `bun <name>`. */
const BUN_COMMANDS = new Set([
  "test",
  "build",
  "install",
  "i",
  "add",
  "a",
  "remove",
  "rm",
  "update",
  "x",
  "pm",
  "init",
  "create",
  "c",
  "upgrade",
  "audit",
  "outdated",
  "publish",
  "link",
  "unlink",
  "patch",
  "why",
  "info",
  "ci",
  "exec",
  "repl",
]);
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "dist", "build", "coverage", "out"]);

const USAGE = `Usage: bun lint-setup-audit.ts [--root <dir>] [--json]

Checks the lint and format setup of a project against the rules of the
lint-format topic and lists every finding.

  --root <dir>  the project folder with package.json (default: the current folder)
  --json        print the findings as JSON
  --help        print this text

Exit codes: 0 no finding, 1 findings listed, 2 input error.`;

class InputError extends Error {}

interface Finding {
  readonly check: string;
  readonly file: string;
  readonly detail: string;
}

const findings: Finding[] = [];

function report(check: string, file: string, detail: string): void {
  findings.push({ check, file, detail });
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJsonc(path: string): unknown {
  try {
    const parsed: unknown = Bun.JSONC.parse(readFileSync(path, "utf8"));
    return parsed;
  } catch (error) {
    throw new InputError(
      `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The severity word of a rule value: "off", "warn", "error" or the synonyms. */
function severityOf(value: unknown): string | null {
  const word: unknown = Array.isArray(value) ? (value as unknown[])[0] : value;
  if (word === 0) return "off";
  if (word === 1) return "warn";
  if (word === 2) return "error";
  return typeof word === "string" ? word : null;
}

function isWarn(value: unknown): boolean {
  return severityOf(value) === "warn";
}

function isOff(value: unknown): boolean {
  const word = severityOf(value);
  return word === "off" || word === "allow";
}

function isError(value: unknown): boolean {
  const word = severityOf(value);
  return word === "error" || word === "deny";
}

function pluginOf(rule: string): string {
  const slash = rule.indexOf("/");
  return slash === -1
    ? "eslint"
    : rule.slice(0, slash).replace(/^@typescript-eslint$/, "typescript");
}

/** Checks of the raw configuration file: severities, reasons, plugins, options. */
function auditOxlintFile(root: string, path: string): void {
  const file = relative(root, path);
  const config = readJsonc(path);
  if (!isObject(config)) throw new InputError(`${file} is not a JSON object`);

  const categories = config["categories"];
  if (isObject(categories)) {
    for (const [name, value] of Object.entries(categories)) {
      if (isWarn(value)) report("warn-severity", file, `category ${name} is "warn"`);
    }
    if (!isError(categories["correctness"]))
      report(
        "correctness-off",
        file,
        `categories.correctness is ${JSON.stringify(categories["correctness"] ?? "not set")}, expected "error"`,
      );
  } else {
    report(
      "correctness-off",
      file,
      'no "categories": correctness runs as warnings, which never fail the run',
    );
  }

  const declared = config["plugins"];
  const plugins = new Set(
    Array.isArray(declared)
      ? declared.filter((p): p is string => typeof p === "string")
      : DEFAULT_PLUGINS,
  );
  plugins.add("eslint");
  const checkRules = (rules: unknown, where: string, extra: ReadonlySet<string>): void => {
    if (!isObject(rules)) return;
    for (const [rule, value] of Object.entries(rules)) {
      if (isWarn(value)) report("warn-severity", file, `${where}${rule} is "warn"`);
      const plugin = pluginOf(rule);
      if (!isOff(value) && !plugins.has(plugin) && !extra.has(plugin)) {
        report(
          "plugin-not-enabled",
          file,
          `${where}${rule}: plugin "${plugin}" is not in "plugins", so the rule never runs`,
        );
      }
    }
  };
  checkRules(config["rules"], "", new Set());
  const overrides = config["overrides"];
  if (Array.isArray(overrides)) {
    overrides.forEach((override, index) => {
      if (!isObject(override)) return;
      const own = override["plugins"];
      const extra = new Set(
        Array.isArray(own) ? own.filter((p): p is string => typeof p === "string") : [],
      );
      checkRules(override["rules"], `overrides[${index}] `, extra);
    });
  }

  const options = config["options"];
  const opts = isObject(options) ? options : {};
  if (opts["typeAware"] !== true)
    report(
      "option-missing",
      file,
      "options.typeAware is not true: the type-aware rules do not run",
    );
  if (opts["denyWarnings"] !== true)
    report(
      "option-missing",
      file,
      "options.denyWarnings is not true: a warning would not fail the run",
    );
  if (!isError(opts["reportUnusedDisableDirectives"]))
    report("option-missing", file, 'options.reportUnusedDisableDirectives is not "error"');

  // Reasons: every "off" entry needs a comment above it or at the end of its line.
  const lines = readFileSync(path, "utf8").split("\n");
  lines.forEach((line, index) => {
    for (const entry of line.matchAll(
      /"([^"]+)"\s*:\s*(?:\[\s*)?(?:"(?:off|allow)"|0(?![0-9.]))/g,
    )) {
      const after = line.slice((entry.index ?? 0) + entry[0].length);
      if (/\/\/|\/\*/.test(after)) continue;
      let above = index - 1;
      while (above >= 0 && (lines[above] ?? "").trim() === "") above--;
      const previous = (lines[above] ?? "").trim();
      if (previous.startsWith("//") || previous.endsWith("*/")) continue;
      report(
        "off-without-reason",
        `${file}:${index + 1}`,
        `"${entry[1]}" is off with no reason above it`,
      );
    }
  });
}

/** Checks of the configuration Oxlint will apply, also for a TypeScript file. */
function auditEffective(root: string, file: string): void {
  const bin = join(root, "node_modules", ".bin", "oxlint");
  if (!existsSync(bin)) {
    report(
      "config-missing",
      "package.json",
      "oxlint is not installed in node_modules; run bun install",
    );
    return;
  }
  const run = spawnSync(bin, ["--print-config"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  let config: unknown;
  try {
    config = JSON.parse(run.stdout);
  } catch {
    report(
      "config-missing",
      file,
      `oxlint --print-config failed: ${(run.stderr || run.stdout).trim().split("\n")[0] ?? ""}`,
    );
    return;
  }
  if (!isObject(config)) return;
  const options = isObject(config["options"]) ? config["options"] : {};
  if (file.endsWith(".ts") || file.endsWith(".mts")) {
    if (options["typeAware"] !== true)
      report("option-missing", file, "typeAware is not on in the effective configuration");
    if (options["denyWarnings"] !== true)
      report("option-missing", file, "denyWarnings is not on in the effective configuration");
    const categories = isObject(config["categories"]) ? config["categories"] : {};
    if (!isError(categories["correctness"]))
      report("correctness-off", file, "correctness is not an error in the effective configuration");
    const warned = Object.entries(isObject(config["rules"]) ? config["rules"] : {})
      .filter(([, value]) => isWarn(value))
      .map(([rule]) => rule);
    if (warned.length > 0) {
      const shown = warned.slice(0, 5).join(", ");
      report(
        "warn-severity",
        file,
        `${warned.length} rules are "warn" in the effective configuration (${shown}${warned.length > 5 ? ", ..." : ""})`,
      );
    }
  }
}

/**
 * The scripts a script calls through a package manager, in the order they
 * run, followed into the scripts they call (depth first, each name once per
 * path). Tools called directly are not scripts and do not appear.
 */
function calledScripts(
  scripts: Record<string, unknown>,
  name: string,
  path: readonly string[] = [],
): string[] {
  const body = scripts[name];
  if (typeof body !== "string" || path.includes(name)) return [];
  const out: string[] = [];
  for (const match of body.matchAll(
    /(?:^|[\s;&|(])(bun|npm|pnpm|yarn)\s+(?:--?[\w-]+(?:=\S+)?\s+)*(run\s+)?(?:--?[\w-]+(?:=\S+)?\s+)*([\w:.-]+)/g,
  )) {
    const called = match[3] ?? "";
    if (typeof scripts[called] !== "string") continue;
    // Bare `bun test` or `bun build` is the built-in, not the script.
    if (match[1] === "bun" && match[2] === undefined && BUN_COMMANDS.has(called)) continue;
    out.push(called, ...calledScripts(scripts, called, [...path, name]));
  }
  return out;
}

/** Reports gate-order when `name` exists and does not run `steps` in that order. */
function checkOrder(
  scripts: Record<string, unknown>,
  name: string,
  steps: readonly string[],
): boolean {
  if (typeof scripts[name] !== "string") return true;
  const called = calledScripts(scripts, name);
  let from = 0;
  for (const step of steps) {
    const at = called.indexOf(step, from);
    if (at === -1) {
      report(
        "gate-order",
        "package.json",
        `"${name}" runs ${called.length === 0 ? "no script" : called.join(", ")}; expected ${steps.join(", ")} in that order, each as bun run <script>`,
      );
      return false;
    }
    from = at + 1;
  }
  return true;
}

function auditPackage(root: string, pkg: Record<string, unknown>, typeAware: boolean): void {
  const deps: Record<string, unknown> = {
    ...(isObject(pkg["dependencies"]) ? pkg["dependencies"] : {}),
    ...(isObject(pkg["devDependencies"]) ? pkg["devDependencies"] : {}),
  };
  for (const name of PINNED_PACKAGES) {
    const version = deps[name];
    if (
      typeof version === "string" &&
      !/^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(version)
    ) {
      report("version-range", "package.json", `${name} is "${version}", expected an exact version`);
    }
  }
  if (deps["oxlint"] === undefined)
    report("config-missing", "package.json", "oxlint is not a dependency");
  if (deps["oxfmt"] === undefined)
    report("config-missing", "package.json", "oxfmt is not a dependency");
  const hasTsgolint = deps["oxlint-tsgolint"] !== undefined;
  const hasTsrs = deps["tsrs"] !== undefined;
  if (typeAware && !hasTsgolint && !hasTsrs)
    report(
      "backend",
      "package.json",
      "type-aware linting is on but neither oxlint-tsgolint nor tsrs is a dependency",
    );
  if (hasTsgolint && hasTsrs)
    report(
      "backend",
      "package.json",
      "both oxlint-tsgolint and tsrs are dependencies; Oxlint uses tsrs",
    );
  for (const name of ["eslint", "prettier", "@biomejs/biome"]) {
    if (deps[name] !== undefined)
      report("leftover", "package.json", `${name} is still a dependency`);
  }

  const scripts = isObject(pkg["scripts"]) ? pkg["scripts"] : {};
  for (const [old, replacement] of Object.entries(RENAMED)) {
    if (typeof scripts[old] !== "string") continue;
    const why = BUN_BUILTINS.has(old)
      ? `Bun 1.5 runs it in place of the built-in bun ${old}${old === "check" ? ', so "typecheck": "bun check" runs this script' : ""}`
      : "the gate scripts are named format:* and verify:*";
    report("script-name", "package.json", `script "${old}": ${why}; rename it to "${replacement}"`);
  }
  for (const name of [...GATE_STEPS, "verify:fast", "verify"]) {
    if (typeof scripts[name] !== "string")
      report("script-missing", "package.json", `no "${name}" script`);
  }
  checkOrder(scripts, "verify:fast", FAST_STEPS);
  if (checkOrder(scripts, "verify", ["verify:fast", "test"]))
    checkOrder(scripts, "verify", GATE_STEPS);
  if (typeof scripts["verify:full"] === "string") checkOrder(scripts, "verify:full", ["verify"]);
  for (const [name, value] of Object.entries(scripts)) {
    if (typeof value !== "string") continue;
    const writes = /(^|:)fix$|^fmt$|^format$/.test(name);
    if (/\boxlint\b/.test(value)) {
      if (/\s(-c|--config)[\s=]/.test(value))
        report(
          "config-name",
          "package.json",
          `script "${name}" passes -c: the editor and nested lookup do not see that file`,
        );
      if (/\s--quiet\b/.test(value))
        report("script-flag", "package.json", `script "${name}" hides warnings with --quiet`);
      const max = /--max-warnings[\s=]+([0-9]+)/.exec(value);
      if (max !== null && Number(max[1]) > 0)
        report("script-flag", "package.json", `script "${name}" allows ${max[1]} warnings`);
      if (/\s(-A|-W|--allow|--warn)[\s=]/.test(value))
        report("script-flag", "package.json", `script "${name}" lowers rules on the command line`);
      if (/--fix-(suggestions|dangerously)/.test(value))
        report(
          "script-flag",
          "package.json",
          `script "${name}" applies fixes that may change behaviour`,
        );
      if (/--disable-nested-config/.test(value))
        report("script-flag", "package.json", `script "${name}" disables nested configuration`);
    }
    if (/\boxfmt\b/.test(value) && /\s(-c|--config)[\s=]/.test(value))
      report("config-name", "package.json", `script "${name}" passes -c to oxfmt`);
    if (
      !writes &&
      /\boxfmt\b/.test(value) &&
      !/--check|--list-different/.test(value) &&
      name !== "prepare"
    ) {
      report(
        "script-flag",
        "package.json",
        `script "${name}" runs oxfmt in write mode; a check must use --check`,
      );
    }
    if (/\b(eslint|prettier|biome)\b/.test(value))
      report(
        "leftover",
        "package.json",
        `script "${name}" still runs ${/\beslint\b/.test(value) ? "eslint" : /\bprettier\b/.test(value) ? "prettier" : "biome"}`,
      );
  }
}

function findNested(root: string, dir: string, out: string[]): void {
  for (const name of readdirSync(dir).toSorted()) {
    if (SKIPPED_FOLDERS.has(name)) continue;
    const path = join(dir, name);
    let stat;
    try {
      stat = statSync(path);
    } catch {
      continue;
    }
    if (stat.isDirectory()) findNested(root, path, out);
    else if (dir !== root && OXLINT_FILES.includes(name)) out.push(path);
  }
}

function auditNested(root: string): void {
  const nested: string[] = [];
  findNested(root, root, nested);
  for (const path of nested) {
    const file = relative(root, path);
    if (path.endsWith(".ts") || path.endsWith(".mts")) {
      if (!/extends\s*:/.test(readFileSync(path, "utf8")))
        report(
          "nested-config",
          file,
          "does not extend the root configuration: the root rules do not apply below it",
        );
      continue;
    }
    const config = readJsonc(path);
    const extendsList = isObject(config) ? config["extends"] : undefined;
    if (!Array.isArray(extendsList) || extendsList.length === 0) {
      report(
        "nested-config",
        file,
        "does not extend the root configuration: the root rules do not apply below it",
      );
    }
  }
}

function auditFiles(root: string): { oxlintFile: string | null } {
  const oxlintFile = OXLINT_FILES.find((name) => existsSync(join(root, name))) ?? null;
  const oxfmtFile = OXFMT_FILES.find((name) => existsSync(join(root, name))) ?? null;
  if (oxlintFile === null)
    report(
      "config-missing",
      ".",
      "no .oxlintrc.json: Oxlint runs correctness as warnings and never fails",
    );
  if (oxfmtFile === null)
    report("config-missing", ".", "no .oxfmtrc.json: the formatter options are not recorded");
  for (const name of ODD_CONFIG_NAMES) {
    if (existsSync(join(root, name)))
      report("config-name", name, "not a name Oxlint or Oxfmt finds by itself; rename it");
  }
  for (const name of LEFTOVER_FILES) {
    if (existsSync(join(root, name)))
      report("leftover", name, "a configuration of a replaced tool");
  }
  const gitignore = join(root, ".gitignore");
  if (!existsSync(gitignore)) {
    report(
      "gitignore",
      ".",
      "no .gitignore: Oxlint skips node_modules only because .gitignore names it",
    );
  } else if (!/^\/?node_modules\/?\s*$/m.test(readFileSync(gitignore, "utf8"))) {
    report("gitignore", ".gitignore", "does not name node_modules");
  }
  for (const name of ["lefthook.yml", "lefthook.yaml", ".lefthook.yml"]) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    if (/stage_fixed:\s*true/.test(text))
      report("hook", name, "stage_fixed: true commits files the author never saw");
    for (const line of text.split("\n")) {
      if (/^\s*(?:-\s*)?run:.*\boxfmt\b/.test(line) && !/--check|--list-different/.test(line))
        report("hook", name, `the hook formats in write mode: ${line.trim()}`);
    }
  }
  return { oxlintFile };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let json = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--root") {
      const next = argv[++index];
      if (next === undefined) throw new InputError("--root needs a value");
      root = resolve(next);
    } else if (arg === "--json") json = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) throw new InputError(`no package.json in ${root}`);
  const pkg = readJsonc(pkgPath);
  if (!isObject(pkg)) throw new InputError("package.json is not a JSON object");

  const { oxlintFile } = auditFiles(root);
  let typeAware = false;
  if (oxlintFile !== null) {
    const path = join(root, oxlintFile);
    if (oxlintFile.endsWith(".json") || oxlintFile.endsWith(".jsonc")) {
      auditOxlintFile(root, path);
      const config = readJsonc(path);
      typeAware =
        isObject(config) && isObject(config["options"]) && config["options"]["typeAware"] === true;
    } else {
      typeAware = /typeAware\s*:\s*true/.test(readFileSync(path, "utf8"));
    }
    auditEffective(root, oxlintFile);
  }
  auditPackage(root, pkg, typeAware);
  auditNested(root);

  if (json) {
    console.log(JSON.stringify({ root, findings }, null, 2));
  } else {
    for (const finding of findings)
      console.log(`${finding.check}: ${finding.file}: ${finding.detail}`);
    if (findings.length === 0) console.error("lint-setup-audit: no finding");
  }
  return findings.length > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`lint-setup-audit: ${error.message}`);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
