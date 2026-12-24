#!/usr/bin/env bun
/**
 * Checks, or formats and fixes, only the files of the current change, so
 * that other work in progress in the same working tree is left alone.
 *
 *   bun format-changed.ts [--base <ref> | --staged] [--write] [--list] [--no-lint] [--root <dir>] [--json]
 *
 * The files of the change are, by default, the tracked files that differ
 * from HEAD (staged or not) plus the untracked files that Git does not
 * ignore. --base <ref> takes the files that differ from the merge base of
 * <ref> and HEAD instead (committed and uncommitted), plus untracked ones.
 * --staged takes only the staged files. Deleted files and symbolic links
 * are dropped. The tools read the working tree, so a check with --staged
 * refuses a staged file that also has unstaged changes.
 *
 * Without --write it only checks: `oxfmt --check` on every file of the
 * change (Oxfmt skips the kinds it does not format) and `oxlint
 * --deny-warnings` on the code files among them. With --write it runs
 * `oxlint --fix` (safe fixes only) on the code files, then `oxfmt` on all
 * of them, then reports what the linter still finds. The tools are the
 * project's own, from <root>/node_modules/.bin, with the project's own
 * configuration files.
 *
 * Exit codes:
 *   0  no file of the change has a format difference or a lint finding
 *   1  a format difference or a lint finding remains (the tool output says which)
 *   2  input error (not a Git repository, unknown ref, tools not installed,
 *      a tool that cannot read its configuration, a change with no file the
 *      tools handle or with ignored files only, a staged file with unstaged
 *      changes, bad argument)
 *
 * --list prints the files and runs no tool; an empty list is not an error,
 * because nothing was checked. --json prints the result as one
 * JSON object. Tool output goes to stdout, diagnostics of this script to
 * stderr. It writes files only with --write. Needs Bun and Git.
 * Reading: references/lint-format/discipline.md
 */

import { spawnSync } from "node:child_process";
import { existsSync, lstatSync } from "node:fs";
import { extname, join, resolve } from "node:path";

/** Extensions Oxlint lints. */
const LINT_EXTENSIONS = new Set([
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
]);

/** Keeps each tool call below the argument limit of the system. */
const CHUNK = 400;

const USAGE = `Usage: bun format-changed.ts [options]

Checks, or with --write formats and fixes, only the files of the current change.

  --base <ref>  files that differ from the merge base of <ref> and HEAD, plus untracked files
  --staged      only the staged files
  --write       run oxlint --fix and oxfmt on the files, then report what is left
  --list        print the files of the change and run no tool
  --no-lint     run only the formatter
  --root <dir>  the project folder with package.json and node_modules (default: current folder)
  --json        print the result as JSON
  --help        print this text

Exit codes: 0 clean, 1 a format difference or lint finding remains, 2 input error.`;

class InputError extends Error {}

interface Options {
  base: string | null;
  staged: boolean;
  write: boolean;
  list: boolean;
  lint: boolean;
  root: string;
  json: boolean;
}

