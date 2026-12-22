#!/usr/bin/env bun
/**
 * Checks a project that tests with Vitest against the rules of
 * references/vitest/ and lists every place that breaks one: the packages
 * and their versions, the package.json scripts, the Vitest config, the
 * guard against `bun test`, `.gitignore`, and imports of entry points that
 * Vitest 5 removed. Options that Vitest 5.1 no longer honours are read from
 * assets/vitest/audit-rules.json.
 *
 *   bun vitest-audit.ts [--root <dir>] [--rules <file>] [--json] [--strict]
 *
 * Each finding names a rule, its severity, the file and what is wrong.
 * Errors cause a known failure: a run that does not start, an option that
 * is silently ignored, a script that runs another runner, a snapshot
 * rewritten in CI. Warnings are defaults this topic recommends.
 *
 * The config is read as text, not executed. A config that builds its
 * options in a function or imports them from another file is checked only
 * as far as its text shows; read the findings, they are candidates.
 *
 * Exit codes:
 *   0  no error (warnings may be printed); with --strict, no finding at all
 *   1  at least one error; with --strict, at least one finding
 *   2  input error (no package.json, an unreadable rule file, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun vitest-audit.ts [options]

Checks a project that tests with Vitest against the rules of references/vitest/.

  --root <dir>    the project folder (default: the current directory)
  --rules <file>  the rule list (default: assets/vitest/audit-rules.json of this skill)
  --json          print the findings as JSON
  --strict        exit 1 on warnings too
  --help          print this text

Exit codes: 0 no error, 1 errors found (or any finding with --strict), 2 input error.`;

type Severity = "error" | "warn";

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly message: string;
}

interface ConfigRule {
  readonly id: string;
  readonly pattern: string;
  readonly severity: Severity;
  readonly effect: string;
  readonly use: string;
}

interface ImportRule {
  readonly id: string;
  readonly module: string;
  readonly severity: Severity;
  readonly use: string;
}

interface Rules {
  readonly checkedAgainst: string;
  readonly configRules: readonly ConfigRule[];
  readonly importRules: readonly ImportRule[];
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const CONFIG_NAMES = ["vitest.config", "vite.config"].flatMap((base) =>
  ["ts", "mts", "cts", "js", "mjs", "cjs"].map((ext) => `${base}.${ext}`),
);
const SKIPPED_FOLDERS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec)(-d)?\.[cm]?[jt]sx?$/;
const COVERAGE_PACKAGES = ["@vitest/coverage-v8", "@vitest/coverage-istanbul"];
const BROWSER_PACKAGES = [
  "@vitest/browser-playwright",
  "@vitest/browser-preview",
  "@vitest/browser-webdriverio",
];

function parseArgs(argv: readonly string[]) {
  const options = { root: ".", rules: "", json: false, strict: false, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = (): string => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === "--root") options.root = value();
    else if (arg === "--rules") options.rules = value();
    else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return options;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}

function readJson(path: string): unknown {
  const text = readText(path);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new InputError(`cannot parse ${path}: ${messageOf(error)}`);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isSeverity = (value: unknown): value is Severity => value === "error" || value === "warn";

function isConfigRule(value: unknown): value is ConfigRule {
  if (!isRecord(value)) return false;
  const { id, pattern, severity, effect, use } = value;
  return (
    typeof id === "string" &&
    typeof pattern === "string" &&
    isSeverity(severity) &&
    typeof effect === "string" &&
    typeof use === "string"
  );
}

function isImportRule(value: unknown): value is ImportRule {
  if (!isRecord(value)) return false;
  const { id, module, severity, use } = value;
  return (
    typeof id === "string" &&
    typeof module === "string" &&
    isSeverity(severity) &&
    typeof use === "string"
  );
}

/** The pattern of a config rule as a RegExp, or an input error that names the rule. */
function compilePattern(path: string, rule: ConfigRule): RegExp {
  try {
    return new RegExp(rule.pattern);
  } catch (error) {
    throw new InputError(`${path}: rule ${rule.id} has a bad pattern: ${messageOf(error)}`);
  }
}

function loadRules(path: string): Rules {
  const data = readJson(path);
  if (!isRecord(data) || !Array.isArray(data.configRules) || !Array.isArray(data.importRules)) {
    throw new InputError(`${path} is not a rule list: configRules and importRules are required`);
  }
  const { checkedAgainst, configRules, importRules } = data;
  if (
    typeof checkedAgainst !== "string" ||
    !configRules.every(isConfigRule) ||
    !importRules.every(isImportRule)
  ) {
    throw new InputError(`${path} is not a rule list: checkedAgainst or a rule has another shape`);
  }
  for (const rule of configRules) compilePattern(path, rule);
  return { checkedAgainst, configRules, importRules };
}

