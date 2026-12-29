#!/usr/bin/env bun
/**
 * Checks the lint and format setup of a project against the rules of the
 * lint-format topic of this skill, and lists every place that breaks one.
 *
 *   bun lint-setup-audit.ts [<dir> | --root <dir>] [--json]
 *
 * It reads package.json, the Oxlint configuration files with the files they
 * extend, the Oxfmt configuration, the Lefthook file, .gitignore, the
 * workspace packages (leftovers only) and node_modules. The packages and the catalogs
 * come from pnpm-workspace.yaml when pnpm is in use, else from package.json. When Oxlint is
 * installed it also asks it for the effective configuration
 * (`oxlint --print-config`), so a TypeScript configuration file is checked too.
 *
 * Checks (the name is printed with each finding):
 *   config-missing       no Oxlint or no Oxfmt configuration file at the root
 *   config-name          a configuration under a name the editor does not find, or a script passing -c
 *   warn-severity        a category, rule or override entry set to "warn"
 *   correctness-off      the correctness category is not "error"
 *   off-without-reason   an "off" entry with no comment on the line above or beside it
 *   plugin-not-enabled   a rule of a plugin that "plugins" does not enable (Oxlint drops it silently)
 *   option-missing       typeAware, denyWarnings or reportUnusedDisableDirectives not set as required
 *   backend              type-aware linting on with no backend installed, or both backends installed
 *   version-range        a lint, format or hook tool not pinned to an exact version (a catalog is followed)
 *   script-name          a script under an old name: check, lint and fmt are run by Bun 1.5 in
 *                        place of its built-in bun check, bun lint and bun fmt; fmt:check and
 *                        check:* are the old names of format:check and verify:*
 *                        Where pnpm installs, check, lint and fmt are free names
 *   script-missing       no format:check, lint:check, typecheck, test, verify:fast or verify
 *                        script, or one that runs no tool
 *   gate-order           verify:fast does not run format:check, lint:check, typecheck in that
 *                        order, verify does not run verify:fast and then test, or verify:full
 *                        does not run verify (scripts called with bun run are followed)
 *   script-flag          a gate script that cannot fail or weakens a tool: a check whose exit code is
 *                        lost to ;, ||, | or &, --quiet, --max-warnings above 0, -A/-W, any --fix
 *                        flag, a write-mode formatter, or --disable-nested-config
 *   leftover             an ESLint, Prettier or Biome configuration, dependency or script still present
 *   gitignore            .gitignore missing or not ignoring node_modules (Oxlint would lint it)
 *   hook                 Lefthook rewrites files: stage_fixed (once, with its commands), a formatter in write mode, a linter with --fix
 *   nested-config        a nested Oxlint configuration that does not extend the root one
 *
 * A tool in use is no leftover. A project with ESLint, Prettier or Biome and no trace of
 * Oxlint or Oxfmt (a dependency, a configuration file, a script or a Lefthook file, also in
 * .config, here, in a workspace package or in a folder above up to the repository, or a
 * configuration file in any folder below) has chosen them:
 * exit 2 and one sentence. A project without any of these tools gets config-missing.
 *
 * Exit codes:
 *   0  no finding
 *   1  findings (each is listed as check: file: detail)
 *   2  input error (no package.json, unreadable configuration or hook file, bad argument),
 *      or a project that uses another linter or formatter and neither Oxlint nor Oxfmt
 *
 * What it met and could not read (an Oxfmt configuration in TypeScript, a
 * hook of another tool, a gate step that runs an unknown program) is named
 * on stderr as "not checked", and is `notChecked` in the JSON output.
 * Results go to stdout, diagnostics to stderr. It changes nothing.
 * Needs only Bun; Oxlint in the project for the effective configuration.
 * Reading: references/lint-format/setup.md, references/lint-format/discipline.md
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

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
const LEFTOVER_FILE =
  /^(?:\.eslintrc(?:\..+)?|\.eslintignore|eslint\.config\.\w+|\.prettierrc(?:\..+)?|\.prettierignore|prettier\.config\.\w+|\.?biome\.jsonc?)$/;
const LEFTOVER_KEYS = ["eslintConfig", "eslintIgnore", "prettier"];
/** The tool that a file, a key, a package or a command of it belongs to. */
const TOOL_NAMES = ["ESLint", "Prettier", "Biome"];
const LEFTOVER_PACKAGES = ["eslint", "prettier", "@biomejs/biome"];
const LEFTOVER_TOOLS = new Set(["eslint", "prettier", "biome"]);
/** Every file Lefthook 2.3.3 reads as its main configuration. */
const HOOK_FILE = /^\.?lefthook\.(?:ya?ml|toml|jsonc?)$/;
const PINNED_PACKAGES = [
  "oxlint",
  "oxfmt",
  "oxlint-tsgolint",
  "tsrs",
  "lefthook",
  "husky",
  "lint-staged",
];
const DEFAULT_PLUGINS = ["typescript", "unicorn", "oxc"];
/** Prefixes that Oxlint 1.100.0 reads as one of its own plugins. */
const PLUGIN_ALIASES: Readonly<Record<string, string>> = {
  "@typescript-eslint": "typescript",
  "typescript-eslint": "typescript",
  "react-hooks": "react",
  "@next/next": "nextjs",
  "import-x": "import",
};
const NATIVE_PLUGINS = new Set([
  ...DEFAULT_PLUGINS,
  "eslint",
  "import",
  "react",
  "react-perf",
  "jsx-a11y",
  "jsdoc",
  "jest",
  "vitest",
  "nextjs",
  "promise",
  "node",
  "vue",
]);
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
const PNPM_WORKSPACE = "pnpm-workspace.yaml";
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

