#!/usr/bin/env bun
/**
 * Lists the components and hooks the React Compiler left unoptimized, with
 * the reason it gave, by running the project's own compiler over its files.
 *
 *   bun compiler-report.ts [--root <project>] [--json] [--all] [<file or folder>...]
 *
 * Without paths it reads `src/` under the root. Test files (`*.test.*`,
 * `*.spec.*`) and `node_modules` are skipped.
 *
 * Why: with `panicThreshold: "none"` (the default) the compiler skips a
 * function that breaks a Rule of React and the build stays green. The
 * skipped function runs unmemoized and nothing says so. This report makes
 * the skips visible: fix the code, never add memoization around it.
 *
 * It needs the project's installed `babel-plugin-react-compiler` and
 * `@babel/core` (both come with the Vite setup of the topic). It installs
 * nothing and writes nothing. The compiler options are its defaults; a
 * project that passes options to the compiler may see other results.
 *
 * Output: one line per skipped function (`file:line name: reason`), or with
 * `--all` also the compiled ones. `--json` prints
 * `{ compiled, skipped: [{ file, line, name, kind, category, reason }] }`.
 *
 * Exit codes:
 *   0  every component and hook was compiled
 *   1  at least one was skipped (each is listed)
 *   2  input error (bad argument, compiler or Babel not installed, no files)
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

interface Finding {
  readonly file: string;
  readonly line: number;
  readonly name: string;
  readonly kind: string;
  readonly category: string;
  readonly reason: string;
}

interface Compiled {
  readonly file: string;
  readonly line: number;
  readonly name: string;
}

const USAGE = `Usage: bun compiler-report.ts [--root <project>] [--json] [--all] [<file or folder>...]

Runs the project's React Compiler over its source files and lists every
component or hook it skipped, with the reason.

  --root <dir>  project folder with node_modules (default: current folder)
  --json        print JSON instead of lines
  --all         also list the functions that were compiled
  --help        print this text

Exit codes: 0 nothing skipped, 1 something skipped, 2 input error.`;

function fail(message: string): never {
  console.error(`compiler-report: ${message}`);
  process.exit(2);
}

interface Babel {
  transformAsync: (code: string, options: Record<string, unknown>) => Promise<unknown>;
}

/** The compiler calls only transformAsync of @babel/core. */
function hasTransform(value: unknown): value is Babel {
  return (
    typeof value === "object" &&
    value !== null &&
    "transformAsync" in value &&
    typeof value.transformAsync === "function"
  );
}

function parseArgs(argv: readonly string[]) {
  let root = process.cwd();
  let json = false;
  let all = false;
  const paths: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--json") json = true;
    else if (arg === "--all") all = true;
    else if (arg === "--root") {
      const value = argv[index + 1];
      if (value === undefined) fail("--root needs a folder");
      root = resolve(value);
      index += 1;
    } else if (arg.startsWith("-")) fail(`unknown option ${arg}`);
    else paths.push(arg);
  }
  return { root, json, all, paths };
}

const SOURCE = /\.(tsx|ts|jsx|js)$/;
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.d\.ts$/;

function collect(path: string, out: string[]): void {
  if (!existsSync(path)) fail(`no such file or folder: ${path}`);
  if (statSync(path).isDirectory()) {
    for (const name of readdirSync(path).toSorted()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      collect(join(path, name), out);
    }
  } else if (SOURCE.test(path) && !SKIP_FILE.test(path)) {
    out.push(path);
  }
}

function resolveFrom(name: string, ...bases: string[]): string | undefined {
  for (const base of bases) {
    try {
      return Bun.resolveSync(name, base);
    } catch {
      // try the next base
    }
  }
  return undefined;
}

/** The compiler names compiled functions but not skipped ones; read the name from the source line. */
function nameAt(lines: readonly string[], line: number, column: number): string {
  const text = (lines[line - 1] ?? "").slice(column);
  const match =
    /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(text) ??
    /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(text) ??
    /([A-Za-z_$][\w$]*)\s*[:=]/.exec(lines[line - 1] ?? "");
  return match?.[1] ?? "(anonymous)";
}

