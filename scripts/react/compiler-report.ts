#!/usr/bin/env bun
/**
 * Lists the components and hooks the React Compiler left unoptimized, with
 * the reason it gave, by running the project's own compiler over its files.
 *
 *   bun compiler-report.ts [--root <project>] [--json] [--all] [<file or folder>...]
 *
 * Without paths it reads `src/` under the root: .ts .tsx .js .jsx .mts .mjs.
 * Test files (`*.test.*`, `*.spec.*`), declaration files and `node_modules`
 * are left out.
 *
 * Why: with `panicThreshold: "none"` (the default) the compiler skips a
 * function that breaks a Rule of React and the build stays green. The
 * skipped function runs unmemoized and nothing says so. This report makes
 * the skips visible: fix the code, never add memoization around it. The
 * compiler is also silent about a function it does not take for a component
 * or a hook. One that calls hooks, or that returns JSX and is a default
 * export or has a capitalised name, is listed as skipped (`NotSeen`). Other
 * functions that return JSX (a render prop, a helper) are not listed.
 *
 * It needs the project's installed `babel-plugin-react-compiler` and
 * `@babel/core` (both come with the Vite setup of the topic). It installs
 * nothing and writes nothing. The compiler options are its defaults; a
 * project that passes options to the compiler may see other results.
 *
 * Output: one line per skipped function (`file:line name: reason`), or with
 * `--all` also the compiled ones. `--json` prints
 * `{ compiled, skipped: [{ file, line, name, kind, category, reason }],
 * unparsed: [{ file, reason }] }`.
 *
 * Exit codes:
 *   0  no component or hook was skipped
 *   1  at least one was skipped (each is listed)
 *   2  input error (bad argument, compiler or Babel not installed, no files,
 *      a file that cannot be read or parsed; the other files are still listed)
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

Exit codes: 0 nothing skipped, 1 something skipped, 2 input error or a file that was not read.`;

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

const SOURCE = /\.(tsx|ts|jsx|js|mts|mjs)$/;
const SKIP_FILE = /\.(test|spec)\.[cm]?[jt]sx?$|\.d\.m?ts$/;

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

type Node = Record<string, unknown>;

function isNode(value: unknown): value is Node {
  return typeof value === "object" && value !== null;
}

function nodeAt(node: Node, key: string): Node | undefined {
  const value = node[key];
  return isNode(value) ? value : undefined;
}

function numberAt(node: Node, key: string): number {
  const value = node[key];
  return typeof value === "number" ? value : 0;
}

/** A function of the source, as the compiler could see it. */
interface Fn {
  readonly name: string;
  readonly line: number;
  readonly start: number;
  readonly end: number;
  callsHook: boolean;
  returnsJsx: boolean;
}

const FUNCTION = /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/;
const HOOK = /^use(?:[A-Z0-9]|$)/;

function nameOf(node: Node, parent: Node | undefined): string {
  const holder = parent === undefined ? undefined : (nodeAt(parent, "id") ?? nodeAt(parent, "key"));
  const name = nodeAt(node, "id")?.["name"] ?? holder?.["name"];
  if (typeof name === "string") return name;
  return parent?.["type"] === "ExportDefaultDeclaration" ? "default" : "(anonymous)";
}

function isHookCall(node: Node): boolean {
  const callee = node["type"] === "CallExpression" ? nodeAt(node, "callee") : undefined;
  if (callee === undefined) return false;
  const fromReact = nodeAt(callee, "object")?.["name"] === "React";
  const name = fromReact ? nodeAt(callee, "property")?.["name"] : callee["name"];
  return typeof name === "string" && HOOK.test(name);
}

/** What a returned expression can be: the branches of a condition, else itself. */
function results(node: Node | undefined): Node[] {
  if (node === undefined) return [];
  if (!/^(?:Conditional|Logical)Expression$/.test(String(node["type"]))) return [node];
  return ["consequent", "alternate", "left", "right"].flatMap((key) => results(nodeAt(node, key)));
}

const isJsx = (node: Node): boolean => /^JSX(?:Element|Fragment)$/.test(String(node["type"]));

/** `memo(...)`, `observer(...)`: the function inside has the name of the result. `list.map(...)` is none. */
function isWrapper(node: Node): boolean {
  const callee = node["type"] === "CallExpression" ? nodeAt(node, "callee") : undefined;
  return callee?.["type"] === "Identifier" || nodeAt(callee ?? {}, "object")?.["name"] === "React";
}

/** Lists every function below a node, outer ones first. */
function functionsIn(node: Node, out: Fn[], parent?: Node, owner?: Fn): Fn[] {
  let current = owner;
  if (FUNCTION.test(String(node["type"]))) {
    current = {
      name: nameOf(node, parent),
      line: numberAt(nodeAt(nodeAt(node, "loc") ?? {}, "start") ?? {}, "line"),
      start: numberAt(node, "start"),
      end: numberAt(node, "end"),
      callsHook: false,
      returnsJsx: results(nodeAt(node, "body")).some(isJsx),
    };
    out.push(current);
  } else if (current !== undefined) {
    if (isHookCall(node)) current.callsHook = true;
    if (node["type"] === "ReturnStatement" && results(nodeAt(node, "argument")).some(isJsx))
      current.returnsJsx = true;
  }
  for (const value of Object.values(node))
    for (const child of Array.isArray(value) ? value : [value])
      if (isNode(child)) functionsIn(child, out, isWrapper(node) ? parent : node, current);
  return out;
}