const USAGE = `Usage: bun lint-setup-audit.ts [<dir> | --root <dir>] [--json]

Checks the lint and format setup of a project against the rules of the
lint-format topic and lists every finding.

  --root <dir>  the project folder with package.json, also as <dir> (default: the current folder)
  --json        print the findings as JSON
  --help        print this text

Exit codes: 0 no finding, 1 findings listed, 2 input error, or a project that uses
ESLint, Prettier or Biome and neither Oxlint nor Oxfmt.`;

class InputError extends Error {}

interface Finding {
  readonly check: string;
  readonly file: string;
  readonly detail: string;
}

const findings: Finding[] = [];
/** What the audit met and could not read. */
const notChecked: string[] = [];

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

/** The plugin of a rule name, as Oxlint names it. */
function pluginOf(rule: string): string {
  const slash = rule.lastIndexOf("/");
  if (slash === -1) return "eslint";
  const prefix = rule.slice(0, slash).replaceAll("_", "-");
  return PLUGIN_ALIASES[prefix] ?? prefix;
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

const isTypeScript = (path: string): boolean => /\.m?ts$/.test(path);

/** The folder and those above it, up to the one with .git; only the folder outside a repository. */
function upToRepository(folder: string): string[] {
  const out: string[] = [];
  for (let at = folder; ; at = dirname(at)) {
    out.push(at);
    if (existsSync(join(at, ".git"))) return out;
    if (dirname(at) === at) return [folder];
  }
}

/** The path of an entry of node_modules, looked up like the runtime does, or null. */
function installed(folder: string, name: string): string | null {
  for (let at = folder; ; at = dirname(at)) {
    const path = join(at, "node_modules", name);
    if (existsSync(path)) return path;
    if (dirname(at) === at) return null;
  }
}

// The configuration of Oxlint ------------------------------------------------

/**
 * Every "off" entry needs a comment above it or beside it. The text is read
 * with its comments blanked out, so a URL in an option is no comment.
 */
function auditReasons(file: string, text: string, isEntry: (key: string) => boolean): void {
  const code = text.replaceAll(
    /"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/.*|\/\*[\s\S]*?\*\//g,
    (token) => (token.startsWith("/") ? token.replaceAll(/[^\n]/g, " ") : token),
  );
  const lines = text.split("\n");
  const bare = code.split("\n");
  const entry =
    /(?:"([^"\n]+)"|'([^'\n]+)'|([\w$]+))\s*:\s*(?:\[\s*)?(?:["'](?:off|allow)["']|0(?![0-9.]))/g;
  for (const match of code.matchAll(entry)) {
    const key = match[1] ?? match[2] ?? match[3] ?? "";
    if (!isEntry(key)) continue;
    const first = code.slice(0, match.index).split("\n").length - 1;
    const end = match.index + match[0].length;
    const lineEnd = `${text}\n`.indexOf("\n", end);
    const beside = text.slice(match.index, lineEnd) !== code.slice(match.index, lineEnd);
    let above = first - 1;
    while (above >= 0 && (lines[above] ?? "").trim() === "") above--;
    const isComment = above >= 0 && (bare[above] ?? "").trim() === "";
    if (!beside && !isComment)
      report(
        "off-without-reason",
        `${file}:${first + 1}`,
        `"${key}" is off with no reason above it`,
      );
  }
}

function reportPlugin(file: string, where: string, rule: string): void {
  report(
    "plugin-not-enabled",
    file,
    `${where}${rule}: plugin "${pluginOf(rule)}" is not in "plugins", so the rule never runs`,
  );
}

/** True when no enabled plugin has the rule. A rule of a plugin from `jsPlugins` is not judged. */
function isDropped(rule: string, plugins: ReadonlySet<string>, hasJsPlugins: boolean): boolean {
  const plugin = pluginOf(rule);
  if (plugin === "eslint" || plugins.has(plugin)) return false;
  return NATIVE_PLUGINS.has(plugin) || !hasJsPlugins;
}

const pluginSet = (value: unknown): string[] => strings(value).map((name) => pluginOf(`${name}/`));

