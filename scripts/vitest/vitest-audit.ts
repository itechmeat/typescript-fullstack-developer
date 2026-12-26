#!/usr/bin/env bun
/**
 * Checks a project that tests with Vitest against the rules of
 * references/vitest/ and lists every place that breaks one: the packages
 * and their versions, the package.json scripts, the Vitest config, the
 * guard against `bun test`, `.gitignore`, and imports of entry points that
 * Vitest 5 removed. Options that Vitest 5.1 no longer honours are read from
 * assets/vitest/audit-rules.json.
 *
 *   bun vitest-audit.ts [<dir> | --root <dir>] [--rules <file>] [--skip <rule>]... [--json] [--strict]
 *
 * Each finding names a rule, its severity, the file and what is wrong.
 * Errors cause a known failure: a run that does not start, an option that
 * is silently ignored, a script that runs another runner, a snapshot
 * rewritten in CI. Warnings are defaults this topic recommends. --skip leaves a rule
 * out, for a project that chose otherwise; it may be given several times, an unknown rule
 * is an input error, and stderr and `skipped` in the JSON name what was left out.
 *
 * jsdom or happy-dom as the environment is a choice and no finding. It is one
 * (`dom-emulation`) where the package also has the browser mode, installed or
 * configured: two environments then stand side by side for the same job.
 *
 * The config is read as text, not executed: the vitest.config or
 * vite.config of the folder and each file a script names with --config.
 * Only options written out in a `test: { ... }` object are seen; those behind
 * a variable, a spread or an import are not. What the script knows it left
 * out, such as the packages of a workspace, it prints as "not checked". A
 * version behind `catalog:` is read from the workspace around the package.
 *
 * At the root of a workspace where only the packages use Vitest nothing can be
 * checked: that is exit 2, and the message names the packages.
 *
 * Vite+ (`vite-plus`) brings its own Vitest: a project that lists it and not
 * vitest is not audited, and that is said. The guard against `bun test` is
 * asked for only where Bun is used: a Bun lock file, a bunfig.toml,
 * `packageManager` or a script.
 *
 * In a project older than an entry of the rule list, a removed option or
 * entry point is a warning: it fails after the upgrade.
 *
 * Exit codes:
 *   0  no error (warnings may be printed); with --strict, no finding at all
 *   1  at least one error; with --strict, at least one finding
 *   2  input error (no package.json, a file that cannot be read or parsed, bad argument,
 *      an unknown rule, a workspace root whose packages have Vitest and it does not)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { skippedRules, tellSkipped } from "../architecture/source.ts";
import { packagesWith, workspaceAround, workspaceAt, wrongFolder } from "../vite/workspace.ts";
import {
  entriesOf,
  InputError,
  listFiles,
  messageOf,
  partsOf,
  readCode,
  readText,
  runMain,
} from "./test-smells.ts";
import type { Code } from "./test-smells.ts";

const USAGE = `Usage: bun vitest-audit.ts [<dir>] [options]

Checks a project that tests with Vitest against the rules of references/vitest/.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --rules <file>  the rule list (default: assets/vitest/audit-rules.json of this skill)
  --skip <rule>   leave a rule out, repeatable; stderr names what was left out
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
  /** The path of the option under `test`, such as `coverage.all`. */
  readonly option: string;
  readonly value: string | undefined;
  readonly since: number;
  readonly severity: Severity;
  readonly effect: string;
  readonly use: string;
}

interface ImportRule {
  readonly id: string;
  readonly module: string;
  readonly since: number;
  readonly severity: Severity;
  readonly use: string;
}

interface Rules {
  readonly checkedAgainst: string;
  readonly configRules: readonly ConfigRule[];
  readonly importRules: readonly ImportRule[];
}