interface ToolRun {
  readonly tool: string;
  readonly args: readonly string[];
  readonly code: number;
  readonly output: string;
  /** False when every file was ignored or of a kind the tool does not handle. */
  readonly checked: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = {
    base: null,
    staged: false,
    write: false,
    list: false,
    lint: true,
    root: process.cwd(),
    json: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const value = (): string => {
      const next = argv[++index];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--base") options.base = value();
    else if (arg === "--staged") options.staged = true;
    else if (arg === "--write") options.write = true;
    else if (arg === "--list") options.list = true;
    else if (arg === "--no-lint") options.lint = false;
    else if (arg === "--root") options.root = resolve(value());
    else if (arg === "--json") options.json = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  if (options.base !== null && options.staged)
    throw new InputError("--base and --staged exclude each other");
  if (options.write && options.list) throw new InputError("--write and --list exclude each other");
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

/**
 * The commit a ref names. Everything after this works with the hash: a ref that
 * starts with a hyphen would be an option of git, and `^main` or `a..b` is no commit.
 */
function commitOf(root: string, ref: string): string {
  const verify = ["rev-parse", "--verify", "--quiet", "--end-of-options", `${ref}^{commit}`];
  const hash = ref.startsWith("-") ? "" : (git(root, verify, true) ?? "").trim();
  if (!/^[0-9a-f]{40,64}$/.test(hash)) throw new InputError(`unknown ref: ${ref}`);
  return hash;
}

function nulList(text: string | null): string[] {
  return text === null ? [] : text.split("\0").filter((entry) => entry !== "");
}

/** Paths relative to the repository top level, converted to paths relative to the root. */
function changedFiles(options: Options): string[] {
  const root = options.root;
  if (git(root, ["rev-parse", "--is-inside-work-tree"], true)?.trim() !== "true") {
    throw new InputError(`not inside a Git working tree: ${root}`);
  }
  const top = (git(root, ["rev-parse", "--show-toplevel"]) ?? "").trim();
  const hasHead = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], true) !== null;
  const names = new Set<string>();
  const add = (list: readonly string[]): void => {
    for (const name of list) names.add(name);
  };
  if (options.staged) {
    add(nulList(git(root, ["diff", "--cached", "--name-only", "-z", "--diff-filter=d"])));
  } else {
    if (options.base !== null) {
      const base = commitOf(root, options.base);
      const mergeBase = (git(root, ["merge-base", base, "HEAD"]) ?? "").trim();
      add(nulList(git(root, ["diff", "--name-only", "-z", "--diff-filter=d", mergeBase, "--"])));
    } else if (hasHead) {
      add(nulList(git(root, ["diff", "--name-only", "-z", "--diff-filter=d", "HEAD", "--"])));
    } else {
      add(nulList(git(root, ["ls-files", "-z", "--full-name", "--cached"])));
    }
    add(nulList(git(root, ["ls-files", "-z", "--full-name", "--others", "--exclude-standard"])));
  }
  const files: string[] = [];
  for (const name of [...names].toSorted()) {
    const absolute = join(top, name);
    if (!absolute.startsWith(`${root}/`) && absolute !== root) continue;
    // A link is dropped: the tools would follow it to a file outside the change.
    if (lstatSync(absolute, { throwIfNoEntry: false })?.isFile() !== true) continue;
    files.push(absolute.slice(root.length + 1));
  }
  return files;
}

/** The files whose content in the working tree differs from the index. */
function unstaged(root: string, files: readonly string[]): string[] {
  const names = new Set(nulList(git(root, ["diff", "--name-only", "--relative", "-z"])));
  return files.filter((file) => names.has(file));
}

function tool(root: string, name: string): string {
  const path = join(root, "node_modules", ".bin", name);
  if (!existsSync(path))
    throw new InputError(
      `${name} is not installed in ${root}/node_modules; install the dependencies first`,
    );
  return path;
}

function runTool(
  root: string,
  name: string,
  args: readonly string[],
  files: readonly string[],
): ToolRun {
  let code = 0;
  let output = "";
  let checked = false;
  // A name may look like an option (`--write`) or, to Oxfmt also behind `--`, like a pattern
  // that leaves files out (`!a.ts`). With `./` in front it is a path to both tools.
  const paths = files.map((file) => `./${file}`);
  for (let start = 0; start < paths.length; start += CHUNK) {
    const run = spawnSync(tool(root, name), [...args, ...paths.slice(start, start + CHUNK)], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 256 * 1024 * 1024,
    });
    if (run.error !== undefined)
      throw new InputError(`${name} could not be started: ${run.error.message}`);
    const printed = `${run.stdout}${run.stderr}`;
    if (/^Failed to (?:load|parse) .*configuration/m.test(printed))
      throw new InputError(`${name} cannot read its configuration:\n${printed.trim()}`);
    output += printed;
    if (/^(?:Expected at least one target file|No files found to lint)/m.test(printed)) continue;
    checked = true;
    code = Math.max(code, run.status ?? 2);
  }
  return { tool: name, args, code, output, checked };
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseArgs(argv);
  if (!existsSync(join(options.root, "package.json"))) {
    throw new InputError(`no package.json in ${options.root}`);
  }
  const files = changedFiles(options);
  const lintFiles = options.lint
    ? files.filter((file) => LINT_EXTENSIONS.has(extname(file).toLowerCase()))
    : [];

  if (options.list) {
    if (options.json) console.log(JSON.stringify({ files, lint: lintFiles }, null, 2));
    else for (const file of files) console.log(file);
    return 0;
  }
  if (options.staged && !options.write) {
    const partly = unstaged(options.root, files);
    if (partly.length > 0)
      throw new InputError(
        `staged and changed again, so the staged content cannot be checked: ${partly.join(", ")}`,
      );
  }

  const lint = (...args: string[]): ToolRun[] =>
    lintFiles.length > 0
      ? [runTool(options.root, "oxlint", ["--deny-warnings", ...args], lintFiles)]
      : [];
  const runs = options.write
    ? [...lint("--fix"), runTool(options.root, "oxfmt", [], files)]
    : [runTool(options.root, "oxfmt", ["--check"], files), ...lint()];
  if (!runs.some((run) => run.checked))
    throw new InputError("no file of the change is one the tools handle and do not ignore");
  if (options.staged && options.write) {
    const rewritten = unstaged(options.root, files);
    if (rewritten.length > 0)
      console.error(`format-changed: not staged yet: ${rewritten.join(", ")}`);
  }
  const failed = runs.some((run) => run.code !== 0);

  if (options.json) {
    console.log(
      JSON.stringify(
        {
          mode: options.write ? "write" : "check",
          files,
          lint: lintFiles,
          runs,
          failed,
        },
        null,
        2,
      ),
    );
  } else {
    for (const run of runs) {
      console.log(
        `== ${[run.tool, ...run.args].join(" ")} (${run.tool === "oxlint" ? lintFiles.length : files.length} files): exit ${run.code}`,
      );
      if (run.output.trim() !== "") console.log(run.output.trimEnd());
    }
  }
  return failed ? 1 : 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (error instanceof InputError) {
    console.error(`format-changed: ${error.message}`);
    process.exitCode = 2;
  } else {
    throw error;
  }
}