/** A JSON configuration and the files it extends, each once, the extending file first. */
function withExtended(path: string, seen = new Map<string, Record<string, unknown>>()) {
  if (seen.has(path)) return seen;
  const config = readJsonc(path);
  if (!isObject(config)) throw new InputError(`${path} is not a JSON object`);
  seen.set(path, config);
  for (const name of strings(config["extends"])) withExtended(resolve(dirname(path), name), seen);
  return seen;
}

const audited = new Set<string>();

/** Checks the entries of a JSON configuration and of the files it extends; gives the merged options. */
function auditOxlintFile(root: string, path: string): Record<string, unknown> {
  const chain = withExtended(path);
  const configs = [...chain.values()];
  const own = chain.get(path)?.["plugins"];
  const plugins = new Set([
    ...(own === undefined ? DEFAULT_PLUGINS : []),
    ...configs.flatMap((config) => pluginSet(config["plugins"])),
  ]);
  const hasJsPlugins = configs.some((config) =>
    [config, ...records(config["overrides"])].some((part) => Array.isArray(part["jsPlugins"])),
  );
  for (const [at, config] of chain) {
    if (audited.has(at)) continue;
    audited.add(at);
    const file = relative(root, at);
    const off = new Set<string>();
    const categories = isObject(config["categories"]) ? config["categories"] : {};
    for (const [name, value] of Object.entries(categories)) {
      if (isWarn(value)) report("warn-severity", file, `category ${name} is "warn"`);
      if (isOff(value)) off.add(name);
    }
    const checkRules = (rules: unknown, where: string, enabled: ReadonlySet<string>): void => {
      for (const [rule, value] of Object.entries(isObject(rules) ? rules : {})) {
        if (isWarn(value)) report("warn-severity", file, `${where}${rule} is "warn"`);
        if (isOff(value)) off.add(rule);
        else if (isDropped(rule, enabled, hasJsPlugins)) reportPlugin(file, where, rule);
      }
    };
    checkRules(config["rules"], "", plugins);
    records(config["overrides"]).forEach((override, index) => {
      const enabled = new Set([...plugins, ...pluginSet(override["plugins"])]);
      checkRules(override["rules"], `overrides[${index}] `, enabled);
    });
    auditReasons(file, readFileSync(at, "utf8"), (key) => off.has(key));
  }

  const correctness = configs
    .map((config) =>
      isObject(config["categories"]) ? config["categories"]["correctness"] : undefined,
    )
    .find((value) => value !== undefined);
  if (!isError(correctness))
    report(
      "correctness-off",
      relative(root, path),
      `categories.correctness is ${JSON.stringify(correctness ?? "not set")}, expected "error"`,
    );
  const options: Record<string, unknown> = {};
  for (const config of configs.toReversed())
    if (isObject(config["options"])) Object.assign(options, config["options"]);
  return options;
}

function auditOptions(file: string, options: Record<string, unknown>): void {
  if (options["typeAware"] !== true)
    report(
      "option-missing",
      file,
      "options.typeAware is not true: the type-aware rules do not run",
    );
  if (options["denyWarnings"] !== true)
    report(
      "option-missing",
      file,
      "options.denyWarnings is not true: a warning would not fail the run",
    );
  if (!isError(options["reportUnusedDisableDirectives"]))
    report("option-missing", file, 'options.reportUnusedDisableDirectives is not "error"');
}