/** Removes comments, so a rule never fires on an explanation. Strings are kept. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function walk(dir: string, into: string[]): void {
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".") || SKIPPED_FOLDERS.has(name)) continue;
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, into);
    else if (CODE_FILE.test(name)) into.push(path);
  }
}

function installedVersion(root: string, name: string): string | undefined {
  const path = join(root, "node_modules", name, "package.json");
  if (!existsSync(path)) return undefined;
  const data = readJson(path);
  return isRecord(data) && typeof data.version === "string" ? data.version : undefined;
}

const majorOf = (version: string): number | undefined => {
  const match = /(\d+)\./.exec(version);
  return match?.[1] === undefined ? undefined : Number(match[1]);
};

function audit(root: string, rules: Rules): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: string, severity: Severity, file: string, message: string) =>
    findings.push({ rule, severity, file, message });

  const packagePath = join(root, "package.json");
  if (!existsSync(packagePath)) throw new InputError(`no package.json in ${root}`);
  const pkg = readJson(packagePath);
  if (!isRecord(pkg)) throw new InputError(`${packagePath} is not an object`);
  const deps = {
    ...(isRecord(pkg.dependencies) ? pkg.dependencies : {}),
    ...(isRecord(pkg.devDependencies) ? pkg.devDependencies : {}),
  };
  const has = (name: string) => name in deps;
  const scripts: Record<string, string> = {};
  if (isRecord(pkg.scripts)) {
    for (const [name, command] of Object.entries(pkg.scripts))
      if (typeof command === "string") scripts[name] = command;
  }

  // Packages and versions ---------------------------------------------------
  if (!has("vitest")) {
    add(
      "vitest-missing",
      "error",
      "package.json",
      "vitest is not a dependency; this audit is for projects that test with Vitest",
    );
    return findings;
  }
  const vitestVersion = installedVersion(root, "vitest") ?? String(deps.vitest);
  const vitestMajor = majorOf(vitestVersion);
  if (vitestMajor !== undefined && vitestMajor < 5) {
    add(
      "vitest-old-major",
      "warn",
      "package.json",
      `vitest ${vitestVersion}: the rules of this topic are written for Vitest 5.1; read the migration guide before applying them`,
    );
  }
  const installedVitest = installedVersion(root, "vitest");
  if (installedVitest !== undefined) {
    for (const name of Object.keys(deps).filter((dep) => dep.startsWith("@vitest/"))) {
      const version = installedVersion(root, name);
      if (version !== undefined && version !== installedVitest) {
        add(
          "vitest-family-mismatch",
          "error",
          "package.json",
          `${name} ${version} next to vitest ${installedVitest}: install the same version of every vitest package`,
        );
      }
    }
  }

  // Scripts ------------------------------------------------------------------
  const test = scripts.test;
  if (test === undefined) {
    add(
      "test-script-missing",
      "error",
      "package.json",
      'no "test" script; `bun run test` must start Vitest',
    );
  } else if (!/\bvitest\b/.test(test)) {
    add(
      "test-script-not-vitest",
      "error",
      "package.json",
      `"test" is \`${test}\`, which does not start Vitest`,
    );
  } else if (
    /\bvitest(\s*$|\s+-)/.test(test) &&
    !/\bvitest\s+(run|--run)\b/.test(test) &&
    !/--run\b/.test(test)
  ) {
    add(
      "test-script-watch",
      "warn",
      "package.json",
      `"test" is \`${test}\`: in a terminal it starts watch mode and never ends; use \`vitest run\``,
    );
  }
  for (const [name, command] of Object.entries(scripts)) {
    if (/\bbun\s+test\b/.test(command)) {
      add(
        "bun-test-in-script",
        "error",
        "package.json",
        `script "${name}" runs \`bun test\`, which is Bun's runner, not Vitest; use \`vitest run\``,
      );
    }
    if (/(^|\s)(-u|--update)(\s|=|$)/.test(command) && /\bvitest\b/.test(command)) {
      add(
        "update-in-script",
        "error",
        "package.json",
        `script "${name}" passes -u/--update: it rewrites snapshots on every run, also in CI`,
      );
    }
  }

  // Bun guard ----------------------------------------------------------------
  const bunfigPath = join(root, "bunfig.toml");
  const bunfig = existsSync(bunfigPath) ? readText(bunfigPath) : "";
  const preloads = [...bunfig.matchAll(/["']([^"']+\.[cm]?[jt]s)["']/g)].map(
    (match) => match[1] ?? "",
  );
  const guarded = preloads.some((file) => {
    const path = join(root, file);
    return (
      existsSync(path) && /bun run test/.test(readText(path)) && /throw\b/.test(readText(path))
    );
  });
  if (!guarded) {
    add(
      "bun-test-guard-missing",
      "warn",
      existsSync(bunfigPath) ? "bunfig.toml" : "package.json",
      "`bun test` would run the Vitest files under Bun's runner; preload templates/vitest/bun-test-guard.ts",
    );
  }

  // Config -------------------------------------------------------------------
  const configName = CONFIG_NAMES.find((name) => existsSync(join(root, name)));
  const configRaw = configName === undefined ? "" : readText(join(root, configName));
  const config = stripComments(configRaw);
  const configFile = configName ?? "vitest.config.ts";
  if (configName === undefined) {
    add(
      "config-missing",
      "warn",
      configFile,
      "no vitest.config or vite.config: every option is at its default (no restore of mocks, no fixed time zone)",
    );
  }
  for (const rule of rules.configRules) {
    if (new RegExp(rule.pattern).test(config)) {
      add(rule.id, rule.severity, configFile, `${rule.effect}; use ${rule.use}`);
    }
  }
  const option = (name: string, value: string) =>
    new RegExp(`\\b${name}\\s*:\\s*${value}\\b`).test(config);
  if (option("globals", "true")) {
    add(
      "globals-on",
      "warn",
      configFile,
      "globals: true hides where describe, test and vi come from; import them from vitest",
    );
  }
  if (option("allowOnly", "true")) {
    add(
      "allow-only-on",
      "error",
      configFile,
      "allowOnly: true lets a committed .only narrow the CI run without failing it",
    );
  }
  if (/\bretry\s*:\s*([1-9]|\{)/.test(config)) {
    add(
      "global-retry",
      "warn",
      configFile,
      "retry in the config makes every flaky test pass silently; retry one named test with a reason, or none",
    );
  }
  if (option("passWithNoTests", "true")) {
    add(
      "pass-with-no-tests",
      "warn",
      configFile,
      "passWithNoTests: true turns a wrong include pattern into a green run",
    );
  }
  if (option("clearMocks", "false")) {
    add(
      "clear-mocks-off",
      "warn",
      configFile,
      "clearMocks: false lets the calls of one test reach the next",
    );
  }
  if (option("isolate", "false")) {
    add(
      "isolate-off",
      "warn",
      configFile,
      "isolate: false shares module state between files; keep it only with a shuffled run that passes (vitest doctor checks it)",
    );
  }
  if (/\benvironment\s*:\s*["'](jsdom|happy-dom)["']/.test(config)) {
    add(
      "dom-emulation",
      "warn",
      configFile,
      "a DOM emulation is configured; component tests run in browser mode by default (references/vitest/browser-mode.md)",
    );
  }
  const tzInEnv = /\benv\s*:\s*\{[^}]*\bTZ\b/.test(config);
  const tzFixed =
    /process\.env\.TZ\s*=/.test(config) ||
    Object.values(scripts).some((command) => /\bTZ=/.test(command));
  if (tzInEnv && !tzFixed && /\bpool\s*:\s*["'](threads|vmThreads)["']/.test(config)) {
    add(
      "tz-in-threads",
      "error",
      configFile,
      "TZ set through test.env does not reach worker threads; set process.env.TZ at the top of the config",
    );
  } else if (!tzInEnv && !tzFixed) {
    add(
      "tz-not-fixed",
      "warn",
      configFile,
      "the time zone of the run is the machine's; set process.env.TZ in the config",
    );
  }
  const coverageBlock = /\bcoverage\s*:\s*\{/.test(config);
  const coverageUsed =
    coverageBlock || Object.values(scripts).some((command) => /--coverage\b/.test(command));
  if (coverageUsed && !COVERAGE_PACKAGES.some(has)) {
    add(
      "coverage-provider-missing",
      "error",
      "package.json",
      "coverage is used but no @vitest/coverage-v8 is installed",
    );
  }
  if (coverageBlock && !/\bcoverage\s*:\s*\{[\s\S]*?\binclude\s*:/.test(config)) {
    add(
      "coverage-no-include",
      "warn",
      configFile,
      "coverage without include reports only files a test imported; untested files are missing from the total",
    );
  }
  const browserUsed =
    /\bbrowser\s*:\s*\{/.test(config) ||
    Object.values(scripts).some((command) => /--browser\b/.test(command));
  if (browserUsed && !BROWSER_PACKAGES.some(has)) {
    add(
      "browser-provider-missing",
      "error",
      "package.json",
      "browser mode is configured but no provider package is installed; add @vitest/browser-playwright",
    );
  }
  if (browserUsed && /\bbrowser\s*:\s*\{/.test(config) && !option("headless", "true")) {
    add(
      "browser-headed",
      "warn",
      configFile,
      "browser.headless is true only in CI by default; a run outside CI opens a window, which an agent cannot use",
    );
  }
  const projects = /\bprojects\s*:\s*\[/.test(config);
  if (
    projects &&
    !/\btypecheck\s*:\s*\{/.test(config) &&
    Object.values(scripts).some((command) => /--typecheck\b/.test(command))
  ) {
    add(
      "typecheck-flag-ignored",
      "warn",
      "package.json",
      "with test.projects, the --typecheck flag runs no type tests in Vitest 5.1.2; set typecheck.enabled in the config or check *.test-d.ts with tsc",
    );
  }

  // Test hygiene that the config must answer --------------------------------
  const files: string[] = [];
  walk(root, files);
  const tests = files.filter((file) => TEST_FILE.test(file));
  const uses = (pattern: RegExp) => tests.some((file) => pattern.test(readText(file)));
  if (!option("restoreMocks", "true") && uses(/\bvi\.spyOn\(/)) {
    add(
      "restore-mocks-off",
      "warn",
      configFile,
      "tests use vi.spyOn but restoreMocks is off: a spy stays active in the next test",
    );
  }
  if (!option("unstubEnvs", "true") && uses(/\bvi\.stubEnv\(/)) {
    add(
      "unstub-envs-off",
      "warn",
      configFile,
      "tests use vi.stubEnv but unstubEnvs is off: the value stays for the next test",
    );
  }
  if (!option("unstubGlobals", "true") && uses(/\bvi\.stubGlobal\(/)) {
    add(
      "unstub-globals-off",
      "warn",
      configFile,
      "tests use vi.stubGlobal but unstubGlobals is off: the stub stays for the next test",
    );
  }

  // .gitignore ---------------------------------------------------------------
  const gitignorePath = join(root, ".gitignore");
  if (existsSync(gitignorePath) && !/^\/?\.vitest\/?\s*$/m.test(readText(gitignorePath))) {
    add(
      "gitignore-vitest",
      "warn",
      ".gitignore",
      "no .vitest entry: reports, blobs, attachments and traces are written there",
    );
  }

  // Imports of removed entry points -----------------------------------------
  for (const file of files) {
    const code = stripComments(readText(file));
    for (const rule of rules.importRules) {
      const escaped = rule.module.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      if (new RegExp(`(from|import|mock)\\s*\\(?\\s*["']${escaped}["']`).test(code)) {
        add(
          rule.id,
          rule.severity,
          relative(root, file),
          `imports ${rule.module}; use ${rule.use}`,
        );
      }
    }
  }

  return findings;
}

function main(): number {
  const options = parseArgs(Bun.argv.slice(2));
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const root = resolve(options.root);
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new InputError(`not a folder: ${root}`);
  const rulesPath =
    options.rules === ""
      ? join(dirname(dirname(import.meta.dir)), "assets", "vitest", "audit-rules.json")
      : resolve(options.rules);
  const rules = loadRules(rulesPath);
  const findings = audit(root, rules);
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;

  if (options.json) {
    console.log(
      JSON.stringify(
        { root, checkedAgainst: rules.checkedAgainst, errors, warnings, findings },
        null,
        2,
      ),
    );
  } else {
    for (const finding of findings) {
      console.log(
        `${finding.severity.padEnd(5)} ${finding.rule}  ${finding.file}: ${finding.message}`,
      );
    }
    console.log(
      `${basename(root)}: ${errors} error(s), ${warnings} warning(s) (rules for ${rules.checkedAgainst})`,
    );
  }
  if (errors > 0) return 1;
  return options.strict && warnings > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exitCode = 2;
  } else {
    throw error;
  }
}
