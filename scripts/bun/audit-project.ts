#!/usr/bin/env bun
/**
 * Checks a Bun project against the rules of references/bun/ and lists every
 * place that breaks one: lockfiles, package.json scripts, the Bun types in
 * tsconfig.json, bunfig.toml, CI workflows, Dockerfiles and the pinned Bun
 * version. The compiler options themselves are checked by the tsconfig
 * audit of the topic typescript.
 *
 *   bun audit-project.ts [--root <dir>] [--json] [--strict]
 *
 * Each finding names a rule, its severity (error or warn), the file, what is
 * wrong and the reference that explains it. Errors break a rule in a way
 * that causes a known failure (a CI install that rewrites the lockfile, a
 * config key Bun ignores, a server started in development mode). Warnings
 * are defaults this topic recommends.
 *
 * The Bun types (BUN022) are judged over the configurations the type check
 * reads: the root tsconfig.json and, when it has `references`, every
 * configuration they name, followed further down, each with its relative
 * `extends` chain. A reference may name a folder (its tsconfig.json) or a
 * file. One configuration of that set with "bun" in `types` is enough. A
 * reference that names no file is a finding (BUN023, error): `bun check`
 * and `tsc -b` fail on it with TS6053. A referenced file that cannot be
 * parsed is an input error.
 *
 * A script named check, lint or fmt (BUN014) is an error when another
 * script, or a workflow, calls the built-in of that name (`bun check` and
 * so on, without --no-script), because Bun 1.5 then runs the script in its
 * place; otherwise it is a warning.
 *
 * Exit codes:
 *   0  no error (warnings may be printed); with --strict, no finding at all
 *   1  at least one error; with --strict, at least one finding
 *   2  input error (no package.json, a config file that cannot be parsed, bad argument)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun audit-project.ts [options]

Checks a Bun project against the rules of references/bun/.

  --root <dir>  the project folder (default: the current directory)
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

class InputError extends Error {}

const REF = "references/bun/";
const OTHER_LOCKFILES = ["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml"];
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
  "update",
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
/** [test] keys that Bun 1.5 ignores without a warning. */
const IGNORED_TEST_KEYS = ["timeout", "isolate"];

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function read(path: string): string {
  try {
    return readFileSync(path, "utf8");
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

class Audit {
  readonly findings: Finding[] = [];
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
  for (const name of OTHER_LOCKFILES) {
    if (audit.exists(name)) {
      audit.add(
        "BUN003",
        "error",
        name,
        "a second lockfile drifts from bun.lock; delete it after the migration",
        "node-compat.md",
      );
    }
  }
}

function checkManifest(audit: Audit, manifest: Record<string, unknown>): void {
  const dev = isRecord(manifest.devDependencies) ? manifest.devDependencies : {};
  const typesVersion = dev["@types/bun"];
  if (
    typesVersion === undefined &&
    dev["bun-types"] === undefined &&
    audit.exists("tsconfig.json")
  ) {
    audit.add(
      "BUN010",
      "warn",
      "package.json",
      "no @types/bun: add it with bun add -d @types/bun",
      "types-and-modules.md",
    );
  }
  if (typesVersion === "latest" || typesVersion === "*") {
    audit.add(
      "BUN011",
      "warn",
      "package.json",
      `@types/bun is "${typesVersion}": pin it to the Bun version`,
      "types-and-modules.md",
    );
  }

  const scripts = isRecord(manifest.scripts) ? manifest.scripts : {};
  for (const [name, value] of Object.entries(scripts)) {
    if (typeof value !== "string") continue;
    if (
      /^(start|serve|prod|production)(:|$)/.test(name) &&
      /\bbun\b[^&|;]*\s--(hot|watch)\b/.test(value)
    ) {
      audit.add(
        "BUN012",
        "error",
        "package.json",
        `script "${name}" starts with --hot or --watch: development mode serves source code in error pages`,
        "http-server.md",
      );
    }
    for (const command of value.split(/&&|\|\||;|\|/)) {
      const words = command.trim().split(/\s+/);
      const bunAt = words.findIndex((word) => word === "bun" || word.endsWith("/bun"));
      if (bunAt === -1) continue;
      let index = bunAt + 1;
      while (words[index]?.startsWith("-")) index++;
      if (words[index] === "run") {
        index++;
        while (words[index]?.startsWith("-")) index++;
      } else if (BUN_SUBCOMMANDS.has(words[index] ?? "")) {
        continue;
      }
      const target = words[index];
      if (target === undefined) continue;
      const late = words
        .slice(index + 1)
        .find((word) => LEADING_FLAGS.includes(word.split("=")[0] ?? ""));
      if (late !== undefined) {
        audit.add(
          "BUN013",
          "error",
          "package.json",
          `script "${name}": ${late} after "${target}" goes to the program, not to Bun; put it right after bun`,
          "runtime.md",
        );
      }
    }
  }
  const renamed: Readonly<Record<string, string>> = {
    check: '"verify" for the gate, "typecheck" for a type check',
    lint: '"lint:check"',
    fmt: '"format"',
  };
  for (const [name, replacement] of Object.entries(renamed)) {
    if (typeof scripts[name] !== "string") continue;
    const builtin = new RegExp(`\\bbun\\s+${name}\\b(?![:\\w.-])(?![^&|;]*--no-script)`);
    const callers = Object.entries(scripts)
      .filter(([other, body]) => other !== name && typeof body === "string" && builtin.test(body))
      .map(([other]) => `"${other}"`);
    for (const path of workflowFiles(audit.root)) {
      if (
        read(path)
          .split("\n")
          .some((line) => !/^\s*#/.test(line) && builtin.test(line))
      )
        callers.push(relative(audit.root, path));
    }
    if (callers.length > 0) {
      audit.add(
        "BUN014",
        "error",
        "package.json",
        `script "${name}" is run in place of the built-in bun ${name}, which ${callers.join(", ")} calls; rename it: ${replacement}`,
        "runtime.md",
      );
    } else {
      audit.add(
        "BUN014",
        "warn",
        "package.json",
        `script "${name}" replaces the built-in bun ${name}; rename it: ${replacement}`,
        "runtime.md",
      );
    }
  }

  const pinned =
    audit.exists(".bun-version") ||
    (typeof manifest.packageManager === "string" && manifest.packageManager.startsWith("bun@")) ||
    (isRecord(manifest.engines) && typeof manifest.engines.bun === "string");
  if (!pinned) {
    audit.add(
      "BUN070",
      "warn",
      "package.json",
      "Bun version not pinned for CI: add .bun-version and read it in the setup action",
      "delivery.md",
    );
  }
}

interface TsconfigNode {
  /** Path relative to the project root. */
  readonly file: string;
  /** compilerOptions.types after the relative extends chain, or undefined when no file of the chain sets it. */
  readonly types: readonly string[] | undefined;
  /** An extends target that could not be found, if any. */
  readonly unresolved: string | undefined;
  readonly references: readonly string[];
}

/** The path a `references` entry or an `extends` value names: a folder means its tsconfig.json. */
function configPath(from: string, target: string): string {
  const path = resolve(dirname(from), target);
  return existsSync(path) && statSync(path).isDirectory() ? join(path, "tsconfig.json") : path;
}

function readTsconfig(audit: Audit, path: string): TsconfigNode {
  let types: readonly string[] | undefined;
  let unresolved: string | undefined;
  let references: string[] = [];
  const seen = new Set<string>();
  let current: string | undefined = path;
  let first = true;
  while (current !== undefined && !seen.has(current)) {
    seen.add(current);
    const config = parseWith(current, (text) => Bun.JSONC.parse(text));
    const record = isRecord(config) ? config : {};
    const options = isRecord(record.compilerOptions) ? record.compilerOptions : {};
    if (types === undefined && "types" in options) types = asStrings(options.types);
    if (first) {
      references = (Array.isArray(record.references) ? record.references : [])
        .map((entry) =>
          isRecord(entry) && typeof entry.path === "string"
            ? configPath(current ?? path, entry.path)
            : null,
        )
        .filter((entry): entry is string => entry !== null);
      first = false;
    }
    const parent = typeof record.extends === "string" ? record.extends : undefined;
    if (parent === undefined) break;
    if (!parent.startsWith(".") && !parent.startsWith("/")) {
      if (types === undefined) unresolved = parent;
      break;
    }
    const named = configPath(current, parent);
    const next = existsSync(named) ? named : `${named}.json`;
    if (!existsSync(next)) {
      if (types === undefined) unresolved = parent;
      break;
    }
    current = next;
  }
  return { file: relative(audit.root, path), types, unresolved, references };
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
  const dev = isRecord(manifest.devDependencies) ? manifest.devDependencies : {};
  if (dev["@types/bun"] === undefined && dev["bun-types"] === undefined) return;
  const hasBun = nodes.some((node) =>
    (node.types ?? []).some((name) => name === "bun" || name === "bun-types"),
  );
  if (!hasBun) {
    const names = nodes.map((node) => node.file).join(", ");
    const unresolved = nodes
      .filter((node) => node.unresolved !== undefined)
      .map((node) => `${node.file} extends ${node.unresolved}, which was not read`);
    const where =
      nodes.length > 1
        ? `no configuration the type check reads (${names}) lists "bun" in compilerOptions.types`
        : 'compilerOptions.types lacks "bun"';
    audit.add(
      "BUN022",
      "error",
      "tsconfig.json",
      `${where}: TypeScript 6 and later include no @types package by default${unresolved.length > 0 ? `; ${unresolved.join("; ")}` : ""}`,
      "types-and-modules.md",
    );
  }
}

function checkBunfig(audit: Audit): void {
  const file = "bunfig.toml";
  if (!audit.exists(file)) {
    audit.add(
      "BUN030",
      "warn",
      file,
      "no bunfig.toml: auto-install and the release-age gate keep their defaults; start from templates/bun/bunfig.toml",
      "runtime.md",
    );
    return;
  }
  const parsed = parseWith(join(audit.root, file), (text) => Bun.TOML.parse(text));
  const config = isRecord(parsed) ? parsed : {};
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
  if (install.minimumReleaseAge === undefined) {
    audit.add(
      "BUN031",
      "warn",
      file,
      "[install] minimumReleaseAge not set: brand-new versions install at once",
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
  const ignored = [
    ...asStrings(test.pathIgnorePatterns),
    typeof test.root === "string" ? `root:${test.root}` : "",
  ];
  for (const folder of ["dist", "build"]) {
    if (!audit.exists(folder) || !statSync(join(audit.root, folder)).isDirectory()) continue;
    const covered = ignored.some(
      (pattern) =>
        pattern.startsWith(`${folder}/`) || pattern === folder || pattern.startsWith("root:"),
    );
    if (!covered) {
      audit.add(
        "BUN035",
        "warn",
        file,
        `${folder}/ exists and is not in [test] pathIgnorePatterns: built test files run a second time`,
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

function workflowFiles(root: string): string[] {
  const folder = join(root, ".github", "workflows");
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => join(folder, name));
}

function checkWorkflows(audit: Audit): void {
  for (const path of workflowFiles(audit.root)) {
    const file = relative(audit.root, path);
    const lines = read(path).split("\n");
    let usesSetupBun = false;
    let pinsVersion = false;
    lines.forEach((line, index) => {
      if (/^\s*#/.test(line)) return;
      if (/oven-sh\/setup-bun@/.test(line)) usesSetupBun = true;
      if (/bun-version(-file)?\s*:/.test(line)) {
        pinsVersion = true;
        if (/bun-version\s*:\s*["']?(latest|canary)\b/.test(line)) {
          audit.add(
            "BUN042",
            "warn",
            `${file}:${index + 1}`,
            "bun-version is not a fixed version",
            "delivery.md",
          );
        }
      }
      if (
        /\bbun\s+(install|i)\b/.test(line) &&
        !/--frozen-lockfile|\s-g\b|--global|--production/.test(line)
      ) {
        audit.add(
          "BUN040",
          "error",
          `${file}:${index + 1}`,
          "bun install in CI rewrites bun.lock instead of failing; use bun ci",
          "packages.md",
        );
      }
    });
    if (usesSetupBun && !pinsVersion) {
      audit.add(
        "BUN041",
        "warn",
        file,
        "setup-bun without bun-version or bun-version-file installs whatever packageManager or latest says",
        "delivery.md",
      );
    }
  }
}

function checkDockerfiles(audit: Audit): void {
  const names = readdirSync(audit.root).filter(
    (name) => name.startsWith("Dockerfile") || name.endsWith(".Dockerfile"),
  );
  for (const name of names) {
    const lines = read(join(audit.root, name)).split("\n");
    let hasUser = false;
    lines.forEach((line, index) => {
      const where = `${name}:${index + 1}`;
      const from = /^\s*FROM\s+oven\/bun(?::(\S+))?/i.exec(line);
      if (from !== null) {
        const tag = from[1] ?? "latest";
        if (!/^\d+\.\d+\.\d+/.test(tag)) {
          audit.add(
            "BUN050",
            "warn",
            where,
            `oven/bun:${tag} is not a full version: pin it, for example oven/bun:1.5.0-slim`,
            "delivery.md",
          );
        }
      }
      if (/^\s*USER\s+/i.test(line)) hasUser = true;
      if (/^\s*RUN\b.*\bbun\s+(install|i)\b/i.test(line) && !/--frozen-lockfile/.test(line)) {
        audit.add(
          "BUN052",
          "error",
          where,
          "bun install without a frozen lockfile in the image; use bun ci",
          "delivery.md",
        );
      }
      if (/^\s*(CMD|ENTRYPOINT)\b.*--(hot|watch)\b/i.test(line)) {
        audit.add(
          "BUN053",
          "error",
          where,
          "the container starts Bun with --hot or --watch: development mode in production",
          "http-server.md",
        );
      }
    });
    if (!hasUser && lines.some((line) => /^\s*FROM\s+oven\/bun/i.test(line))) {
      audit.add(
        "BUN051",
        "warn",
        name,
        "no USER: the oven/bun images run as root; add USER bun",
        "delivery.md",
      );
    }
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

function auditProject(root: string): Finding[] {
  const manifestPath = join(root, "package.json");
  if (!existsSync(manifestPath)) throw new InputError(`no package.json in ${root}`);
  const manifest = parseWith(manifestPath, (text) => JSON.parse(text));
  if (!isRecord(manifest)) throw new InputError(`cannot parse ${manifestPath}: not a JSON object`);
  const run = new Audit(root);
  checkLockfiles(run, manifest);
  checkManifest(run, manifest);
  checkTsconfig(run, manifest);
  checkBunfig(run);
  checkWorkflows(run);
  checkDockerfiles(run);
  checkEnvFiles(run);
  return run.findings;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let json = false;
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
      } else throw new InputError(`unknown argument ${argument}`);
    }
    const findings = auditProject(root);
    const errors = findings.filter((finding) => finding.severity === "error").length;
    if (json) {
      console.log(JSON.stringify({ findings }, null, 2));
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
    return (strict ? findings.length : errors) === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

process.exit(main());