/** The configuration Oxlint applies in the folder of a configuration file, or null with a finding. */
function effective(root: string, path: string): Record<string, unknown> | null {
  const bin = installed(root, ".bin/oxlint");
  if (bin === null) return null;
  const run = spawnSync(bin, ["--print-config"], {
    cwd: dirname(path),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    const config: unknown = JSON.parse(run.stdout);
    if (isObject(config)) return config;
  } catch {
    // Reported below: the output is the message of a configuration that Oxlint refuses.
  }
  const lines = (run.stderr || run.stdout).split("\n").map((line) => line.trim());
  const message = `oxlint --print-config failed: ${lines.filter(Boolean).slice(0, 4).join(" ")}`;
  if (isTypeScript(path)) throw new InputError(`cannot read ${path}: ${message}`);
  report("config-missing", relative(root, path), message);
  return null;
}

/** Checks of a TypeScript configuration: the printed one, and the text for what Oxlint does not print. */
function auditTypeScriptConfig(root: string, path: string): Record<string, unknown> {
  const file = relative(root, path);
  const config = effective(root, path);
  if (config === null) {
    notChecked.push(`${file}: needs an installed oxlint`);
    return {};
  }
  const categories = isObject(config["categories"]) ? config["categories"] : {};
  if (!isError(categories["correctness"]))
    report("correctness-off", file, "correctness is not an error in the effective configuration");
  const overrides = records(config["overrides"]);
  const warned = [config, ...overrides]
    .flatMap((part) => Object.entries(isObject(part["rules"]) ? part["rules"] : {}))
    .filter(([, value]) => isWarn(value))
    .map(([rule]) => rule);
  if (warned.length > 0)
    report(
      "warn-severity",
      file,
      `${warned.length} rules are "warn" in the effective configuration (${warned.slice(0, 5).join(", ")}${warned.length > 5 ? ", ..." : ""})`,
    );
  const text = readFileSync(path, "utf8");
  auditReasons(file, text, (key) => key !== "reportUnusedDisableDirectives");
  const plugins = new Set([config, ...overrides].flatMap((part) => pluginSet(part["plugins"])));
  for (const [, rule = ""] of text.matchAll(
    /["']([\w@/-]+\/[\w-]+)["']\s*:\s*(?:\[\s*)?["'](?:error|deny)["']/g,
  ))
    if (isDropped(rule, plugins, /\bjsPlugins\b/.test(text))) reportPlugin(file, "", rule);
  return isObject(config["options"]) ? config["options"] : {};
}

/** Checks the root configuration; true when type-aware linting is on. */
function auditOxlint(root: string, name: string): boolean {
  const path = join(root, name);
  if (installed(root, ".bin/oxlint") === null)
    report(
      "config-missing",
      "package.json",
      "oxlint is not installed in node_modules; install the dependencies first",
    );
  if (isTypeScript(name)) {
    const options = auditTypeScriptConfig(root, path);
    if (installed(root, ".bin/oxlint") !== null) auditOptions(name, options);
    return options["typeAware"] === true;
  }
  const options = auditOxlintFile(root, path);
  auditOptions(name, options);
  effective(root, path);
  return options["typeAware"] === true;
}

/** The configuration files with one of these names in the folders below the root. */
function findNested(root: string, dir: string, out: string[], names = OXLINT_FILES): void {
  for (const name of readdirSync(dir).toSorted()) {
    if (SKIPPED_FOLDERS.has(name)) continue;
    const path = join(dir, name);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat?.isDirectory() === true) findNested(root, path, out, names);
    else if (dir !== root && names.includes(name)) out.push(path);
  }
}

function auditNested(root: string, rootFile: string | null): void {
  const nested: string[] = [];
  findNested(root, root, nested);
  for (const path of nested) {
    // A TypeScript file extends an imported object, which is not followed.
    const extendsRoot = isTypeScript(path)
      ? /\bextends\s*:/.test(readFileSync(path, "utf8"))
      : rootFile !== null && withExtended(path).has(join(root, rootFile));
    if (!extendsRoot)
      report(
        "nested-config",
        relative(root, path),
        "does not extend the root configuration: the root rules do not apply below it",
      );
    if (isTypeScript(path)) auditTypeScriptConfig(root, path);
    else auditOxlintFile(root, path);
  }
}

// Scripts and hooks ----------------------------------------------------------

interface Command {
  readonly words: readonly string[];
  /** The script whose text holds the command, or passes it an argument. */
  readonly origin: string;
  /** The script of package.json it calls, or null. */
  readonly calls: string | null;
  /** A failure of the command does not fail its script. */
  readonly lost: boolean;
}

/** The simple commands of a shell text, each with the separator after it. */
function split(text: string): { words: string[]; after: string }[] {
  const out: { words: string[]; after: string }[] = [];
  let words: string[] = [];
  const token =
    /(?:"(?:[^"\\]|\\.)*"|'[^']*'|\\[\s\S]|[0-9]*[<>]+&?[0-9-]*|&>+|[^\s;&|()"'\\<>])+|&&|\|\||[;&|\n]/g;
  for (const [part] of text.matchAll(token)) {
    if (!/^(?:&&|\|\||[;&|\n])$/.test(part)) words.push(part.replaceAll(/["']/g, ""));
    else if (words.length > 0) {
      out.push({ words, after: part });
      words = [];
    }
  }
  if (words.length > 0) out.push({ words, after: "" });
  // A separator at the end separates nothing, except the & that starts a background process.
  const last = out.at(-1);
  if (last !== undefined && last.after !== "&") last.after = "";
  return out;
}

const RUNNERS = new Set(
  "bun bunx npm npx pnpm pnpx yarn node run run-script exec dlx x cross-env env time ! { }".split(
    " ",
  ),
);

/** The program a command runs, without the runner, the path and the version in front of or behind it. */
function toolOf(words: readonly string[]): string {
  const word = words.find((item) => !/^(?:-|\w+=)/.test(item) && !RUNNERS.has(item));
  return basename((word ?? "").replace(/(?<=.)@[^/]*$/, ""));
}

const OF_PACKAGES = /^(?:-r|--recursive|-F|--filter(?:=.*)?|-ws|--workspaces?(?:=.*)?)$/;

/** The place of the called script's name in the words, or -1. */
function calledAt(scripts: Record<string, unknown>, words: readonly string[]): number {
  const manager = words.findIndex((word) => !/^\w+=/.test(word) && word !== "cross-env");
  if (!["bun", "npm", "pnpm", "yarn"].includes(words[manager] ?? "")) return -1;
  let at = manager + 1;
  let run = false;
  while (/^(?:-.*|run|run-script)$/.test(words[at] ?? "")) {
    // `pnpm -r typecheck` runs the script of the packages, not the one of the root.
    if (OF_PACKAGES.test(words[at] ?? "")) return -1;
    if (!(words[at] ?? "").startsWith("-")) run = true;
    at++;
  }
  const name = words[at] ?? "";
  if (typeof scripts[name] !== "string") return -1;
  // npm takes the flag behind the name too.
  if (words[manager] === "npm" && hasWord(words, /^(?:-ws|--workspaces?(?:=.*)?)$/)) return -1;
  // Bare `bun test` or `bun build` is the built-in, not the script.
  return words[manager] === "bun" && !run && BUN_COMMANDS.has(name) ? -1 : at;
}

/** The commands a text runs, in order, with the scripts it calls followed (each once per path). */
function commandsOf(
  scripts: Record<string, unknown>,
  text: string,
  origin: string,
  path: readonly string[] = [],
): Command[] {
  const parts = split(text);
  const out: Command[] = [];
  for (const [index, { words }] of parts.entries()) {
    if (words.length === 0) continue;
    const before = parts[index - 1]?.after;
    // Nothing runs after an `exit` that no `||` guards.
    if (toolOf(words) === "exit" && before !== "||") break;
    let last = index;
    while (parts[last]?.after === "&&") last++;
    const rest = parts.slice(last + 1).map((part) => part.words.join(" "));
    const lost =
      parts[last]?.after !== "" &&
      !rest.some((command) => /^(?:\{ )?(?:exit (?:[1-9]|\$)|false\b)/.test(command)) &&
      !/\bpipefail\b/.test(text);
    const at = calledAt(scripts, words);
    const name = at === -1 ? null : (words[at] ?? "");
    out.push({ words, origin, calls: name, lost });
    if (name === null || path.includes(name)) continue;
    const called = commandsOf(scripts, String(scripts[name]), name, [...path, name]);
    // Arguments behind the name go to the last command of the called script.
    const extra = words.slice(at + 1).filter((word) => word !== "--");
    const end = called.at(-1);
    if (extra.length > 0 && end !== undefined)
      called.push({ ...end, words: [...(called.pop()?.words ?? []), ...extra], origin });
    out.push(...called);
  }
  return out;
}

const hasWord = (words: readonly string[], pattern: RegExp): boolean =>
  words.some((word) => pattern.test(word));

/** What makes a command rewrite files, in words, or null. */
function rewrites(words: readonly string[]): string | null {
  const tool = toolOf(words);
  if (
    tool === "oxfmt" &&
    !hasWord(
      words,
      /^(?:--check|--list-different|--init|--migrate|--lsp|--stdin-filepath|--help)\b/,
    )
  )
    return "runs oxfmt in write mode; a check must use --check";
  return tool === "oxlint" && hasWord(words, /^--fix\b/) ? "runs oxlint with a fix flag" : null;
}

/** How the flags of a command weaken the tool. */
function weakened(words: readonly string[]): string[] {
  const tool = toolOf(words);
  if (tool !== "oxlint") return [];
  const out: string[] = [];
  if (words.includes("--quiet")) out.push("hides warnings with --quiet");
  const max = /--max-warnings[\s=]+([0-9]+)/.exec(words.join(" "));
  if (max !== null && Number(max[1]) > 0) out.push(`allows ${max[1]} warnings`);
  if (hasWord(words, /^(?:-[AW]|--(?:allow|warn)(?:=|$))/))
    out.push("lowers rules on the command line");
  if (hasWord(words, /^--fix-(?:suggestions|dangerously)/))
    out.push("applies fixes that may change behaviour");
  if (words.includes("--disable-nested-config")) out.push("disables nested configuration");
  return out;
}

const isGate = (name: string): boolean =>
  GATE_STEPS.includes(name) || /^verify(?::|$)|(?:^|:)(?:check|ci)$/.test(name);
/** Programs that check nothing by themselves. */
const NO_TOOL = new Set(["", "echo", "printf", "true", ":", "cd", "set", "export", "exit"]);
const CHECKERS = new Set(["oxlint", "oxfmt", "tsc", "vue-tsc", "vitest", "check", "test"]);

function auditScripts(scripts: Record<string, unknown>): void {
  const reported = new Set<string>();
  const flag = (check: string, detail: string): void => {
    if (!reported.has(detail)) report(check, "package.json", detail);
    reported.add(detail);
  };
  for (const [name, body] of Object.entries(scripts)) {
    if (typeof body !== "string") continue;
    const commands = commandsOf(scripts, body, name, [name]);
    for (const { words, origin, calls, lost } of commands) {
      const script = `script "${origin}"`;
      if (origin === name || isGate(name))
        for (const how of weakened(words)) flag("script-flag", `${script} ${how}`);
      if (["oxlint", "oxfmt"].includes(toolOf(words)) && hasWord(words, /^(?:-c|--config(?:=|$))/))
        flag(
          "config-name",
          `${script} passes -c: the editor and nested lookup do not see that file`,
        );
      if (!isGate(name)) continue;
      const how = rewrites(words);
      if (how !== null)
        flag("script-flag", `${script} ${how}${origin === name ? "" : `, and "${name}" runs it`}`);
      if (lost && (calls === null ? CHECKERS.has(toolOf(words)) : isGate(calls)))
        flag("script-flag", `${script} loses the exit code of "${words.join(" ")}"; join with &&`);
    }
    if (!GATE_STEPS.includes(name)) continue;
    const tools = commands.filter(({ calls }) => calls === null).map(({ words }) => toolOf(words));
    const needed = { "format:check": "oxfmt", "lint:check": "oxlint" }[name];
    if (tools.every((tool) => NO_TOOL.has(tool)))
      flag("script-missing", `script "${name}" runs no tool`);
    else if (needed !== undefined && !tools.includes(needed))
      notChecked.push(`package.json: script "${name}" runs no ${needed} that this audit can see`);
  }
}

/** Reports gate-order when `name` exists and does not run `steps` in that order. */
function checkOrder(
  scripts: Record<string, unknown>,
  name: string,
  steps: readonly string[],
): boolean {
  const body = scripts[name];
  if (typeof body !== "string") return true;
  const called = commandsOf(scripts, body, name, [name]).flatMap(({ calls }) => calls ?? []);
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

function dependencies(pkg: Record<string, unknown>): Record<string, unknown> {
  return {
    ...(isObject(pkg["dependencies"]) ? pkg["dependencies"] : {}),
    ...(isObject(pkg["devDependencies"]) ? pkg["devDependencies"] : {}),
  };
}

/** `packageManager` decides, else the lockfile. Beside a Bun lockfile alone, pnpm-workspace.yaml is a leftover. */
function usesPnpm(folder: string, { packageManager }: Record<string, unknown>): boolean {
  const has = (name: string): boolean => existsSync(join(folder, name));
  if (typeof packageManager === "string") return packageManager.startsWith("pnpm@");
  return has("pnpm-lock.yaml") || (has(PNPM_WORKSPACE) && !(has("bun.lock") || has("bun.lockb")));
}

/** Whether pnpm installs from this folder. */
function isPnpmRoot(folder: string): boolean {
  const path = join(folder, "package.json");
  const pkg = existsSync(path) ? readJsonc(path) : null;
  return isObject(pkg) && usesPnpm(folder, pkg);
}

/** pnpm-workspace.yaml when pnpm is in use, else null. */
function pnpmWorkspace(
  folder: string,
  pkg: Record<string, unknown>,
): Record<string, unknown> | null {
  const name = PNPM_WORKSPACE;
  if (!usesPnpm(folder, pkg) || !existsSync(join(folder, name))) return null;
  try {
    const value: unknown = Bun.YAML.parse(readFileSync(join(folder, name), "utf8"));
    return isObject(value) ? value : {};
  } catch (error) {
    throw new InputError(
      `cannot read ${name}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/** The version behind `catalog:` or `catalog:<name>` of the workspace. */
function catalogVersion(root: string, name: string, version: string): string {
  const catalog = /^catalog:(.*)$/.exec(version)?.[1];
  if (catalog === undefined) return version;
  for (const folder of upToRepository(root)) {
    const path = join(folder, "package.json");
    const pkg = existsSync(path) ? readJsonc(path) : null;
    if (!isObject(pkg)) continue;
    const pnpm = pnpmWorkspace(folder, pkg);
    for (const holder of pnpm === null ? [pkg["workspaces"], pkg].filter(isObject) : [pnpm]) {
      const catalogs = isObject(holder["catalogs"]) ? holder["catalogs"] : {};
      const isDefault = catalog === "" || catalog === "default";
      for (const entries of [
        isDefault ? holder["catalog"] : null,
        catalogs[catalog || "default"],
      ]) {
        const found = isObject(entries) ? entries[name] : undefined;
        if (typeof found === "string") return found;
      }
    }
  }
  return version;
}

function auditPackage(root: string, pkg: Record<string, unknown>, typeAware: boolean): void {
  const deps = dependencies(pkg);
  for (const name of PINNED_PACKAGES) {
    const declared = deps[name];
    if (typeof declared !== "string") continue;
    const version = catalogVersion(root, name, declared);
    if (!/^=?[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?$/.test(version))
      report("version-range", "package.json", `${name} is "${version}", expected an exact version`);
  }
  if (deps["oxlint"] === undefined)
    report("config-missing", "package.json", "oxlint is not a dependency");
  if (deps["oxfmt"] === undefined)
    report("config-missing", "package.json", "oxfmt is not a dependency");
  const backends = ["oxlint-tsgolint", "tsrs"].filter((name) => installed(root, name) !== null);
  if (typeAware && backends.length === 0)
    report(
      "backend",
      "node_modules",
      "type-aware linting is on but neither oxlint-tsgolint nor tsrs is installed",
    );
  if (backends.length === 2)
    report(
      "backend",
      "node_modules",
      "both oxlint-tsgolint and tsrs are installed; Oxlint uses tsrs",
    );

  const scripts = isObject(pkg["scripts"]) ? pkg["scripts"] : {};
  for (const [old, replacement] of Object.entries(RENAMED)) {
    if (typeof scripts[old] !== "string") continue;
    if (BUN_BUILTINS.has(old) && upToRepository(root).some((folder) => isPnpmRoot(folder)))
      continue;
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
  checkOrder(scripts, "verify:full", ["verify"]);
  auditScripts(scripts);
}

/** The folders of the workspace packages, the root first. */
function packageFolders(root: string, pkg: Record<string, unknown>): string[] {
  const holder =
    pnpmWorkspace(root, pkg) ?? (isObject(pkg["workspaces"]) ? pkg["workspaces"] : null);
  const patterns = strings(holder === null ? pkg["workspaces"] : holder["packages"]);
  const foldersOf = (pattern: string): string[] => {
    const glob = `${pattern.replace(/^!?(?:\.\/)?/, "").replace(/\/$/, "")}/package.json`;
    return [...new Bun.Glob(glob).scanSync({ cwd: root })]
      .filter((path) => !path.split(/[\\/]/).includes("node_modules"))
      .map((path) => dirname(path));
  };
  const found = new Set(
    patterns.filter((pattern) => !pattern.startsWith("!")).flatMap((item) => foldersOf(item)),
  );
  for (const pattern of patterns)
    if (pattern.startsWith("!")) for (const folder of foldersOf(pattern)) found.delete(folder);
  found.delete("."); // The root comes first.
  return ["", ...[...found].toSorted()];
}

/** The commands of a script, also those in quotes, as in concurrently "eslint .". */
function toolsOf(body: string): string[] {
  const quoted = [...body.matchAll(/["']([^"']+ [^"']*)["']/g)].map((match) => match[1] ?? "");
  return [body, ...quoted].flatMap((text) => split(text).map(({ words }) => toolOf(words)));
}

function readPackage(root: string, file: string): Record<string, unknown> {
  const pkg = readJsonc(join(root, file));
  if (!isObject(pkg)) throw new InputError(`${file} is not a JSON object`);
  return pkg;
}

const scriptsOf = (pkg: Record<string, unknown>): [name: string, body: string][] =>
  Object.entries(isObject(pkg["scripts"]) ? pkg["scripts"] : {}).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string",
  );

/** What there is of ESLint, Prettier and Biome in one package. */
function leftoversIn(root: string, folder: string): Finding[] {
  const found: Finding[] = [];
  const add = (place: string, detail: string) =>
    found.push({ check: "leftover", file: place, detail });
  for (const name of readdirSync(join(root, folder)).toSorted()) {
    if (LEFTOVER_FILE.test(name)) add(join(folder, name), "a configuration of a replaced tool");
  }
  const file = join(folder, "package.json");
  const pkg = readPackage(root, file);
  const deps = dependencies(pkg);
  for (const name of LEFTOVER_PACKAGES)
    if (deps[name] !== undefined) add(file, `${name} is still a dependency`);
  for (const key of LEFTOVER_KEYS)
    if (pkg[key] !== undefined) add(file, `the key "${key}" configures a replaced tool`);
  for (const [name, body] of scriptsOf(pkg)) {
    const old = toolsOf(body).find((tool) => LEFTOVER_TOOLS.has(tool));
    if (old !== undefined) add(file, `script "${name}" still runs ${old}`);
  }
  return found;
}

/** Whether a folder shows Oxlint or Oxfmt: a configuration file, a hook, a dependency or a script. */
function showsOxc(folder: string): boolean {
  const names = readdirSync(folder);
  if (names.some((name) => /^\.?(?:oxlint|oxfmt)(?:rc)?(?:\.|$)/.test(name))) return true;
  const hooks = names.filter((name) => HOOK_FILE.test(name));
  const isRun = (name: string) =>
    /^[^#]*\box(?:lint|fmt)\b/m.test(readFileSync(join(folder, name), "utf8"));
  if (hooks.some((name) => isRun(name))) return true;
  if (!names.includes("package.json")) return false;
  const pkg = readPackage(folder, "package.json");
  const deps = dependencies(pkg);
  return (
    ["oxlint", "oxfmt", "oxlint-tsgolint"].some((name) => deps[name] !== undefined) ||
    scriptsOf(pkg).some(([, body]) => toolsOf(body).some((tool) => /^(?:oxlint|oxfmt)$/.test(tool)))
  );
}

/** Refuses a project whose own linter or formatter is another one: nothing there was replaced. */
function refuseOtherTools(
  root: string,
  folders: readonly string[],
  leftovers: readonly Finding[],
): void {
  if (leftovers.length === 0) return;
  const places = [...folders.map((folder) => join(root, folder)), ...upToRepository(root)];
  const hooks = places.map((folder) => join(folder, ".config")).filter((path) => existsSync(path));
  if ([...places, ...hooks].some((folder) => showsOxc(folder))) return;
  const nested: string[] = [];
  findNested(root, root, nested, [...OXLINT_FILES, ...OXFMT_FILES]);
  if (nested.length > 0) return;
  const text = leftovers.map(({ file, detail }) => `${basename(file)} ${detail}`).join("\n");
  const tools = TOOL_NAMES.filter((name) => new RegExp(name, "i").test(text));
  throw new InputError(
    `this project uses ${tools.join(" and ")} and neither Oxlint nor Oxfmt: the audit judges a setup with these two; to move to them, start with references/lint-format/migration.md`,
  );
}

function readHook(path: string): unknown {
  if (/\.jsonc?$/.test(path)) return readJsonc(path);
  const text = readFileSync(path, "utf8");
  try {
    return path.endsWith(".toml") ? Bun.TOML.parse(text) : Bun.YAML.parse(text);
  } catch (error) {
    throw new InputError(
      `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function auditHooks(root: string, pkg: Record<string, unknown>): void {
  const scripts = isObject(pkg["scripts"]) ? pkg["scripts"] : {};
  let staging: string[] = [];
  const visit = (file: string, value: unknown, name = ""): void => {
    if (Array.isArray(value)) for (const item of value) visit(file, item, name);
    if (!isObject(value)) return;
    const own = typeof value["name"] === "string" ? value["name"] : name;
    if (value["stage_fixed"] === true) staging.push(own);
    if (typeof value["run"] === "string") {
      for (const { words } of commandsOf(scripts, value["run"], file)) {
        const how = rewrites(words);
        if (how !== null) report("hook", file, `the hook ${how}: ${words.join(" ")}`);
      }
    }
    for (const [key, item] of Object.entries(value)) visit(file, item, key);
  };
  for (const folder of ["", ".config"]) {
    if (!existsSync(join(root, folder))) continue;
    for (const name of readdirSync(join(root, folder)))
      if (HOOK_FILE.test(name)) {
        staging = [];
        visit(join(folder, name), readHook(join(root, folder, name)));
        if (staging.length > 0)
          report(
            "hook",
            join(folder, name),
            `stage_fixed: true commits files the author never saw (${staging.join(", ")})`,
          );
      }
  }
  const others = readdirSync(root).filter((name) => /^(?:\.husky|\.?lint-?staged.*)$/.test(name));
  for (const name of [
    ...others,
    ...["lint-staged", "simple-git-hooks"].filter((key) => key in pkg),
  ])
    notChecked.push(`${name}: only the hooks of Lefthook are read`);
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
  else if (isTypeScript(oxfmtFile)) notChecked.push(`${oxfmtFile}: a TypeScript file is not read`);
  else readJsonc(join(root, oxfmtFile));
  for (const name of ODD_CONFIG_NAMES) {
    if (existsSync(join(root, name)))
      report("config-name", name, "not a name Oxlint or Oxfmt finds by itself; rename it");
  }
  const ignores = upToRepository(root)
    .map((folder) => join(folder, ".gitignore"))
    .filter((path) => existsSync(path));
  if (ignores.length === 0) {
    report(
      "gitignore",
      ".",
      "no .gitignore: Oxlint skips node_modules only because .gitignore names it",
    );
  } else if (
    !ignores.some((path) =>
      /^(?:\*\*\/|\/)?node_modules(?:\/\*{0,2})?\s*$/m.test(readFileSync(path, "utf8")),
    )
  ) {
    report("gitignore", ".gitignore", "does not name node_modules");
  }
  return { oxlintFile };
}

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, lint-setup-audit.ts <dir>`);
  return resolve(folder);
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let json = false;
  const folders: string[] = [];
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--root") {
      const next = argv[++index];
      if (next === undefined) throw new InputError("--root needs a value");
      root = resolve(next);
    } else if (arg === "--json") json = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  root = onlyFolder(argv, folders) ?? root;
  const pkgPath = join(root, "package.json");
  if (!existsSync(pkgPath)) throw new InputError(`no package.json in ${root}`);
  const pkg = readJsonc(pkgPath);
  if (!isObject(pkg)) throw new InputError("package.json is not a JSON object");

  const packages = packageFolders(root, pkg);
  const leftovers = packages.flatMap((folder) => leftoversIn(root, folder));
  refuseOtherTools(root, packages, leftovers);
  const { oxlintFile } = auditFiles(root);
  const typeAware = oxlintFile !== null && auditOxlint(root, oxlintFile);
  auditPackage(root, pkg, typeAware);
  auditHooks(root, pkg);
  findings.push(...leftovers);
  auditNested(root, oxlintFile);

  if (json) {
    console.log(JSON.stringify({ root, findings, notChecked }, null, 2));
  } else {
    for (const finding of findings)
      console.log(`${finding.check}: ${finding.file}: ${finding.detail}`);
    for (const item of notChecked) console.error(`lint-setup-audit: not checked: ${item}`);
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