/** The rules that the script decides itself; the others are in the rule list. */
const OWN_RULES = [
  "vitest-missing",
  "vitest-old-major",
  "vitest-family-mismatch",
  "vite-not-listed",
  "vite-too-old",
  "test-script-missing",
  "test-script-not-vitest",
  "test-script-unknown",
  "test-script-watch",
  "bun-test-in-script",
  "update-in-script",
  "vitest-on-bun",
  "global-retry",
  "bun-test-guard-missing",
  "config-missing",
  "globals-on",
  "allow-only-on",
  "update-in-config",
  "pass-with-no-tests",
  "clear-mocks-off",
  "isolate-off",
  "require-assertions-off",
  "tz-in-threads",
  "tz-not-fixed",
  "coverage-no-include",
  "browser-headed",
  "typecheck-flag-ignored",
  "removed-workspace-file",
  "coverage-provider-missing",
  "browser-provider-missing",
  "dom-emulation",
  "gitignore-vitest",
  "gitignore-coverage",
  "restore-mocks-off",
  "unstub-envs-off",
  "unstub-globals-off",
] as const;
type OwnRule = (typeof OWN_RULES)[number];

const CONFIG_NAMES = ["vitest.config", "vite.config"].flatMap((base) =>
  ["ts", "mts", "cts", "js", "mjs", "cjs"].map((ext) => `${base}.${ext}`),
);
const CODE_FILE = /\.[cm]?[jt]sx?$/;
const TEST_FILE = /\.(test|spec)(-d)?\.[cm]?[jt]sx?$/;
/** Packages named @vitest/ that have versions of their own. */
const OWN_VERSIONS = new Set(["@vitest/eslint-plugin", "@vitest/browser-webdriverio"]);
const BROWSER_PACKAGES = [
  "@vitest/browser-playwright",
  "@vitest/browser-preview",
  "@vitest/browser-webdriverio",
];

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, vitest-audit.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const skip: string[] = [];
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
    else if (arg === "--skip") skip.push(value());
    else if (arg === "--json") options.json = true;
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  options.root = onlyFolder(argv, folders) ?? options.root;
  return { ...options, skip };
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
  const { id, option, value: only, since, severity, effect, use } = value;
  return (
    typeof id === "string" &&
    typeof option === "string" &&
    (only === undefined || typeof only === "string") &&
    typeof since === "number" &&
    isSeverity(severity) &&
    typeof effect === "string" &&
    typeof use === "string"
  );
}

function isImportRule(value: unknown): value is ImportRule {
  if (!isRecord(value)) return false;
  const { id, module, since, severity, use } = value;
  return (
    typeof id === "string" &&
    typeof module === "string" &&
    typeof since === "number" &&
    isSeverity(severity) &&
    typeof use === "string"
  );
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
  return { checkedAgainst, configRules, importRules };
}

// --- packages ---------------------------------------------------------------------

interface Package {
  readonly dir: string;
  readonly deps: Readonly<Record<string, string>>;
  readonly scripts: Readonly<Record<string, string>>;
  readonly workspaces: unknown;
}

