#!/usr/bin/env bun
/**
 * Lists inline lint and format directives: comments that turn a rule off
 * or keep a formatter away from a place in the code. The rules of this
 * skill allow none of them; every exception lives in the configuration
 * with its reason.
 *
 *   bun suppression-scan.ts [paths...] [--base <ref>] [--root <dir>] [--json]
 *
 * Without --base it scans the files (default: every file Git tracks or
 * would track under the root, or every file under the given paths) and
 * lists every directive. With --base <ref> it lists only the directives on
 * lines that the change adds against the merge base of <ref> and HEAD,
 * committed or not, untracked files included.
 *
 * Directives found (in any comment form: //, slash-star, <!--, #, {slash-star):
 *   oxlint-disable, oxlint-disable-line, oxlint-disable-next-line, oxlint-enable
 *   eslint-disable, eslint-disable-line, eslint-disable-next-line, eslint-enable
 *   oxfmt-ignore, oxfmt-ignore-start, oxfmt-ignore-end, oxfmt-ignore-attribute
 *   prettier-ignore, prettier-ignore-start, prettier-ignore-end, prettier-ignore-attribute
 *   biome-ignore, biome-ignore-all, biome-ignore-start, biome-ignore-end
 *
 * TypeScript suppressions (@ts-ignore, @ts-expect-error) are not listed:
 * the TypeScript topic of this skill has its own scan for them.
 *
 * Generated files (*.gen.ts, *.gen.tsx) are not scanned: the generator of
 * TanStack Router writes a directive into the first line of its route tree
 * and writes it again after every edit. Nothing disappears silently: the
 * number of skipped files is printed to stderr, and is `generatedSkipped` in
 * the JSON output. A generated file never counts as a file that was read, so
 * a run that finds only generated files is an input error.
 *
 * The scan reads text, it does not parse. A comment marker must stand at
 * the start of a line or after a space, so a directive written inside a
 * string literal ("// oxlint-disable") is not listed. A directive in an
 * unusual position can be missed; read the diff as well.
 *
 * Exit codes:
 *   0  no directive found
 *   1  directives found (each is listed as file:line: directive: text)
 *   2  input error (missing path, no file it reads under the paths or the
 *      root, a change that touches no such file with --base, not a Git
 *      repository with --base, unknown ref, bad argument)
 *
 * Results go to stdout, diagnostics to stderr. It changes nothing.
 * Needs Bun, and Git for --base and for the default file list.
 * Reading: references/lint-format/discipline.md
 */

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const DIRECTIVE =
  /(?:^|\s)(?:\/\/|\/\*|<!--|#|\{\/\*)\s*((?:oxlint|eslint)-(?:disable-next-line|disable-line|disable|enable)|(?:oxfmt|prettier)-ignore(?:-start|-end|-attribute)?|biome-ignore(?:-all|-start|-end)?)\b/;

/** Text files where a directive can appear. */
const SCANNED_EXTENSIONS = new Set([
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".vue",
  ".svelte",
  ".astro",
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".less",
  ".pcss",
  ".postcss",
  ".json",
  ".jsonc",
  ".json5",
  ".yml",
  ".yaml",
  ".toml",
  ".md",
  ".markdown",
  ".mdx",
  ".graphql",
  ".gql",
]);

/** Written by a program, which writes its own directives into them. */
const GENERATED_FILE = /\.gen\.tsx?$/;

/** Folders never scanned when walking without Git. */
const SKIPPED_FOLDERS = new Set(["node_modules", ".git", "dist", "build", "coverage", "out"]);

const USAGE = `Usage: bun suppression-scan.ts [paths...] [options]

Lists inline lint and format directives (oxlint-disable, eslint-disable,
oxfmt-ignore, prettier-ignore, biome-ignore and their forms).

  paths         files or folders to scan (default: the files Git knows under the root)
  --base <ref>  list only directives on lines the change adds against the merge base of <ref>
  --root <dir>  the folder to work in (default: the current folder)
  --json        print the findings as JSON
  --help        print this text

Generated files (*.gen.ts, *.gen.tsx) are skipped and counted on stderr.

Exit codes: 0 none found, 1 directives found, 2 input error.`;

class InputError extends Error {}

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly directive: string;
  readonly text: string;
}

interface Result {
  readonly findings: readonly Finding[];
  readonly generatedSkipped: number;
}

interface Options {
  paths: string[];
  base: string | null;
  root: string;
  json: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = { paths: [], base: null, root: process.cwd(), json: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? "";
    if (arg === "--base" || arg === "--root") {
      const next = argv[++index];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      if (arg === "--base") options.base = next;
      else options.root = resolve(next);
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg.startsWith("--")) {
      throw new InputError(`unknown argument: ${arg}`);
    } else {
      options.paths.push(arg);
    }
  }
  if (!existsSync(options.root)) throw new InputError(`root does not exist: ${options.root}`);
  return options;
}

function git(root: string, args: readonly string[], allowFailure = false): string | null {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
  if (run.error !== undefined)
    throw new InputError(`git could not be started: ${run.error.message}`);
  if (run.status !== 0) {
    if (allowFailure) return null;
    throw new InputError(`git ${args.join(" ")} failed: ${run.stderr.trim()}`);
  }
  return run.stdout;
}