interface LoggerEvent {
  readonly kind: string;
  readonly fnName?: string | null;
  readonly fnLoc?: { readonly start?: { readonly line: number; readonly column: number } } | null;
  readonly detail?: {
    readonly options?: { readonly reason?: string; readonly category?: string };
    readonly reason?: string;
    readonly category?: string;
  };
  readonly reason?: string;
  readonly data?: string;
}

const { root, json, all, paths } = parseArgs(process.argv.slice(2));
if (!existsSync(join(root, "package.json"))) fail(`no package.json in ${root}`);

const pluginPath = resolveFrom("babel-plugin-react-compiler", root);
if (pluginPath === undefined) fail(`babel-plugin-react-compiler is not installed in ${root}`);
const babelPath = resolveFrom("@babel/core", root, dirname(pluginPath));
if (babelPath === undefined) fail(`@babel/core is not installed in ${root}`);
const babel: unknown = await import(babelPath);
if (!hasTransform(babel)) fail(`@babel/core in ${root} has no transformAsync`);

const files: string[] = [];
for (const path of paths.length > 0 ? paths : [join(root, "src")])
  collect(resolve(root, path), files);
if (files.length === 0) fail("no source files found");

const skipped: Finding[] = [];
const compiled: Compiled[] = [];

for (const file of files) {
  const code = await Bun.file(file).text();
  const lines = code.split("\n");
  const shown = relative(root, file);
  const seen = new Set<string>();
  const events: LoggerEvent[] = [];
  const parserPlugins = file.endsWith(".ts") ? ["typescript"] : ["typescript", "jsx"];
  try {
    await babel.transformAsync(code, {
      filename: file,
      babelrc: false,
      configFile: false,
      sourceType: "module",
      parserOpts: { plugins: parserPlugins },
      plugins: [
        [
          pluginPath,
          {
            panicThreshold: "none",
            logger: { logEvent: (_: string, event: LoggerEvent) => events.push(event) },
          },
        ],
      ],
    });
  } catch (error) {
    console.error(
      `compiler-report: ${shown}: could not parse (${error instanceof Error ? error.message.split("\n")[0] : String(error)})`,
    );
    continue;
  }
  for (const event of events) {
    const start = event.fnLoc?.start;
    if (start === undefined) continue;
    if (event.kind === "CompileSuccess") {
      compiled.push({
        file: shown,
        line: start.line,
        name: event.fnName ?? nameAt(lines, start.line, start.column),
      });
      continue;
    }
    if (
      event.kind !== "CompileError" &&
      event.kind !== "CompileSkip" &&
      event.kind !== "PipelineError"
    )
      continue;
    const reason =
      event.detail?.options?.reason ??
      event.detail?.reason ??
      event.reason ??
      event.data ??
      "no reason given";
    const key = `${start.line}:${start.column}:${reason}`;
    if (seen.has(key)) continue;
    seen.add(key);
    skipped.push({
      file: shown,
      line: start.line,
      name: event.fnName ?? nameAt(lines, start.line, start.column),
      kind: event.kind,
      category: event.detail?.options?.category ?? event.detail?.category ?? "",
      reason,
    });
  }
}

if (json) {
  console.log(JSON.stringify({ compiled: all ? compiled : compiled.length, skipped }, null, 2));
} else {
  if (all)
    for (const entry of compiled)
      console.log(`${entry.file}:${entry.line} ${entry.name}: compiled`);
  for (const entry of skipped) {
    const category = entry.category === "" ? "" : ` [${entry.category}]`;
    console.log(`${entry.file}:${entry.line} ${entry.name}: skipped${category}: ${entry.reason}`);
  }
  console.error(
    `compiler-report: ${files.length} files, ${compiled.length} compiled, ${skipped.length} skipped`,
  );
}
process.exit(skipped.length > 0 ? 1 : 0);