const stringsOf = (value: unknown): Record<string, string> =>
  Object.fromEntries(
    Object.entries(isRecord(value) ? value : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );

function readPackage(dir: string): Package {
  const path = join(dir, "package.json");
  const pkg = readJson(path);
  if (!isRecord(pkg)) throw new InputError(`${path} is not an object`);
  return {
    dir,
    deps: { ...stringsOf(pkg.dependencies), ...stringsOf(pkg.devDependencies) },
    scripts: stringsOf(pkg.scripts),
    workspaces: pkg.workspaces,
  };
}

/** The folders above a folder, nearest first, up to the root of the repository. */
function foldersAbove(dir: string): string[] {
  if (existsSync(join(dir, ".git")) || dirname(dir) === dir) return [];
  return [dirname(dir), ...foldersAbove(dirname(dir))];
}

/** The package of the workspace root above a folder. */
function workspaceRoot(dir: string): Package | undefined {
  for (const above of foldersAbove(dir)) {
    if (!existsSync(join(above, "package.json"))) continue;
    const pkg = readPackage(above);
    if (pkg.workspaces !== undefined || existsSync(join(above, "pnpm-workspace.yaml"))) return pkg;
  }
  return undefined;
}

function installedVersion(root: string, name: string): string | undefined {
  for (const dir of [root, ...foldersAbove(root)]) {
    const path = join(dir, "node_modules", name, "package.json");
    if (!existsSync(path)) continue;
    const data = readJson(path);
    return isRecord(data) && typeof data.version === "string" ? data.version : undefined;
  }
  return undefined;
}

/** The first three numbers of a version or of a simple range, or undefined for `latest` and a tag. */
function numbersOf(version: string): readonly [number, number, number] | undefined {
  const match = /^[\^~>=v\s]*(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(version);
  return match === null
    ? undefined
    : [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0)];
}

const isExact = (version: string): boolean => /^\d+\.\d+\.\d+/.test(version);

// --- scripts ------------------------------------------------------------------------

/** The commands of a script, without the ones that only print. */
const commandsOf = (script: string): string[] =>
  script
    .split(/&&|\|\||[;|&]/)
    .map((command) => command.trim())
    .filter((command) => !/^(echo|printf)\b/.test(command));

const NAMES_VITEST = /(^|[\s/"'])vitest(?=$|[\s"'])/;
/** Whether the command itself is Vitest, not a filter or a task that names it. */
const isVitestCommand = (command: string): boolean =>
  /^(?:\w+=\S*\s+|(?:cross-env|npx|bunx|bun)\s+(?:--?\S+\s+)*)*vitest(?=$|\s)/.test(command);
const OTHER_RUNNER =
  /(^|[\s"'])(bun\s+test|jest|mocha|ava|karma|jasmine|playwright\s+test|cypress|exit)(?=$|[\s"'])|\bnode\s.*--test\b/;

/** The script of package.json that a command starts, such as `test` for `bun run test -u`. */
function scriptOf(command: string, scripts: Package["scripts"]): string | undefined {
  const name = /^(?:bun|npm|pnpm|yarn)\s+(?:--?\S+\s+)*(?:run\s+)?(?:--?\S+\s+)*([\w:.-]+)/.exec(
    command,
  )?.[1];
  return name !== undefined && name in scripts && !/^bun\s+test\b/.test(command) ? name : undefined;
}

/** Every command a script runs, also through other scripts. */
function reachedFrom(
  name: string,
  scripts: Package["scripts"],
  seen: readonly string[] = [],
): string[] {
  if (seen.includes(name)) return [];
  return commandsOf(scripts[name] ?? "").flatMap((command) => {
    const next = scriptOf(command, scripts);
    return next === undefined ? [command] : reachedFrom(next, scripts, [...seen, name]);
  });
}

// --- config ---------------------------------------------------------------------------

interface Option {
  /** The value as written, strings included. */
  readonly value: string;
  readonly isObject: boolean;
}

interface Config {
  readonly file: string;
  readonly text: string;
  /** The options under `test` by path; those of an inline project count like those of the root. */
  readonly options: ReadonlyMap<string, readonly Option[]>;
}

/** Collects the options of an object literal, and of the objects and lists in it. */
function collectOptions(
  source: Code,
  open: number,
  prefix: string,
  into: Map<string, Option[]>,
): void {
  for (const { key, start, end } of entriesOf(source, open)) {
    const path = `${prefix}${key}`;
    const char = source.code.charAt(start);
    const value = source.text.slice(start, end).trim();
    into.set(path, [...(into.get(path) ?? []), { value, isObject: char === "{" }]);
    if (path === "projects[].test") {
      if (char === "{") collectOptions(source, start, "", into);
    } else if (char === "{") collectOptions(source, start, `${path}.`, into);
    else if (char === "[") {
      for (const item of partsOf(source, start))
        if (source.code[item.start] === "{") collectOptions(source, item.start, `${path}[].`, into);
        else
          into.set(`${path}[]`, [
            ...(into.get(`${path}[]`) ?? []),
            { value: source.text.slice(item.start, item.end).trim(), isObject: false },
          ]);
    }
  }
}

function readConfig(path: string, file: string): Config {
  const source = readCode(readText(path));
  const options = new Map<string, Option[]>();
  let end = -1;
  for (const match of source.text.matchAll(/(?<![\w$.])(["']?)test\1\s*:\s*(?=\{)/g)) {
    const open = match.index + match[0].length;
    if (match.index < end || source.code[open] !== "{") continue;
    collectOptions(source, open, "", options);
    end = source.closes.get(open) ?? open;
  }
  return { file, text: source.text, options };
}

interface Audit {
  readonly findings: Finding[];
  /** What the audit knows it did not look at. */
  readonly unchecked: string[];
}

function audit(root: string, rules: Rules): Audit {
  const findings: Finding[] = [];
  const unchecked: string[] = [];
  const addListed = (rule: string, severity: Severity, file: string, message: string): void => {
    findings.push({ rule, severity, file, message });
  };
  // The type keeps OWN_RULES whole: a rule that is not in it does not compile.
  const add: (rule: OwnRule, ...rest: [Severity, string, string]) => void = addListed;
  if (!existsSync(join(root, "package.json"))) throw new InputError(`no package.json in ${root}`);
  const pkg = readPackage(root);
  const above = workspaceRoot(root);
  const { scripts } = pkg;
  const workspace = workspaceAround(root);
  const deps = Object.fromEntries(
    Object.entries({ ...above?.deps, ...pkg.deps }).map(([name, range]) => [
      name,
      workspace?.rangeOf(name, range) ?? range,
    ]),
  );
  const has = (name: string): boolean => name in deps;

  // Packages and versions ---------------------------------------------------
  const vitest = deps["vitest"];
  if (vitest === undefined && has("vite-plus")) {
    unchecked.push("the project: Vite+ brings its own Vitest, whose version is not listed here");
    return { findings, unchecked };
  }
  const own = workspaceAt(root);
  const inPackages = own === undefined ? [] : packagesWith(own, ["vitest", "vite-plus"]);
  if (vitest === undefined) {
    // A root that starts Vitest itself uses it without naming it.
    const startsHere =
      CONFIG_NAMES.some((name) => name.startsWith("vitest") && existsSync(join(root, name))) ||
      Object.values(scripts).flatMap(commandsOf).some(isVitestCommand);
    if (own !== undefined && inPackages.length > 0 && !startsHere)
      throw wrongFolder("vitest-audit.ts", "Vitest", own, inPackages);
    add(
      "vitest-missing",
      "error",
      "package.json",
      "vitest is not a dependency; this audit is for projects that test with Vitest",
    );
    return { findings, unchecked };
  }
  const versionOf = (name: string): string => installedVersion(root, name) ?? deps[name] ?? "";
  const vitestVersion = versionOf("vitest");
  const vitestNumbers = numbersOf(vitestVersion);
  const major = vitestNumbers?.[0] ?? 5;
  if (vitestNumbers === undefined)
    unchecked.push(`the version of vitest ("${vitestVersion}"): install the dependencies first`);
  if (major < 5) {
    add(
      "vitest-old-major",
      "warn",
      "package.json",
      `vitest ${vitestVersion}: the rules of this topic are written for Vitest 5.1; read the migration guide before applying them`,
    );
  }
  for (const name of Object.keys(deps)) {
    if (!name.startsWith("@vitest/") || OWN_VERSIONS.has(name)) continue;
    const version = versionOf(name);
    if (version === vitestVersion) continue;
    const numbers = numbersOf(version);
    const differs =
      (isExact(version) && isExact(vitestVersion)) ||
      (numbers !== undefined && vitestNumbers !== undefined && numbers[0] !== vitestNumbers[0]);
    if (differs) {
      add(
        "vitest-family-mismatch",
        "error",
        "package.json",
        `${name} ${version} next to vitest ${vitestVersion}: install the same version of every vitest package`,
      );
    } else
      unchecked.push(
        `${name} ${version} against vitest ${vitestVersion}: install the dependencies first`,
      );
  }
  const [viteMajor = 0, viteMinor = 0] = numbersOf(versionOf("vite")) ?? [];
  if (major >= 5 && !has("vite")) {
    add(
      "vite-not-listed",
      "warn",
      "package.json",
      "vite is a peer of vitest; list it, so the app and the tests use the version the project chose",
    );
  } else if (major >= 5 && viteMajor > 0 && viteMajor * 100 + viteMinor < 604) {
    add(
      "vite-too-old",
      "error",
      "package.json",
      `vite ${versionOf("vite")}: Vitest 5 needs Vite 6.4 or newer and does not start`,
    );
  }

  // Scripts ------------------------------------------------------------------
  const commands = Object.values(scripts).flatMap(commandsOf);
  const vitestCommands = commands.filter((command) => NAMES_VITEST.test(command));
  const startsVitest = (command: string): boolean => {
    const name = scriptOf(command, scripts);
    return name === undefined
      ? NAMES_VITEST.test(command)
      : reachedFrom(name, scripts).some((reached) => NAMES_VITEST.test(reached));
  };
  const configName = CONFIG_NAMES.find((name) => existsSync(join(root, name)));
  /** A package that the workspace root tests: its scripts and config are up there. */
  const testedFromAbove =
    above !== undefined && !("vitest" in pkg.deps) && scripts["test"] === undefined;
  if (testedFromAbove)
    unchecked.push(
      `the scripts and the config of the workspace root: run with --root ${relative(process.cwd(), above.dir) || "."}`,
    );
  const test = scripts["test"];
  const reached = reachedFrom("test", scripts);
  if (test === undefined) {
    if (!testedFromAbove)
      add(
        "test-script-missing",
        "error",
        "package.json",
        'no "test" script; `bun run test` must start Vitest',
      );
  } else if (!reached.some((command) => NAMES_VITEST.test(command))) {
    if (
      test.trim() === "" ||
      reached.length === 0 ||
      reached.some((command) => OTHER_RUNNER.test(command))
    )
      add(
        "test-script-not-vitest",
        "error",
        "package.json",
        `"test" is \`${test}\`, which does not start Vitest`,
      );
    else
      add(
        "test-script-unknown",
        "warn",
        "package.json",
        `"test" is \`${test}\`: cannot tell whether this starts Vitest`,
      );
  } else if (
    reached.some(
      (command) => /\bvitest(\s*$|\s+(-|watch\b|dev\b))/.test(command) && !/--run\b/.test(command),
    )
  ) {
    add(
      "test-script-watch",
      "warn",
      "package.json",
      `"test" is \`${test}\`: in a terminal it starts watch mode and never ends; use \`vitest run\``,
    );
  }
  for (const [name, script] of Object.entries(scripts)) {
    for (const command of commandsOf(script)) {
      if (/(^|[\s"'])bun\s+test(?=$|[\s"'])/.test(command)) {
        add(
          "bun-test-in-script",
          "error",
          "package.json",
          `script "${name}" runs \`bun test\`, which is Bun's runner, not Vitest; use \`vitest run\``,
        );
      }
      if (!startsVitest(command)) continue;
      if (/\s(-u|--update)(?=$|["']|[\s=](?!\s*(new|none|false)\b))/.test(command)) {
        add(
          "update-in-script",
          "error",
          "package.json",
          `script "${name}" passes -u/--update: it rewrites snapshots on every run, also in CI`,
        );
      }
      if (/\bbunx?\s.*--bun\b/.test(command)) {
        add(
          "vitest-on-bun",
          "warn",
          "package.json",
          `script "${name}" forces Bun as the runtime of Vitest, which supports Node only; drop --bun`,
        );
      }
      if (/\s--retry[=\s]\s*[1-9]/.test(command)) {
        add(
          "global-retry",
          "warn",
          "package.json",
          `script "${name}" passes --retry, which makes every flaky test pass silently; retry one named test with a reason, or none`,
        );
      }
    }
  }

  // Bun guard ----------------------------------------------------------------
  const bunfigPath = join(root, "bunfig.toml");
  let preload: unknown;
  if (existsSync(bunfigPath)) {
    let bunfig: unknown;
    try {
      bunfig = Bun.TOML.parse(readText(bunfigPath));
    } catch (error) {
      throw new InputError(`cannot parse ${bunfigPath}: ${messageOf(error)}`);
    }
    const section = isRecord(bunfig) ? bunfig["test"] : undefined;
    preload = isRecord(section) ? section["preload"] : undefined;
  }
  const guarded = [preload].flat().some((file) => {
    const path = typeof file === "string" ? join(root, file) : "";
    if (path === "" || !existsSync(path)) return false;
    const guard = readText(path);
    return /bun run test/.test(guard) && /throw\b/.test(guard);
  });
  const lockFolders = [root, ...(above === undefined ? [] : [above.dir])];
  const usesBun =
    ["bun.lock", "bun.lockb", "bunfig.toml"].some((name) =>
      lockFolders.some((folder) => existsSync(join(folder, name))),
    ) ||
    lockFolders.some((folder) =>
      /"packageManager"\s*:\s*"bun@/.test(readText(join(folder, "package.json"))),
    ) ||
    Object.values(scripts).some((body) => /\bbunx?\b/.test(body));
  if (!guarded && usesBun) {
    add(
      "bun-test-guard-missing",
      "warn",
      existsSync(bunfigPath) ? "bunfig.toml" : "package.json",
      "`bun test` would run the Vitest files under Bun's runner; preload templates/vitest/bun-test-guard.ts",
    );
  }

  // Test files -----------------------------------------------------------------
  const files = listFiles(root, CODE_FILE).map((path) => ({
    path,
    source: readCode(readText(path)),
  }));
  const tests = files.filter(({ path }) => TEST_FILE.test(path));
  const uses = (pattern: RegExp): boolean => tests.some(({ source }) => pattern.test(source.code));

  // Configs ----------------------------------------------------------------------
  const named = vitestCommands.flatMap((command) => {
    const file = /\s(?:--config|-c)[=\s]\s*["']?([^\s"']+)/.exec(command)?.[1];
    return file === undefined ? [] : [file];
  });
  const configNames = [...(configName === undefined ? [] : [configName]), ...named].map((name) =>
    relative(root, resolve(root, name)),
  );
  const configs = [...new Set(configNames)].flatMap((name) => {
    if (existsSync(join(root, name))) return [readConfig(join(root, name), name)];
    unchecked.push(`${name}, which a script names with --config: no such file`);
    return [];
  });
  if (configs.length === 0 && !testedFromAbove) {
    add(
      "config-missing",
      "warn",
      "vitest.config.ts",
      "no vitest.config or vite.config: every option is at its default (no restore of mocks, no fixed time zone)",
    );
  }
  const tzInScript = commands.some((command) => /\bTZ=/.test(command));
  let coverageUsed = commands.some((command) => /--coverage\b/.test(command));
  let coverageFolderMoved = false;
  const providers = new Set<string>();
  const emulations: { readonly file: string; readonly name: string }[] = [];
  let browserUsed = vitestCommands.some((command) => /--browser\b/.test(command));

  for (const { file, text, options } of configs) {
    const values = (path: string): string[] =>
      (options.get(path) ?? []).map(({ value }) => value.replace(/^(["'`])(.*)\1$/, "$2"));
    const is = (path: string, value: string): boolean => values(path).includes(value);
    const warn = (rule: OwnRule, message: string): void => add(rule, "warn", file, message);
    if (options.size === 0)
      unchecked.push(
        `${file}: no \`test: { ... }\` is written out; options built elsewhere are not seen`,
      );
    if ([...options].some(([path, list]) => /(^|\.)\.\.\.$/.test(path) && list.length > 0))
      unchecked.push(`${file}: options behind a spread (...)`);
    const elsewhere = (options.get("projects[]") ?? []).map(({ value }) => value);
    if (elsewhere.length > 0)
      unchecked.push(
        `${file}: the projects ${elsewhere.join(", ")}; run with --root for each package`,
      );

    for (const rule of rules.configRules) {
      const present =
        rule.value === undefined ? options.has(rule.option) : is(rule.option, rule.value);
      if (!present || (major < rule.since && rule.severity === "warn")) continue;
      const later = major < rule.since ? `fails after the upgrade to Vitest ${rule.since}: ` : "";
      addListed(
        rule.id,
        later === "" ? rule.severity : "warn",
        file,
        `${later}${rule.effect}; use ${rule.use}`,
      );
    }
    if (is("globals", "true"))
      warn(
        "globals-on",
        "globals: true hides where describe, test and vi come from; import them from vitest",
      );
    if (is("allowOnly", "true"))
      add(
        "allow-only-on",
        "error",
        file,
        "allowOnly: true lets a committed .only narrow the CI run without failing it",
      );
    if (is("update", "true") || is("update", "all"))
      add(
        "update-in-config",
        "error",
        file,
        "update rewrites every mismatched snapshot on every run, also in CI; pass -u by hand",
      );
    if (values("retry").some((value) => value !== "0"))
      warn(
        "global-retry",
        "retry in the config makes every flaky test pass silently; retry one named test with a reason, or none",
      );
    if (is("passWithNoTests", "true"))
      warn(
        "pass-with-no-tests",
        "passWithNoTests: true turns a wrong include pattern into a green run",
      );
    if (is("clearMocks", "false"))
      warn("clear-mocks-off", "clearMocks: false lets the calls of one test reach the next");
    if (is("isolate", "false"))
      warn(
        "isolate-off",
        "isolate: false shares module state between files; keep it only with a shuffled run that passes (vitest doctor checks it)",
      );
    for (const name of ["jsdom", "happy-dom"])
      if (is("environment", name)) emulations.push({ file, name });
    if (
      options.size > 0 &&
      !is("expect.requireAssertions", "true") &&
      !vitestCommands.some((command) => /--expect\.requireAssertions\b/.test(command))
    )
      warn(
        "require-assertions-off",
        "expect.requireAssertions is not true: a test without an assertion passes",
      );
    const tzFixed =
      tzInScript || /process\.env(\.TZ|\[["']TZ["']\])\s*(\?\?|\|\|)?=(?!=)/.test(text);
    const tzInEnv = options.has("env.TZ");
    if (tzInEnv && !tzFixed && (is("pool", "threads") || is("pool", "vmThreads")))
      add(
        "tz-in-threads",
        "error",
        file,
        "TZ set through test.env does not reach worker threads; set process.env.TZ at the top of the config",
      );
    else if (!tzInEnv && !tzFixed)
      warn(
        "tz-not-fixed",
        "the time zone of the run is the machine's; set process.env.TZ in the config",
      );
    if (options.has("coverage")) {
      coverageUsed = true;
      for (const provider of values("coverage.provider")) providers.add(provider);
      coverageFolderMoved ||= options.has("coverage.reportsDirectory");
      const isWritten = options.get("coverage")?.some(({ isObject }) => isObject) === true;
      if (isWritten && !options.has("coverage.include") && !options.has("coverage...."))
        warn(
          "coverage-no-include",
          "coverage without include reports only files a test imported; untested files are missing from the total",
        );
    }
    if (options.has("browser") && !is("browser.enabled", "false")) {
      browserUsed = true;
      const headless = [...values("browser.headless"), ...values("browser.instances[].headless")];
      if (headless.every((value) => value === "false"))
        warn(
          "browser-headed",
          "browser.headless is true only in CI by default; a run outside CI opens a window, which an agent cannot use",
        );
    }
    if (
      options.has("projects") &&
      !options.has("typecheck") &&
      vitestCommands.some((command) => /--typecheck\b/.test(command))
    )
      add(
        "typecheck-flag-ignored",
        "warn",
        "package.json",
        "with test.projects, the --typecheck flag runs no type tests in Vitest 5.1.2; set typecheck.enabled in the config or check *.test-d.ts with tsc",
      );
    for (const [option, call, rule, message] of [
      [
        "restoreMocks",
        /\bvi\.spyOn\(/,
        "restore-mocks-off",
        "tests use vi.spyOn but restoreMocks is off: a spy stays active in the next test",
      ],
      [
        "unstubEnvs",
        /\bvi\.stubEnv\(/,
        "unstub-envs-off",
        "tests use vi.stubEnv but unstubEnvs is off: the value stays for the next test",
      ],
      [
        "unstubGlobals",
        /\bvi\.stubGlobal\(/,
        "unstub-globals-off",
        "tests use vi.stubGlobal but unstubGlobals is off: the stub stays for the next test",
      ],
    ] as const)
      if (!is(option, "true") && uses(call)) warn(rule, message);
  }

  if (major >= 4) {
    for (const ext of ["ts", "mts", "cts", "js", "mjs", "cjs", "json"]) {
      const name = `vitest.workspace.${ext}`;
      if (
        existsSync(join(root, name)) &&
        !configs.some(({ text }) => text.includes("vitest.workspace"))
      )
        add(
          "removed-workspace-file",
          "error",
          name,
          "no longer read, so its projects do not run; use test.projects",
        );
    }
  }
  if (coverageUsed) {
    const provider =
      [...providers].find((name) => name === "istanbul" || name === "custom") ?? "v8";
    if (provider !== "custom" && !has(`@vitest/coverage-${provider}`))
      add(
        "coverage-provider-missing",
        "error",
        "package.json",
        `coverage is used but no @vitest/coverage-${provider} is installed`,
      );
  }
  if (browserUsed && !BROWSER_PACKAGES.some(has)) {
    add(
      "browser-provider-missing",
      "error",
      "package.json",
      "browser mode is configured but no provider package is installed; add @vitest/browser-playwright",
    );
  }
  const browserPackage = ["@vitest/browser", ...BROWSER_PACKAGES].find(has);
  if (browserUsed || browserPackage !== undefined)
    for (const { file, name } of emulations)
      add(
        "dom-emulation",
        "warn",
        file,
        `${name} is the environment here, and the browser mode is ${browserUsed ? "configured" : `installed (${browserPackage})`} too: two environments side by side for the same job; run the component tests in one of them and remove the other (references/vitest/browser-mode.md)`,
      );
  if (inPackages.length > 0)
    unchecked.push(
      `the packages of the workspace: run with --root for each one (${inPackages.join(", ")})`,
    );
  else if (pkg.workspaces !== undefined)
    unchecked.push("the packages of the workspace: run with --root for each one");

  // .gitignore ---------------------------------------------------------------
  const ignored = [root, ...(repositoryAround(root) ? foldersAbove(root) : [])]
    .map((dir) => join(dir, ".gitignore"))
    .filter((path) => existsSync(path))
    .map(readText)
    .join("\n");
  const ignores = (folder: string): boolean =>
    new RegExp(`^(?!!)(?:\\S*/)?${folder}(?:/|/\\*{1,2})?\\s*$`, "m").test(ignored);
  if (!ignores("\\.vitest")) {
    add(
      "gitignore-vitest",
      "warn",
      ".gitignore",
      "no .vitest entry: reports, blobs, attachments and traces are written there",
    );
  }
  if (coverageUsed && !coverageFolderMoved && !ignores("coverage"))
    add(
      "gitignore-coverage",
      "warn",
      ".gitignore",
      "no coverage entry: the reports are written there",
    );

  // Imports of removed entry points -----------------------------------------
  for (const { path, source } of files) {
    const imported = new Set(
      [...source.code.matchAll(/\b(?:from|import|mock)\s*\(?\s*(?=["'`])/g)].map(
        ({ 0: found, index }) =>
          /^(["'`])([^"'`]*)\1/.exec(source.text.slice(index + found.length))?.[2],
      ),
    );
    for (const rule of rules.importRules) {
      if (!imported.has(rule.module) || (major < rule.since && rule.severity === "warn")) continue;
      const later = major < rule.since ? `; fails after the upgrade to Vitest ${rule.since}` : "";
      addListed(
        rule.id,
        later === "" ? rule.severity : "warn",
        relative(root, path),
        `imports ${rule.module}; use ${rule.use}${later}`,
      );
    }
  }
  return { findings, unchecked };
}

const repositoryAround = (dir: string): boolean =>
  [dir, ...foldersAbove(dir)].some((folder) => existsSync(join(folder, ".git")));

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
  const listed = [...rules.configRules, ...rules.importRules].map((rule) => rule.id);
  const skipped = skippedRules(options.skip, [...new Set([...OWN_RULES, ...listed])]);
  const { findings: all, unchecked } = audit(root, rules);
  const findings = all.filter((finding) => !skipped.has(finding.rule));
  tellSkipped("vitest-audit", skipped);
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          root,
          checkedAgainst: rules.checkedAgainst,
          errors,
          warnings,
          skipped: [...skipped],
          findings,
          unchecked,
        },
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
    for (const what of unchecked) console.log(`not checked: ${what}`);
    console.log(
      `${basename(root)}: ${errors} error(s), ${warnings} warning(s) (rules for ${rules.checkedAgainst})`,
    );
  }
  if (errors > 0) return 1;
  return options.strict && warnings > 0 ? 1 : 0;
}

if (import.meta.main) runMain(main);
