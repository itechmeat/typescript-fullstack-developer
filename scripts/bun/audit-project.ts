#!/usr/bin/env bun
/**
 * Checks a Bun project against the rules of references/bun/ and lists every
 * place that breaks one: lockfiles, package.json scripts, the Bun types in
 * tsconfig.json, bunfig.toml, GitHub Actions workflows and composite actions,
 * Dockerfiles and Containerfiles, and the pinned Bun version. Scripts, the
 * version of the types, foreign lockfiles and an existing bunfig.toml are
 * checked in every workspace too, everything else in the root. The compiler
 * options themselves are checked by the tsconfig audit of the topic typescript.
 *
 *   bun audit-project.ts [<dir> | --root <dir>] [--json] [--strict]
 *
 * Each finding names a rule, its severity (error or warn), the file, what is
 * wrong and the reference that explains it. Errors break a rule in a way
 * that causes a known failure (a CI install that rewrites the lockfile, a
 * config key Bun ignores, a server started in development mode). Warnings
 * are defaults this topic recommends.
 *
 * A project that names npm, pnpm or yarn in packageManager or
 * devEngines.packageManager, or has only their lockfiles, and shows no use of
 * Bun is an input error: there is nothing to judge. When it is one of theirs and
 * also uses Bun, its lockfile is not read and the install settings of bunfig.toml
 * are not judged; a lockfile of a second manager beside it is an error (BUN003).
 * In a project of pnpm the packages and catalogs come from pnpm-workspace.yaml, and
 * two more things are errors: an install by Bun in a script, a workflow or an image
 * (BUN005), and a root script that calls itself through `bun run --filter '*'` or
 * another filter that takes in the root (BUN006), which never ends. A call that
 * leads back through another script is not followed.
 *
 * Limits: other CI systems are named as "not read". A Dockerfile is judged by
 * its last stage and the stages under it. An install behind a package script
 * or a shell file is not followed, and folders with a dot are not searched.
 *
 * The Bun types (BUN022) are judged over the configurations the type check
 * reads: the root tsconfig.json and, when it has `references`, every
 * configuration they name, followed further down, each with its `extends`
 * chain. A reference may name a folder (its tsconfig.json) or a file. One
 * configuration of that set with "bun" in `types` is enough. An `extends`
 * that is not found makes the finding a warning. A reference that names no file is a finding (BUN023, error): `bun check`
 * and `tsc -b` fail on it with TS6053. A referenced file that cannot be
 * parsed is an input error.
 *
 * A script named check, lint or fmt (BUN014) is an error when another
 * script, or a workflow, calls the built-in of that name (`bun check` and
 * so on, without --no-script), because Bun 1.5 then runs the script in its
 * place. It is a warning when nothing calls it, or when each command of the
 * script is a tool of that same kind (`"lint": "oxlint"`): the caller gets
 * what it asked for.
 *
 * Exit codes:
 *   0  no error (warnings may be printed); with --strict, no finding at all
 *   1  at least one error; with --strict, at least one finding
 *   2  input error (no package.json, no use of Bun, a config file that cannot be parsed, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

import { InputError } from "../architecture/source.ts";
import { workspaceAround } from "../vite/workspace.ts";

const USAGE = `Usage: bun audit-project.ts [<dir>] [options]

Checks a Bun project against the rules of references/bun/.

  --root <dir>  the project folder, also as <dir> (default: the current directory)
  --json        print the findings as JSON
  --strict      exit 1 on warnings too
  --help        print this text

Exit codes: 0 no error, 1 errors found (or any finding with --strict), 2 input error.`;

type Severity = "error" | "warn";

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly message: string;
  readonly reference: string;
}

type Scripts = Readonly<Record<string, string>>;

const REF = "references/bun/";
/** The subcommands of Bun that write node_modules. */
const INSTALLS = new Set([
  "install",
  "i",
  "ci",
  "add",
  "a",
  "remove",
  "rm",
  "uninstall",
  "update",
  "up",
  "patch",
]);
/** Each lockfile of another manager with its owner. pnpm is first: it has checks of its own. */
const OWNERS: ReadonlyMap<string, string> = new Map([
  ["pnpm-lock.yaml", "pnpm"],
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["yarn.lock", "yarn"],
]);
/** Bun commands that parse their own flags, so a flag after their argument is fine. */
const BUN_SUBCOMMANDS = new Set([
  "build",
  "test",
  "install",
  "i",
  "add",
  "a",
  "remove",
  "rm",
  "uninstall",
  "update",
  "up",
  "x",
  "pm",
  "check",
  "lint",
  "fmt",
  "compile",
  "init",
  "create",
  "c",
  "upgrade",
  "audit",
  "outdated",
  "publish",
  "link",
  "patch",
  "why",
  "info",
  "ci",
  "exec",
  "repl",
]);
/** Bun flags that take the next word as their value. */
const VALUE_FLAGS = new Set([
  "--cwd",
  "--filter",
  "-F",
  "--env-file",
  "--preload",
  "-r",
  "--define",
  "-d",
  "--conditions",
  "--shell",
  "--port",
  "--watch-kill-signal",
]);
/** Flags that only work when written before the file or script name. */
const LEADING_FLAGS = [
  "--watch",
  "--hot",
  "--bun",
  "--check",
  "--filter",
  "--smol",
  "--inspect",
  "--inspect-brk",
  "--inspect-wait",
];
/** Flags that make an install fail on a lockfile that does not match. */
const FROZEN_FLAGS = new Set(["--frozen-lockfile", "--immutable", "--production", "-p"]);
const FULL_VERSION = /^(bun-)?v?\d+\.\d+\.\d+(-[\w.]+)?(\+\S+)?$/;
const OTHER_CI = [
  ".gitlab-ci.yml",
  ".circleci/config.yml",
  "azure-pipelines.yml",
  "bitbucket-pipelines.yml",
  "Jenkinsfile",
];