interface Offset {
  readonly index: number;
  readonly line: number;
}

interface LoggerEvent {
  readonly kind: string;
  readonly fnName?: string | null;
  readonly fnLoc?: { readonly start: Offset; readonly end: Offset } | null;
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
try {
  for (const path of paths.length > 0 ? paths : [join(root, "src")])
    collect(resolve(root, path), files);
} catch (error) {
  fail(`cannot list the files: ${error instanceof Error ? error.message : String(error)}`);
}
if (files.length === 0) fail("no source files found");

const skipped: Finding[] = [];
const compiled: Compiled[] = [];
const unparsed: { readonly file: string; readonly reason: string }[] = [];
const messageOf = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split("\n")[0] ?? "";

for (const file of files) {
  const shown = relative(root, file);
  const events: LoggerEvent[] = [];
  const functions: Fn[] = [];
  let optedOut = false;
  // Runs before the compiler, on the tree as it was written.
  const readSource = {
    visitor: {
      Program({ node }: { node: Node }) {
        functionsIn(node, functions);
        const directives = Array.isArray(node["directives"])
          ? node["directives"].filter(isNode)
          : [];
        optedOut = directives.some((directive) =>
          /^use no (?:memo|forget)$/.test(String(nodeAt(directive, "value")?.["value"])),
        );
      },
    },
  };
  const parserPlugins = /\.m?ts$/.test(file) ? ["typescript"] : ["typescript", "jsx"];
  try {
    await babel.transformAsync(await Bun.file(file).text(), {
      filename: file,
      babelrc: false,
      configFile: false,
      sourceType: "module",
      parserOpts: { plugins: [...parserPlugins, "decorators"] },
      plugins: [
        () => readSource,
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
    unparsed.push({ file: shown, reason: messageOf(error).replace(`${file}: `, "") });
    continue;
  }
  const seen = new Set<string>();
  const skip = (line: number, name: string, kind: string, reason: string, category = "") => {
    const key = `${line}:${name}:${reason}`;
    if (!seen.has(key)) skipped.push({ file: shown, line, name, kind, category, reason });
    seen.add(key);
  };
  const handled: { readonly start: number; readonly end: number }[] = [];
  for (const event of events) {
    if (!event.fnLoc) continue;
    const start = event.fnLoc.start.index;
    const end = event.fnLoc.end.index;
    // The location is the function, or its body: the innermost function around it.
    const fn = functions.findLast((item) => item.start <= start && item.end >= end);
    const name = event.fnName ?? fn?.name ?? "(anonymous)";
    const line = fn?.line ?? event.fnLoc.start.line;
    if (!/^(?:CompileSuccess|CompileError|CompileSkip|PipelineError)$/.test(event.kind)) continue;
    handled.push(fn ?? { start, end });
    if (event.kind === "CompileSuccess") {
      // The compiler reports success and then leaves the file as it is.
      if (optedOut) skip(line, name, "CompileSkip", 'the file has the directive "use no memo"');
      else compiled.push({ file: shown, line, name });
    } else if (event.kind === "CompileSkip") {
      skip(line, name, event.kind, 'has the directive "use no memo"');
    } else {
      const detail = event.detail?.options ?? event.detail;
      const reason = detail?.reason ?? event.reason ?? event.data ?? "no reason given";
      skip(line, name, event.kind, reason, detail?.category);
    }
  }
  for (const fn of functions) {
    if (handled.some((item) => item.start <= fn.start && item.end >= fn.end)) continue;
    if (!fn.callsHook && !(fn.returnsJsx && /^(?:[A-Z]|default$)/.test(fn.name))) continue;
    handled.push(fn);
    skip(
      fn.line,
      fn.name,
      "NotSeen",
      "the compiler did not take it for a component or a hook: declare it at module level with a name",
    );
  }
}

for (const { file, reason } of unparsed)
  console.error(`compiler-report: ${file}: not read (${reason})`);
if (json) {
  console.log(
    JSON.stringify({ compiled: all ? compiled : compiled.length, skipped, unparsed }, null, 2),
  );
} else {
  if (all)
    for (const entry of compiled)
      console.log(`${entry.file}:${entry.line} ${entry.name}: compiled`);
  for (const entry of skipped) {
    const category = entry.category === "" ? "" : ` [${entry.category}]`;
    console.log(`${entry.file}:${entry.line} ${entry.name}: skipped${category}: ${entry.reason}`);
  }
  console.error(
    `compiler-report: ${files.length} files, ${compiled.length} compiled, ${skipped.length} skipped, ${unparsed.length} not read`,
  );
}
process.exit(unparsed.length > 0 ? 2 : skipped.length > 0 ? 1 : 0);