function isScanned(path: string): boolean {
  return SCANNED_EXTENSIONS.has(extname(path).toLowerCase());
}

function walk(path: string, out: string[]): void {
  const stat = statSync(path);
  if (stat.isFile()) {
    if (isScanned(path)) out.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (SKIPPED_FOLDERS.has(name)) continue;
    walk(join(path, name), out);
  }
}

/** Every file to scan, as absolute paths. */
function filesToScan(options: Options): string[] {
  if (options.paths.length > 0) {
    const out: string[] = [];
    for (const path of options.paths) {
      const absolute = resolve(options.root, path);
      if (!existsSync(absolute)) throw new InputError(`path does not exist: ${path}`);
      walk(absolute, out);
    }
    return out;
  }
  const listed = git(
    options.root,
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    true,
  );
  if (listed === null) {
    const out: string[] = [];
    walk(options.root, out);
    return out;
  }
  return listed
    .split("\0")
    .filter((name) => name !== "")
    .map((name) => join(options.root, name))
    .filter((path) => isScanned(path) && existsSync(path) && statSync(path).isFile());
}

function scanLine(file: string, line: number, text: string, out: Finding[]): void {
  const match = DIRECTIVE.exec(text);
  if (match?.[1] !== undefined) out.push({ file, line, directive: match[1], text: text.trim() });
}

const isGenerated = (path: string): boolean => GENERATED_FILE.test(path);

function scanFiles(root: string, files: readonly string[]): Finding[] {
  const findings: Finding[] = [];
  for (const path of files) {
    const lines = readFileSync(path, "utf8").split("\n");
    lines.forEach((text, index) => scanLine(relative(root, path), index + 1, text, findings));
  }
  return findings;
}

/** Directives on added lines between the merge base of <base> and the working tree. */
function scanChange(options: Options): Result {
  const root = options.root;
  if (git(root, ["rev-parse", "--is-inside-work-tree"], true)?.trim() !== "true") {
    throw new InputError(`--base needs a Git working tree: ${root}`);
  }
  const base = options.base ?? "";
  if (git(root, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], true) === null) {
    throw new InputError(`unknown ref: ${base}`);
  }
  const mergeBase = (git(root, ["merge-base", base, "HEAD"]) ?? "").trim();
  const pathArgs = options.paths.length > 0 ? ["--", ...options.paths] : ["--", "."];
  const diff =
    git(root, [
      "diff",
      "--relative",
      "--unified=0",
      "--no-color",
      "--no-ext-diff",
      mergeBase,
      ...pathArgs,
    ]) ?? "";
  const findings: Finding[] = [];
  const touched = new Set<string>();
  const generated = new Set<string>();
  let file = "";
  let line = 0;
  for (const text of diff.split("\n")) {
    if (text.startsWith("+++ ")) {
      file = text.slice(4).replace(/^b\//, "");
      if (isGenerated(file)) generated.add(file);
      else if (file !== "/dev/null" && isScanned(file)) touched.add(file);
    } else if (text.startsWith("@@")) {
      const match = /^@@ -[0-9]+(?:,[0-9]+)? \+([0-9]+)/.exec(text);
      line = match?.[1] === undefined ? 0 : Number(match[1]);
    } else if (text.startsWith("+") && touched.has(file)) {
      scanLine(file, line, text.slice(1), findings);
      line++;
    }
  }
  const newFiles = (
    git(root, ["ls-files", "-z", "--others", "--exclude-standard", ...pathArgs]) ?? ""
  )
    .split("\0")
    .filter((name) => name !== "")
    .map((name) => join(root, name))
    .filter((path) => isScanned(path) && statSync(path).isFile());
  const untracked = newFiles.filter((path) => !isGenerated(path));
  if (touched.size === 0 && untracked.length === 0) {
    throw new InputError(`the change against ${base} touches no file this scan reads`);
  }
  findings.push(...scanFiles(root, untracked));
  return {
    findings,
    generatedSkipped: generated.size + newFiles.length - untracked.length,
  };
}

/** Every directive in the files under the paths, or in the files Git knows. */
function scanTree(options: Options): Result {
  const listed = filesToScan(options);
  const files = listed.filter((path) => !isGenerated(path));
  if (files.length === 0) {
    throw new InputError(
      `no file this scan reads under ${options.paths.length > 0 ? options.paths.join(", ") : options.root}`,
    );
  }
  return {
    findings: scanFiles(options.root, files),
    generatedSkipped: listed.length - files.length,
  };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(argv);
  const { findings, generatedSkipped } =
    options.base === null ? scanTree(options) : scanChange(options);
  if (generatedSkipped > 0)
    console.error(
      `suppression-scan: ${generatedSkipped} generated file(s) skipped (*.gen.ts, *.gen.tsx)`,
    );
  if (options.json) {
    console.log(JSON.stringify({ base: options.base, generatedSkipped, findings }, null, 2));
  } else {
    for (const finding of findings) {
      console.log(`${finding.file}:${finding.line}: ${finding.directive}: ${finding.text}`);
    }
    if (findings.length > 0) {
      console.error(
        `suppression-scan: ${findings.length} directive(s). Fix the code, or move the exception into the configuration with its reason.`,
      );
    }
  }
  return findings.length > 0 ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`suppression-scan: ${error.message}`);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