/** [test] keys that Bun 1.5 ignores without a warning. */
const IGNORED_TEST_KEYS = ["timeout", "isolate"];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function read(path: string): string {
  try {
    return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}

function parseWith(path: string, parse: (text: string) => unknown): unknown {
  try {
    return parse(read(path));
  } catch (error) {
    if (error instanceof InputError) throw error;
    throw new InputError(`cannot parse ${path}: ${messageOf(error)}`);
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const asStrings = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : typeof value === "string"
      ? [value]
      : [];

interface Command {
  readonly words: readonly string[];
  /** The command as written, to find its line. */
  readonly raw: string;
}

const SHELL_TOKEN =
  /(?<end>\n|;|&&?|\|\|?|[()])|(?<comment>(?<![^\s;&|(])#[^\n]*)|(?<word>(?:\\.|"(?:\\.|[^"\\])*"|'[^']*'|\$\{\{.*?\}\}|[<>]&|&>|[^\s;&|()"'\\])+)/gs;
const HEREDOC = /(?<!<)<<-?\s*(["']?)(\w+)\1([^\n]*)\n(?:[\s\S]*?\n)??[ \t]*\2(?=\n|$)/g;

const unquote = (word: string): string =>
  word.replace(
    /"((?:\\.|[^"\\])*)"|'([^']*)'|\\(.)/gs,
    (_, double?: string, single?: string, escaped?: string) =>
      double?.replace(/\\(["\\$`])/g, "$1") ?? single ?? escaped ?? "",
  );

/** Splits shell text into commands. The bodies of here-documents are data, comments are dropped. */
function commandsOf(script: string): Command[] {
  const text = script.replace(/\r/g, "").replace(/\\\n/g, " ").replace(HEREDOC, "$3");
  const commands: Command[] = [];
  let words: string[] = [];
  let start = 0;
  let end = 0;
  const flush = (): void => {
    if (words.length > 0) commands.push(...withNested(words, text.slice(start, end)));
    words = [];
  };
  for (const match of text.matchAll(SHELL_TOKEN)) {
    const word = match.groups?.word;
    if (word !== undefined) {
      if (words.length === 0) start = match.index;
      end = match.index + word.length;
      words.push(unquote(word));
    } else if (match.groups?.end !== undefined) flush();
  }
  flush();
  return commands;
}

/** A command, and the commands that it gets as text: `sh -c "..."`, `concurrently "..." "..."`. */
function withNested(words: readonly string[], raw: string): Command[] {
  const runsText = words.some((word) => /^(-\w*c|(.*\/)?concurrently)$/.test(word));
  const nested = runsText ? words.filter((word) => /\s/.test(word)).flatMap(commandsOf) : [];
  return [{ words, raw }, ...nested];
}

interface BunCall {
  /** The flags before the name. */
  readonly flags: readonly string[];
  /** The subcommand, script, file or package. */
  readonly name: string;
  readonly kind: "builtin" | "run" | "package";
  /** The words after the name, up to `--`. */
  readonly args: readonly string[];
}

/** The call of Bun in a command, if there is one. */
function bunCall(words: readonly string[]): BunCall | undefined {
  if (/^(echo|printf|git|grep|rg)$/.test(words[0] ?? "")) return undefined;
  const at = words.findIndex((word) => /^([~./$].*\/)?bunx?$/.test(word));
  if (at === -1) return undefined;
  const flags: string[] = [];
  let index = at + 1;
  const skipFlags = (): void => {
    while (words[index]?.startsWith("-")) {
      const flag = words[index++] ?? "";
      flags.push(flag);
      if (VALUE_FLAGS.has(flag)) index++;
    }
  };
  skipFlags();
  let kind: BunCall["kind"] = "run";
  if (words[at]?.endsWith("bunx")) kind = "package";
  else if (words[index] === "x" || words[index] === "run") {
    if (words[index] === "x") kind = "package";
    index++;
    skipFlags();
  } else if (BUN_SUBCOMMANDS.has(words[index] ?? "")) kind = "builtin";
  const name = words[index];
  if (name === undefined) return undefined;
  const rest = words.slice(index + 1);
  const stop = rest.indexOf("--");
  return { flags, name, kind, args: stop === -1 ? rest : rest.slice(0, stop) };
}

/** `bun install` that may rewrite the lockfile. A global install has none. */
function isUnfrozenInstall(words: readonly string[]): boolean {
  const call = bunCall(words);
  if (call?.kind !== "builtin" || !/^(install|i)$/.test(call.name)) return false;
  return ![...call.flags, ...call.args].some(
    (word) => FROZEN_FLAGS.has(word.replace(/=true$/, "")) || word === "-g" || word === "--global",
  );
}

/** Whether a command starts Bun with --hot or --watch, itself or through a package script. */
function startsInWatchMode(
  words: readonly string[],
  scripts: Scripts,
  seen: readonly string[] = [],
): boolean {
  const call = bunCall(words);
  if (call?.flags.some((flag) => /^--(hot|watch)$/.test(flag))) return true;
  const other = /^(?:npm|pnpm|yarn) (?:run )?([\w:.-]+)/.exec(words.join(" "))?.[1];
  const name = call?.kind === "run" ? call.name : other;
  const body = name === undefined || seen.includes(name) ? undefined : scripts[name];
  if (name === undefined || body === undefined) return false;
  return commandsOf(body).some((command) =>
    startsInWatchMode(command.words, scripts, [...seen, name]),
  );
}

interface LateFlag {
  readonly flag: string;
  readonly target: string;
  /** False when the program may have a flag of that name. */
  readonly certain: boolean;
}

/** A Bun flag written after the name, where the program gets it instead of Bun. */
function lateFlag(
  words: readonly string[],
  scripts: Scripts,
  folder: string,
  seen: readonly string[] = [],
): LateFlag | undefined {
  const call = bunCall(words);
  if (call === undefined || call.kind === "builtin") return undefined;
  const { name: target, args } = call;
  if (args.includes("--bun")) return { flag: "--bun", target, certain: true };
  if (call.kind === "package") return undefined;
  const body = seen.includes(target) ? undefined : scripts[target];
  if (body !== undefined) {
    // The words are added to the last command of the script.
    const last = commandsOf(body).at(-1)?.words ?? [];
    const late = lateFlag([...last, ...args], scripts, folder, [...seen, target]);
    return late !== undefined && args.includes(late.flag) ? { ...late, target } : undefined;
  }
  // A name that is neither a script nor a file is the program of a package, with flags of its own.
  if (!/[./]/.test(target)) return undefined;
  const flag = args.find((word) => LEADING_FLAGS.includes(word.split("=")[0] ?? ""));
  if (flag === undefined) return undefined;
  const path = join(folder, target);
  const source = existsSync(path) && statSync(path).isFile() ? read(path) : "";
  const name = /\w[\w-]*/.exec(flag)?.[0] ?? "";
  if (source.includes(name) && /\bargv\b|parseArgs|commander|yargs|\bcac\b|citty/.test(source))
    return undefined;
  return { flag, target, certain: !/^--(check|filter)\b/.test(flag) };
}

class Audit {
  readonly findings: Finding[] = [];
  /** Files that this script knows to matter and cannot judge. */
  readonly unread: string[] = [];
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  add(rule: string, severity: Severity, file: string, message: string, reference: string): void {
    this.findings.push({ rule, severity, file, message, reference: REF + reference });
  }

  exists(name: string): boolean {
    return existsSync(join(this.root, name));
  }
}

/** The package manager that the manifest names, "" for none or for a choice of several. */
function namedManager({ packageManager, devEngines }: Record<string, unknown>): string {
  if (typeof packageManager === "string") return /^\w+/.exec(packageManager)?.[0] ?? "";
  const engine = isRecord(devEngines) ? devEngines.packageManager : undefined;
  const names = (Array.isArray(engine) ? engine : [engine]).flatMap((item: unknown) =>
    isRecord(item) && typeof item.name === "string" ? [item.name] : [],
  );
  return new Set(names).size === 1 ? (names[0] ?? "") : "";
}

/** The package manager other than Bun that installs the project, "" for none. */
function otherManager(root: string, manifest: Record<string, unknown>): string {
  const has = (name: string): boolean => existsSync(join(root, name));
  const named = namedManager(manifest);
  if (named !== "") return /^(?:npm|pnpm|yarn)$/.test(named) ? named : "";
  if (has("bun.lock") || has("bun.lockb")) return "";
  return [...OWNERS].find(([name]) => has(name))?.[1] ?? "";
}

/** An install elsewhere, or none at all. */
const WRITES_NOTHING_HERE = /^(-g|--global|-h|--help|--dry-run)$/;

/** The subcommand of a command that installs with Bun into the project, "" for none. */
function installByBun(words: readonly string[]): string {
  const call = bunCall(words);
  if (call?.kind !== "builtin" || !INSTALLS.has(call.name)) return "";
  const options = [...call.flags, ...call.args];
  return options.some((word) => WRITES_NOTHING_HERE.test(word)) ? "" : call.name;
}

function addInstallByBun(audit: Audit, place: string, name: string): void {
  audit.add(
    "BUN005",
    "error",
    place,
    `bun ${name} in a project that pnpm installs: pnpm-lock.yaml is not kept; use pnpm`,
    "pnpm.md",
  );
}

/** The script that a call of Bun runs in filtered packages, and the filters. */
function filteredRun(words: readonly string[]): { name: string; filters: string[] } {
  const filters: string[] = [];
  let index = words.findIndex((word) => /^([~./$].*\/)?bun$/.test(word)) + 1;
  if (index === 0) return { name: "", filters };
  for (; index < words.length; index++) {
    const word = words[index] ?? "";
    const joined = /^(?:--filter=|-F=?)(.+)$/.exec(word)?.[1];
    if (joined !== undefined) filters.push(joined);
    else if (word === "--filter" || word === "-F") filters.push(words[++index] ?? "");
    else if (VALUE_FLAGS.has(word)) index++;
    else if (!word.startsWith("-") && word !== "run") return { name: word, filters };
  }
  return { name: "", filters };
}

/**
 * Whether Bun takes the root for one of the filtered packages. Run on Bun 1.5.0 without
 * `workspaces` in package.json: a filter is a name or a path, the root is reached by its
 * name or by ".", and one filter with "!" that fits takes it out.
 */
function takesInRoot(filters: readonly string[], name: unknown): boolean {
  const fits = (filter: string): boolean =>
    filter === "." ||
    (typeof name === "string" && !filter.startsWith(".") && new Bun.Glob(filter).match(name));
  const refused = filters.filter((filter) => filter.startsWith("!"));
  const wanted = filters.filter((filter) => !filter.startsWith("!"));
  if (filters.length === 0 || refused.some((filter) => fits(filter.slice(1)))) return false;
  return wanted.length === 0 ? typeof name === "string" : wanted.some(fits);
}

/** What only a project of pnpm can get wrong in its scripts. */
function checkScriptsOfPnpm(audit: Audit, { folder, manifest, scripts }: Package): void {
  const file = join(folder, "package.json");
  for (const [name, body] of Object.entries(scripts)) {
    for (const { words } of commandsOf(body)) {
      const install = installByBun(words);
      if (install !== "") addInstallByBun(audit, `${file} (${name})`, install);
      if (folder !== "" || manifest["workspaces"] !== undefined) continue;
      const run = filteredRun(words);
      if (run.name !== name || !takesInRoot(run.filters, manifest["name"])) continue;
      audit.add(
        "BUN006",
        "error",
        `${file} (${name})`,
        `Bun counts the root as a package here, so the script starts itself without end; write "pnpm -r --fail-if-no-match run ${name}"`,
        "pnpm.md",
      );
    }
  }
}

/** Whether anything in the project says that Bun installs, runs or builds it. */
function usesBun(audit: Audit, packages: readonly Package[]): boolean {
  const files = ["bun.lock", "bun.lockb", "bunfig.toml", ".bun-version"];
  if (files.some((file) => audit.exists(file)) || versionIn(audit, "package.json") !== "")
    return true;
  const bun = /(?<![\w./-])bunx?(?![\w./-])/;
  return (
    packages.some(
      ({ manifest, scripts }) =>
        hasBunTypes(manifest) || Object.values(scripts).some((it) => bun.test(it)),
    ) ||
    workflowFiles(audit.root).some((path) =>
      stepsOf(readYaml(path)).some((step) => step.setsUpBun || bun.test(step.run ?? "")),
    ) ||
    findFiles(audit.root, "", IMAGE_FILE).some((name) =>
      stagesOf(instructionsOf(read(join(audit.root, name)))).some(
        ({ image, instructions }) =>
          BUN_IMAGE.test(image) ||
          instructions.some(
            (item) =>
              /^(?:RUN|CMD|ENTRYPOINT)$/.test(item.name) &&
              commandsIn(item.text).some(({ words }) => bunCall(words) !== undefined),
          ),
      ),
    )
  );
}

function checkLockfiles(audit: Audit, manifest: Record<string, unknown>): void {
  const hasDependencies = ["dependencies", "devDependencies", "optionalDependencies"].some(
    (field) => isRecord(manifest[field]) && Object.keys(manifest[field]).length > 0,
  );
  if (hasDependencies && !audit.exists("bun.lock") && !audit.exists("bun.lockb")) {
    audit.add(
      "BUN001",
      "error",
      "bun.lock",
      "no lockfile: a frozen install protects nothing; run bun install and commit bun.lock",
      "packages.md",
    );
  }
  if (audit.exists("bun.lockb")) {
    audit.add(
      "BUN002",
      "warn",
      "bun.lockb",
      "binary lockfile: convert with bun install --save-text-lockfile --frozen-lockfile --lockfile-only",
      "packages.md",
    );
  }
}

/** The lockfiles that are not those of the manager; `manager` is "" for Bun. */
function checkForeignLockfiles(audit: Audit, folder: string, manager: string): void {
  const own = [...OWNERS].filter(([, owner]) => owner === manager).map(([name]) => name);
  const hasOwn = own.some((name) => audit.exists(name));
  const ofBun = manager !== "" && hasOwn ? ["bun.lock", "bun.lockb"] : [];
  const others = [...OWNERS.keys(), ...ofBun].filter((name) => !own.includes(name));
  for (const name of others.map((file) => join(folder, file))) {
    if (audit.exists(name)) {
      audit.add(
        "BUN003",
        "error",
        name,
        "two lockfiles drift apart; keep the one of the manager that installs this project",
        "node-compat.md",
      );
    }
  }
}

interface Package {
  /** The folder, relative to the root; "" for the root. */
  readonly folder: string;
  readonly manifest: Record<string, unknown>;
  readonly scripts: Scripts;
}

function readPackage(root: string, folder: string): Package {
  const path = join(root, folder, "package.json");
  const manifest = parseWith(path, (text) => JSON.parse(text));
  if (!isRecord(manifest)) throw new InputError(`cannot parse ${path}: not a JSON object`);
  const scripts = Object.fromEntries(
    Object.entries(isRecord(manifest.scripts) ? manifest.scripts : {}).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
  return { folder, manifest, scripts };
}

/** What pnpm-workspace.yaml says; empty when there is none. */
function readPnpmSettings(root: string): Record<string, unknown> {
  const path = join(root, "pnpm-workspace.yaml");
  if (!existsSync(path)) return {};
  const settings = parseWith(path, (text) => Bun.YAML.parse(text)) ?? {};
  if (!isRecord(settings)) throw new InputError(`cannot parse ${path}: it holds no settings`);
  return settings;
}

/**
 * The root and every workspace it declares; an entry with `!` takes folders out.
 * The third argument is package.json, or for pnpm the settings of its own file.
 */
function readPackages(
  root: string,
  top: Package,
  { workspaces }: Record<string, unknown>,
): Package[] {
  const patterns = asStrings(isRecord(workspaces) ? workspaces.packages : workspaces).map(
    (pattern) => pattern.replace(/^(!?)\.\//, "$1").replace(/\/$/, ""),
  );
  const out = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => new Bun.Glob(pattern.slice(1)));
  const folders = new Set<string>();
  for (const pattern of patterns.filter((entry) => !entry.startsWith("!"))) {
    for (const file of new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: root })) {
      const folder = dirname(file);
      if (!/(^|\/)node_modules(\/|$)/.test(folder) && !out.some((glob) => glob.match(folder)))
        folders.add(folder);
    }
  }
  folders.delete(".");
  return [top, ...[...folders].toSorted().map((folder) => readPackage(root, folder))];
}

/** Dependencies and development dependencies in one record. */
const dependenciesOf = (manifest: Record<string, unknown>): Record<string, unknown> => ({
  ...(isRecord(manifest.dependencies) ? manifest.dependencies : {}),
  ...(isRecord(manifest.devDependencies) ? manifest.devDependencies : {}),
});

const hasBunTypes = (manifest: Record<string, unknown>): boolean => {
  const all = dependenciesOf(manifest);
  return all["@types/bun"] !== undefined || all["bun-types"] !== undefined;
};

/** The range behind `catalog:` or `catalog:<name>`; any other value as it is. */
function resolveCatalog(value: unknown, name: string, root: Record<string, unknown>): unknown {
  if (typeof value !== "string" || !value.startsWith("catalog:")) return value;
  const key = value.slice("catalog:".length).trim();
  for (const home of [root.workspaces, root]) {
    if (!isRecord(home)) continue;
    const named = isRecord(home.catalogs) ? home.catalogs[key] : undefined;
    const catalog = key === "" || key === "default" ? (home.catalog ?? named) : named;
    if (isRecord(catalog) && catalog[name] !== undefined) return catalog[name];
  }
  return value;
}

function checkTypesPackage(
  audit: Audit,
  packages: readonly Package[],
  settings: Record<string, unknown>,
): void {
  if (audit.exists("tsconfig.json") && !packages.some((item) => hasBunTypes(item.manifest))) {
    audit.add(
      "BUN010",
      "warn",
      "package.json",
      "no @types/bun: add it to the development dependencies",
      "types-and-modules.md",
    );
  }
  for (const { folder, manifest } of packages) {
    const written = dependenciesOf(manifest)["@types/bun"];
    const version = resolveCatalog(written, "@types/bun", settings);
    if (typeof version === "string" && /^([a-z][\w-]*|\*|)$/i.test(version.trim())) {
      audit.add(
        "BUN011",
        "warn",
        join(folder, "package.json"),
        `@types/bun is "${version}": pin it to the Bun version`,
        "types-and-modules.md",
      );
    }
  }
}

const TOOLS: Readonly<Record<string, RegExp>> = {
  check: /^(?:tsc|tsgo|vue-tsc|svelte-check)$/,
  lint: /^(?:oxlint|eslint|biome|biomejs|tslint|xo)$/,
  fmt: /^(?:oxfmt|prettier|biome|biomejs|dprint)$/,
};

/** Whether every command of the script is a tool that does what the built-in of that name does. */
function doesSameJob(name: string, script = ""): boolean {
  const commands = commandsOf(script);
  return (
    commands.length > 0 &&
    commands.every(({ words }) => words.slice(0, 3).some((word) => TOOLS[name]?.test(word)))
  );
}

function checkScripts(audit: Audit, { folder, scripts }: Package): void {
  const file = join(folder, "package.json");
  for (const [name, value] of Object.entries(scripts)) {
    const commands = commandsOf(value);
    if (
      /^(start|serve|prod|production)(:|$)/.test(name) &&
      !/:(dev|development|watch|local|debug|test)\b/.test(name) &&
      commands.some(({ words }) => startsInWatchMode(words, scripts, [name]))
    ) {
      audit.add(
        "BUN012",
        "error",
        file,
        `script "${name}" starts with --hot or --watch: development mode serves source code in error pages`,
        "http-server.md",
      );
    }
    for (const { words } of commands) {
      const late = lateFlag(words, scripts, join(audit.root, folder), [name]);
      if (late === undefined) continue;
      audit.add(
        "BUN013",
        late.certain ? "error" : "warn",
        file,
        `script "${name}": ${late.flag} after "${late.target}" goes to the program, not to Bun; ${late.certain ? "put it right after bun" : "if you meant the flag of Bun, put it right after bun"}`,
        "runtime.md",
      );
    }
  }
  const renamed: Readonly<Record<string, string>> = {
    check: '"verify" for the gate, "typecheck" for a type check',
    lint: '"lint:check"',
    fmt: '"format"',
  };
  for (const [name, replacement] of Object.entries(renamed)) {
    if (scripts[name] === undefined) continue;
    const callsBuiltin = (text: string): boolean =>
      commandsOf(text).some(({ words }) => {
        const call = bunCall(words);
        return (
          call?.kind === "builtin" &&
          call.name === name &&
          ![...call.flags, ...call.args].includes("--no-script")
        );
      });
    const callers = Object.entries(scripts)
      .filter(([other, body]) => other !== name && callsBuiltin(body))
      .map(([other]) => `"${other}"`);
    if (folder === "") {
      for (const path of workflowFiles(audit.root)) {
        if (stepsOf(readYaml(path)).some((step) => callsBuiltin(step.run ?? "")))
          callers.push(relative(audit.root, path));
      }
    }
    const called = callers.length > 0 && !doesSameJob(name, scripts[name]);
    audit.add(
      "BUN014",
      called ? "error" : "warn",
      file,
      called
        ? `script "${name}" is run in place of the built-in bun ${name}, which ${callers.join(", ")} calls; rename it: ${replacement}`
        : `script "${name}" replaces the built-in bun ${name}; rename it: ${replacement}`,
      "runtime.md",
    );
  }
}

/** The Bun version that a file for the setup action names, "" when it names none. */
function versionIn(audit: Audit, file: string): string {
  if (!audit.exists(file)) return "";
  const text = read(join(audit.root, file)).trim();
  if (basename(file) === "package.json") {
    const manifest = parseWith(join(audit.root, file), (source) => JSON.parse(source));
    if (!isRecord(manifest)) return "";
    const manager = typeof manifest.packageManager === "string" ? manifest.packageManager : "";
    if (manager.startsWith("bun@")) return manager.slice("bun@".length);
    const engine = isRecord(manifest.engines) ? manifest.engines.bun : undefined;
    return typeof engine === "string" ? engine : "";
  }
  if (basename(file) === ".bun-version") return text;
  return /^\s*"?bun"?\s*[=\s]\s*"?([^\s"]+)/m.exec(text)?.[1] ?? "";
}

function checkVersionPin(audit: Audit): void {
  const files = [".bun-version", "package.json", ".tool-versions", "mise.toml"];
  if (files.some((file) => FULL_VERSION.test(versionIn(audit, file)))) return;
  const setups = workflowFiles(audit.root)
    .flatMap((path) => stepsOf(readYaml(path)))
    .filter((step) => step.setsUpBun);
  if (setups.length > 0 && setups.every((step) => pinsBun(audit, step))) return;
  const loose = files.find((file) => audit.exists(file) && versionIn(audit, file) !== "");
  audit.add(
    "BUN070",
    "warn",
    loose ?? "package.json",
    loose === undefined
      ? "Bun version not pinned for CI: add .bun-version and read it in the setup action"
      : `Bun version "${versionIn(audit, loose)}" is not a full version, so CI takes the newest that fits: write one such as 1.5.0`,
    "delivery.md",
  );
}

interface TsconfigNode {
  /** Path relative to the project root. */
  readonly file: string;
  /** compilerOptions.types after the extends chain, or undefined when no file of the chain sets it. */
  readonly types: readonly string[] | undefined;
  /** The extends targets that could not be found. */
  readonly unresolved: readonly string[];
  readonly references: readonly string[];
}

/** The path a `references` entry or an `extends` value names: a folder means its tsconfig.json. */
function configPath(from: string, target: string): string {
  const path = resolve(dirname(from), target);
  return existsSync(path) && statSync(path).isDirectory() ? join(path, "tsconfig.json") : path;
}

interface TypesOption {
  readonly types: readonly string[] | undefined;
  readonly unresolved: readonly string[];
}

/** `types` of a configuration, or that of the last entry of `extends` that sets it. */
function inheritedTypes(root: string, path: string, seen: readonly string[]): TypesOption {
  const config = parseWith(path, (text) => Bun.JSONC.parse(text));
  const record = isRecord(config) ? config : {};
  const options = isRecord(record.compilerOptions) ? record.compilerOptions : {};
  if ("types" in options) return { types: asStrings(options.types), unresolved: [] };
  const unresolved: string[] = [];
  for (const parent of asStrings(record.extends).toReversed()) {
    const named = /^[./]/.test(parent)
      ? configPath(path, parent)
      : configPath(join(root, "node_modules", "x"), parent);
    const next = existsSync(named) ? named : `${named}.json`;
    if (!existsSync(next)) unresolved.push(parent);
    else if (!seen.includes(next)) {
      const inherited = inheritedTypes(root, next, [...seen, next]);
      unresolved.push(...inherited.unresolved);
      if (inherited.types !== undefined) return { types: inherited.types, unresolved };
    }
  }
  return { types: undefined, unresolved };
}

function readTsconfig(audit: Audit, path: string): TsconfigNode {
  const config = parseWith(path, (text) => Bun.JSONC.parse(text));
  const entries = isRecord(config) && Array.isArray(config.references) ? config.references : [];
  const references = entries.flatMap((entry) =>
    isRecord(entry) && typeof entry.path === "string" ? [configPath(path, entry.path)] : [],
  );
  const file = relative(audit.root, path);
  return { file, references, ...inheritedTypes(audit.root, path, [path]) };
}

function checkTsconfig(audit: Audit, manifest: Record<string, unknown>): void {
  if (!audit.exists("tsconfig.json")) return;
  const nodes: TsconfigNode[] = [];
  const queue = [join(audit.root, "tsconfig.json")];
  const visited = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift() ?? "";
    if (visited.has(path)) continue;
    visited.add(path);
    if (!existsSync(path)) {
      audit.add(
        "BUN023",
        "error",
        "tsconfig.json",
        `a reference names ${relative(audit.root, path)}, which does not exist: bun check and tsc -b fail on it with TS6053`,
        "types-and-modules.md",
      );
      continue;
    }
    const node = readTsconfig(audit, path);
    nodes.push(node);
    queue.push(...node.references);
  }
  if (!hasBunTypes(manifest)) return;
  const hasBun = nodes.some((node) =>
    (node.types ?? []).some((name) => ["bun", "bun-types", "@types/bun", "*"].includes(name)),
  );
  if (!hasBun) {
    const names = nodes.map((node) => node.file).join(", ");
    const unresolved = nodes.flatMap((node) =>
      node.unresolved.map((target) => `${node.file} extends ${target}, which was not read`),
    );
    const where =
      nodes.length > 1
        ? `no configuration the type check reads (${names}) lists "bun" in compilerOptions.types`
        : 'compilerOptions.types lacks "bun"';
    audit.add(
      "BUN022",
      unresolved.length > 0 ? "warn" : "error",
      "tsconfig.json",
      `${where}: TypeScript 6 and later include no @types package by default${unresolved.length > 0 ? `; ${unresolved.join("; ")}` : ""}`,
      "types-and-modules.md",
    );
  }
}

function checkRootBunfig(audit: Audit, installsWithBun: boolean): void {
  const file = "bunfig.toml";
  if (!audit.exists(file)) {
    audit.add(
      "BUN030",
      "warn",
      file,
      installsWithBun
        ? "no bunfig.toml: auto-install and the release-age gate keep their defaults; start from templates/bun/bunfig.toml"
        : 'no bunfig.toml: auto-install keeps its default; write auto = "disable" under [install]',
      "runtime.md",
    );
    return;
  }
  const config = readBunfig(audit, file);
  const install = isRecord(config.install) ? config.install : {};
  if (install.auto !== "disable") {
    audit.add(
      "BUN030",
      "warn",
      file,
      '[install] auto is not "disable": a missing install pulls latest from the registry',
      "runtime.md",
    );
  }
  if (!installsWithBun) return;
  if (install.minimumReleaseAge === undefined) {
    audit.add(
      "BUN031",
      "warn",
      file,
      "[install] minimumReleaseAge not set: brand-new versions install at once",
      "supply-chain.md",
    );
  } else if (Number(install.minimumReleaseAge) < 3600) {
    audit.add(
      "BUN031",
      "warn",
      file,
      `[install] minimumReleaseAge ${JSON.stringify(install.minimumReleaseAge)} is ${Number(install.minimumReleaseAge) === 0 ? "off" : "a number of seconds"}: write "3d" for three days`,
      "supply-chain.md",
    );
  }
  if (install.linker === undefined) {
    audit.add(
      "BUN034",
      "warn",
      file,
      "[install] linker not set: the layout is not stored in bun.lock and changes with the next clean install",
      "packages.md",
    );
  }
}

/** The keys that are wrong wherever the file stands. */
function checkBunfigKeys(audit: Audit, file: string): void {
  if (!audit.exists(file)) return;
  const config = readBunfig(audit, file);
  const folder = dirname(file);
  const test = isRecord(config.test) ? config.test : {};
  for (const key of IGNORED_TEST_KEYS) {
    if (key in test) {
      audit.add(
        "BUN032",
        "error",
        file,
        `[test] ${key} is not a bunfig key and is ignored; use the command-line flag in the test script`,
        "testing.md",
      );
    }
  }
  const run = isRecord(config.run) ? config.run : {};
  if ("watch" in run) {
    audit.add(
      "BUN032",
      "error",
      file,
      "[run] watch is not a bunfig key and is ignored; use the --watch flag",
      "runtime.md",
    );
  }
  const threshold = test.coverageThreshold;
  if (typeof threshold === "number" && threshold > 1) {
    audit.add(
      "BUN033",
      "error",
      file,
      `coverageThreshold ${threshold} is not a fraction; write ${threshold / 100}`,
      "testing.md",
    );
  }
  if (isRecord(threshold)) {
    for (const [key, value] of Object.entries(threshold)) {
      if (!["lines", "functions", "statements"].includes(key)) {
        audit.add(
          "BUN033",
          "error",
          file,
          `coverageThreshold.${key} is ignored; the keys are lines and functions`,
          "testing.md",
        );
      } else if (typeof value === "number" && value > 1) {
        audit.add(
          "BUN033",
          "error",
          file,
          `coverageThreshold.${key} = ${value} is not a fraction`,
          "testing.md",
        );
      }
    }
  }
  const ignored = [...asStrings(test.pathIgnorePatterns)].map((pattern) =>
    pattern.replace(/^(\.\/|\*\*\/)/, ""),
  );
  for (const output of ["dist", "build"]) {
    const path = join(audit.root, folder, output);
    if (!existsSync(path) || !statSync(path).isDirectory()) continue;
    const covered =
      typeof test.root === "string" ||
      ignored.some((pattern) => pattern.startsWith(`${output}/`) || pattern === output);
    if (!covered) {
      audit.add(
        "BUN035",
        "warn",
        file,
        `${output}/ exists and is not in [test] pathIgnorePatterns: built test files run a second time`,
        "testing.md",
      );
    }
  }
  const serve = isRecord(config.serve) && isRecord(config.serve.static) ? config.serve.static : {};
  if (serve.env === "inline") {
    audit.add(
      "BUN036",
      "error",
      file,
      '[serve.static] env = "inline" copies every server variable into the page; use "PUBLIC_*"',
      "fullstack.md",
    );
  }
}

const readYaml = (path: string): unknown => parseWith(path, (text) => Bun.YAML.parse(text));

/** Files under a folder whose name matches, without node_modules and folders with a dot. */
function findFiles(root: string, folder: string, pattern: RegExp): string[] {
  let entries;
  try {
    entries = readdirSync(join(root, folder), { withFileTypes: true });
  } catch (error) {
    throw new InputError(`cannot read ${join(root, folder)}: ${messageOf(error)}`);
  }
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" || entry.name.startsWith(".")
        ? []
        : findFiles(root, path, pattern);
    return entry.isFile() && pattern.test(entry.name) ? [path] : [];
  });
}

/** The workflows and the composite actions of the repository. */
function workflowFiles(root: string): string[] {
  return [
    { folder: ".github/workflows", pattern: /\.ya?ml$/ },
    { folder: ".github/actions", pattern: /^action\.ya?ml$/ },
  ].flatMap(({ folder, pattern }) =>
    existsSync(join(root, folder))
      ? findFiles(root, folder, pattern).map((file) => join(root, file))
      : [],
  );
}

interface Step {
  readonly run: string | undefined;
  readonly setsUpBun: boolean;
  readonly inputs: Record<string, unknown>;
}

/** Every step in a workflow or an action, wherever it stands in the file. */
function stepsOf(value: unknown): Step[] {
  if (Array.isArray(value)) return value.flatMap(stepsOf);
  if (!isRecord(value)) return [];
  const run = typeof value.run === "string" ? value.run : undefined;
  const setsUpBun = typeof value.uses === "string" && value.uses.startsWith("oven-sh/setup-bun@");
  const inputs = isRecord(value.with) ? value.with : {};
  const own = run !== undefined || setsUpBun ? [{ run, setsUpBun, inputs }] : [];
  return [...own, ...Object.values(value).flatMap(stepsOf)];
}

/** An expression is decided at run time and counts as a version. */
const isFixedVersion = (value: unknown): boolean =>
  FULL_VERSION.test(String(value)) || String(value).includes("${{");

function pinsBun(audit: Audit, { inputs }: Step): boolean {
  if ("bun-version" in inputs) return isFixedVersion(inputs["bun-version"]);
  const file = inputs["bun-version-file"];
  return (
    typeof file === "string" && isFixedVersion(file.includes("${{") ? file : versionIn(audit, file))
  );
}

function checkWorkflows(audit: Audit, frozen: boolean, isPnpm: boolean): void {
  const pinned = FULL_VERSION.test(versionIn(audit, "package.json"));
  for (const path of workflowFiles(audit.root)) {
    const file = relative(audit.root, path);
    const lines = read(path)
      .split("\n")
      .map((line) => line.replace(/^\s*#.*/, ""));
    const used = new Set<number>();
    /** The file with the next line that holds one of the texts, or the file alone. */
    const place = (...texts: readonly string[]): string => {
      for (const text of texts) {
        const index = lines.findIndex((line, at) => line.includes(text) && !used.has(at));
        if (index === -1) continue;
        used.add(index);
        return `${file}:${index + 1}`;
      }
      return file;
    };
    for (const step of stepsOf(readYaml(path))) {
      for (const { words, raw } of commandsOf(step.run ?? "")) {
        const install = isPnpm ? installByBun(words) : "";
        if (install !== "") addInstallByBun(audit, place(raw, `bun ${install}`), install);
        if (isPnpm || frozen || !isUnfrozenInstall(words)) continue;
        audit.add(
          "BUN040",
          "error",
          place(raw, "bun install", "bun i"),
          "bun install in CI rewrites bun.lock instead of failing; use bun ci",
          "packages.md",
        );
      }
      if (!step.setsUpBun) continue;
      const where = place("oven-sh/setup-bun@");
      const version = step.inputs["bun-version"];
      if (version !== undefined && !isFixedVersion(version)) {
        audit.add(
          "BUN042",
          "warn",
          where,
          `bun-version ${JSON.stringify(version)} is not a fixed version`,
          "delivery.md",
        );
      } else if (version === undefined && !("bun-version-file" in step.inputs) && !pinned) {
        audit.add(
          "BUN041",
          "warn",
          where,
          "setup-bun without bun-version or bun-version-file installs whatever packageManager or latest says",
          "delivery.md",
        );
      }
    }
  }
  for (const name of OTHER_CI) {
    if (audit.exists(name)) audit.unread.push(`${name} (only GitHub Actions is checked)`);
  }
}

interface Instruction {
  readonly name: string;
  readonly text: string;
  readonly line: number;
}

/** The instructions of a Dockerfile, with continued lines and here-documents joined. */
function instructionsOf(source: string): Instruction[] {
  const lines = source.replace(/\r/g, "").split("\n");
  const instructions: Instruction[] = [];
  for (let index = 0; index < lines.length; index++) {
    const match = /^\s*([A-Za-z]+)\s+(.*)$/.exec(lines[index] ?? "");
    if (match === null) continue;
    const name = (match[1] ?? "").toUpperCase();
    const line = index + 1;
    let text = match[2] ?? "";
    while (/\\\s*$/.test(text) && index + 1 < lines.length) {
      const next = lines[++index] ?? "";
      if (!/^\s*(#|$)/.test(next)) text = `${text.replace(/\\\s*$/, "")} ${next}`;
    }
    const body: string[] = [];
    for (const [, , word] of text.matchAll(/(?<!<)<<-?(["']?)(\w+)\1/g)) {
      while (index + 1 < lines.length && lines[++index]?.trim() !== word)
        body.push(lines[index] ?? "");
    }
    if (name === "RUN" && body.length > 0)
      text = `${text.replace(/<<-?(["']?)\w+\1/g, "")}\n${body.join("\n")}`;
    instructions.push({ name, text, line });
  }
  return instructions;
}

/** The commands of an instruction in its shell form or its JSON form. */
function commandsIn(text: string): Command[] {
  const json = /^(?:--\S+\s+)*(\[[\s\S]*\])\s*$/.exec(text)?.[1];
  if (json === undefined) return commandsOf(text);
  try {
    return withNested(asStrings(JSON.parse(json)), json);
  } catch {
    return commandsOf(text);
  }
}

interface Stage {
  readonly name: string;
  readonly image: string;
  readonly line: number;
  readonly instructions: Instruction[];
}

function stagesOf(instructions: readonly Instruction[]): Stage[] {
  const defaults = new Map<string, string>();
  const stages: Stage[] = [];
  for (const instruction of instructions) {
    const argument = /^(\w+)=["']?([^"'\s]*)/.exec(instruction.text);
    if (instruction.name === "ARG" && stages.length === 0 && argument !== null)
      defaults.set(argument[1] ?? "", argument[2] ?? "");
    if (instruction.name === "FROM") {
      const [image = "", , name = ""] = instruction.text
        .replace(/^(--\S+\s+)+/, "")
        .replace(
          /\$(?:(\w+)|\{(\w+)(?::?-([^}]*))?\})/g,
          (whole, bare?: string, braced?: string, fallback?: string) =>
            defaults.get(bare ?? braced ?? "") ?? fallback ?? whole,
        )
        .trim()
        .split(/\s+/);
      stages.push({ name: name.toLowerCase(), image, line: instruction.line, instructions: [] });
    } else stages.at(-1)?.instructions.push(instruction);
  }
  return stages;
}

const IMAGE_FILE = /^(Dockerfile|Containerfile)|\.(Dockerfile|Containerfile)$/;
const BUN_IMAGE = /^(?:[\w.-]+(?::\d+)?\/)*oven\/bun(?![\w./-])/;

function checkDockerfile(
  audit: Audit,
  name: string,
  scripts: Scripts,
  frozen: boolean,
  isPnpm: boolean,
): void {
  const stages = stagesOf(instructionsOf(read(join(audit.root, name))));
  for (const { image, line, instructions } of stages) {
    if (BUN_IMAGE.test(image) && !image.includes("@sha256:")) {
      const tag = image.replace(BUN_IMAGE, "").replace(/^:/, "") || "latest";
      if (!/^\d+\.\d+\.\d+/.test(tag)) {
        audit.add(
          "BUN050",
          "warn",
          `${name}:${line}`,
          `oven/bun:${tag} is not a full version: pin it, for example oven/bun:1.5.0-slim`,
          "delivery.md",
        );
      }
    }
    for (const instruction of instructions) {
      if (instruction.name !== "RUN") continue;
      const installs = isPnpm
        ? commandsIn(instruction.text).flatMap(({ words }) => installByBun(words) || [])
        : [];
      for (const install of installs)
        addInstallByBun(audit, `${name}:${instruction.line}`, install);
      if (isPnpm || frozen) continue;
      if (!commandsIn(instruction.text).some(({ words }) => isUnfrozenInstall(words))) continue;
      audit.add(
        "BUN052",
        "error",
        `${name}:${instruction.line}`,
        "bun install without a frozen lockfile in the image; use bun ci",
        "delivery.md",
      );
    }
  }

  // What the image that starts has: its last stage, after the stages it is built from.
  const chain: Stage[] = [];
  let last = stages.length - 1;
  while (last >= 0) {
    const stage = stages[last];
    if (stage === undefined) break;
    chain.unshift(stage);
    last = stages.findLastIndex(
      (other, index) =>
        index < last && other.name !== "" && other.name === stage.image.toLowerCase(),
    );
  }
  const effective = chain.flatMap((stage) => stage.instructions);
  const lastOf = (kind: string): Instruction | undefined =>
    effective.findLast((instruction) => instruction.name === kind);
  const user = lastOf("USER")?.text.trim();
  if (
    BUN_IMAGE.test(chain[0]?.image ?? "") &&
    (user === undefined || /^["']?(root|0)["']?(:|$)/.test(user))
  ) {
    audit.add(
      "BUN051",
      "warn",
      name,
      `${user === undefined ? "no USER: the oven/bun images run" : `USER ${user}: the image runs`} as root; add USER bun`,
      "delivery.md",
    );
  }
  const command = lastOf("CMD");
  const entry = lastOf("ENTRYPOINT");
  const started = commandsIn(command?.text ?? "");
  const words = [...(commandsIn(entry?.text ?? "")[0]?.words ?? []), ...(started[0]?.words ?? [])];
  // The entry point of the oven/bun images passes a leading flag to Bun.
  const whole = words[0]?.startsWith("-") ? ["bun", ...words] : words;
  const forDevelopment = /(^|[.-])(dev|development|local)([.-]|$)/i.test(basename(name));
  if (
    !forDevelopment &&
    [whole, ...started.map((item) => item.words)].some((item) => startsInWatchMode(item, scripts))
  ) {
    audit.add(
      "BUN053",
      "error",
      `${name}:${(command ?? entry)?.line ?? 1}`,
      "the container starts Bun with --hot or --watch: development mode in production",
      "http-server.md",
    );
  }
}

function checkDockerfiles(
  audit: Audit,
  packages: readonly Package[],
  frozen: boolean,
  isPnpm: boolean,
): void {
  for (const name of findFiles(audit.root, "", IMAGE_FILE)) {
    if (name.endsWith(".dockerignore")) continue;
    const owner = packages.find((item) => item.folder !== "" && item.folder === dirname(name));
    checkDockerfile(audit, name, (owner ?? packages[0])?.scripts ?? {}, frozen, isPnpm);
  }
}

function checkEnvFiles(audit: Audit): void {
  if (!audit.exists(".env")) return;
  const ignore = audit.exists(".gitignore")
    ? read(join(audit.root, ".gitignore"))
        .split("\n")
        .map((line) => line.trim())
    : [];
  if (
    !ignore.some(
      (line) => line === ".env" || line === ".env*" || line === "*.env" || line === ".env.*",
    )
  ) {
    audit.add("BUN060", "warn", ".env", ".env is not listed in .gitignore", "runtime.md");
  }
}

function readBunfig(audit: Audit, file: string): Record<string, unknown> {
  if (!audit.exists(file)) return {};
  const config = parseWith(join(audit.root, file), (text) => Bun.TOML.parse(text));
  return isRecord(config) ? config : {};
}

/** Who installs a project, and its packages. */
function readProject(root: string) {
  if (!existsSync(join(root, "package.json"))) throw new InputError(`no package.json in ${root}`);
  const top = readPackage(root, "");
  const { manifest } = top;
  const manager = otherManager(root, manifest);
  const ofPnpm = manager === "pnpm" ? readPnpmSettings(root) : {};
  const settings = manager === "pnpm" ? { ...ofPnpm, workspaces: ofPnpm["packages"] } : manifest;
  return { manifest, manager, settings, packages: readPackages(root, top, settings) };
}

/**
 * The package manager that installs a project in which nothing uses Bun, "" for any other.
 * A package is judged with the workspace that lists it. builtin-scan.ts asks this too.
 */
export function managerWithoutBun(root: string): string {
  const home = workspaceAround(root)?.root ?? root;
  const { manager, packages } = readProject(home);
  return manager === "" || usesBun(new Audit(home), packages) ? "" : manager;
}

function auditProject(root: string): Audit {
  const { manifest, manager, settings, packages } = readProject(root);
  const run = new Audit(root);
  const isPnpm = manager === "pnpm";
  if (manager !== "" && !usesBun(run, packages))
    throw new InputError(`nothing in ${root} uses Bun; ${manager} installs it`);
  // A project may run on Bun and leave the install to the manager that it names.
  if (manager === "") checkLockfiles(run, manifest);
  else run.unread.push(`the lockfile (${manager} installs this project)`);
  checkTypesPackage(run, packages, settings);
  for (const item of packages) {
    checkForeignLockfiles(run, item.folder, manager);
    checkScripts(run, item);
    if (isPnpm) checkScriptsOfPnpm(run, item);
    checkBunfigKeys(run, join(item.folder, "bunfig.toml"));
  }
  checkVersionPin(run);
  checkTsconfig(run, manifest);
  checkRootBunfig(run, manager === "");
  const { install } = readBunfig(run, "bunfig.toml");
  const frozen = isRecord(install) && install.frozenLockfile === true;
  checkWorkflows(run, frozen, isPnpm);
  checkDockerfiles(run, packages, frozen, isPnpm);
  checkEnvFiles(run);
  return run;
}

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, audit-project.ts <dir>`);
  return resolve(folder);
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let json = false;
  const folders: string[] = [];
  let strict = false;
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === "--json") json = true;
      else if (argument === "--strict") strict = true;
      else if (argument === "--root") {
        const value = argv[++index];
        if (value === undefined || value.startsWith("--"))
          throw new InputError("--root needs a value");
        root = resolve(value);
      } else if (argument !== undefined && /^[^-]/.test(argument)) folders.push(argument);
      else throw new InputError(`unknown argument ${argument}`);
    }
    root = onlyFolder(argv, folders) ?? root;
    const { findings, unread } = auditProject(root);
    const errors = findings.filter((finding) => finding.severity === "error").length;
    if (json) {
      console.log(JSON.stringify({ findings, unread }, null, 2));
    } else if (findings.length === 0) {
      console.log("no finding");
    } else {
      for (const finding of findings) {
        console.log(
          `${finding.severity} ${finding.rule} ${finding.file}: ${finding.message} (${finding.reference})`,
        );
      }
      console.log(`\n${errors} errors, ${findings.length - errors} warnings.`);
    }
    if (!json) for (const name of unread) console.log(`not read: ${name}`);
    return (strict ? findings.length : errors) === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

if (import.meta.main) process.exit(main());
