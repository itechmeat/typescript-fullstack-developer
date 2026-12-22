#!/usr/bin/env bun
/**
 * Checks that the data attributes and CSS variables a stylesheet selects
 * are ones Base UI really sets, or ones the project sets itself.
 *
 * A misspelt or invented hook is not an error anywhere else: the browser
 * skips a selector that matches nothing and `var()` of an unset variable
 * falls back silently. Generated shadcn code also carries hooks of Radix
 * (`[data-state="open"]`, `--radix-*`) that Base UI never sets, so the
 * style compiles and never applies.
 *
 *   bun style-hooks-check.ts [paths...] [--root <dir>] [--hooks <file>] [--json]
 *   bun style-hooks-check.ts --dump [--root <dir>]
 *
 * paths    files or folders with .css files. Default: src/ under the root.
 *          node_modules, dist, build, coverage, out and dot folders are skipped.
 * --root   the project folder. Default: the current folder.
 * --hooks  the list of Base UI hooks to check against. Default: read from
 *          the documentation that ships in <root>/node_modules/@base-ui/react/docs
 *          (it matches the installed version); without it,
 *          assets/shadcn-base-ui/style-hooks.json of this skill.
 * --dump   print the hook list read from the installed package as JSON
 *          and stop. This is how the asset is made.
 * --json   print one JSON object instead of lines.
 *
 * A hook counts as the project's own when its name appears in a .ts or
 * .tsx file under the root (`data-variant=`, `"--button-height"`) or, for
 * a variable, when a .css file under the root declares it (`--x: ...`).
 * `var(--x, fallback)` of an unknown variable is a warning, without a
 * fallback an error.
 *
 * Exit codes:
 *   0  every hook is known
 *   1  at least one error (each finding is listed)
 *   2  input error (missing path, no .css file under the paths, no hook
 *      list, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun style-hooks-check.ts [paths...] [--root <dir>] [--hooks <file>] [--json]
       bun style-hooks-check.ts --dump [--root <dir>]

Lists [data-*] selectors and var(--*) references in CSS that neither Base UI
nor the project sets, and every Radix hook.

Examples:
  bun style-hooks-check.ts                    check src/ against the installed Base UI
  bun style-hooks-check.ts src/components     one folder
  bun style-hooks-check.ts --dump > hooks.json  the hook list of the installed version

Exit codes: 0 all known, 1 errors, 2 input error.`;

interface HookList {
  readonly version: string;
  /** component -> part -> hooks */
  readonly components: Record<
    string,
    Record<string, { readonly dataAttributes: string[]; readonly cssVariables: string[] }>
  >;
}

interface Finding {
  readonly kind: "radix-hook" | "unknown-attribute" | "unknown-variable";
  readonly severity: "error" | "warning";
  readonly file: string;
  readonly line: number;
  readonly hook: string;
  readonly message: string;
}

class InputError extends Error {}

const SKIP_DIRS = new Set(["node_modules", "dist", "build", "coverage", "out"]);
/** Attributes the browser or ARIA set, which a stylesheet may select. */
const PLATFORM_ATTRIBUTE = /^data-(testid|theme)$/;

function parseArgs(argv: readonly string[]) {
  const paths: string[] = [];
  let root = process.cwd();
  let hooks: string | undefined;
  let json = false;
  let dump = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--root") root = resolve(value());
    else if (arg === "--hooks") hooks = resolve(value());
    else if (arg === "--json") json = true;
    else if (arg === "--dump") dump = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown option ${arg}`);
    else paths.push(resolve(arg));
  }
  if (paths.length === 0) paths.push(join(root, "src"));
  return { paths, root, hooks, json, dump };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStrings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}

function isHookList(value: unknown): value is HookList {
  if (!isRecord(value) || typeof value["version"] !== "string") return false;
  const components = value["components"];
  return (
    isRecord(components) &&
    Object.values(components).every(
      (parts) =>
        isRecord(parts) &&
        Object.values(parts).every(
          (hooks) =>
            isRecord(hooks) &&
            isStrings(hooks["dataAttributes"]) &&
            isStrings(hooks["cssVariables"]),
        ),
    )
  );
}

function readJson(path: string): unknown {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    return data;
  } catch (error) {
    throw new InputError(
      `cannot read ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function readHookList(path: string): HookList {
  const data = readJson(path);
  if (!isHookList(data)) throw new InputError(`${path} is not a hook list`);
  return data;
}

/** Reads the API tables of the documentation shipped in the package. */
function readPackageDocs(root: string): HookList | undefined {
  const pkg = join(root, "node_modules", "@base-ui", "react");
  const docs = join(pkg, "docs", "react", "components");
  if (!existsSync(docs)) return undefined;
  const manifest = readJson(join(pkg, "package.json"));
  const version = isRecord(manifest) ? manifest["version"] : undefined;
  if (typeof version !== "string") throw new InputError(`${pkg}/package.json has no version`);
  const components: HookList["components"] = {};
  for (const name of readdirSync(docs).toSorted()) {
    if (!name.endsWith(".md")) continue;
    const component = name.slice(0, -3);
    const parts: HookList["components"][string] = {};
    let part = "";
    let table: "dataAttributes" | "cssVariables" | undefined;
    for (const line of readFileSync(join(docs, name), "utf8").split("\n")) {
      const heading = /^\*\*(.+?) (Data Attributes|CSS Variables):\*\*$/.exec(line);
      if (heading?.[1] !== undefined) {
        part = heading[1];
        table = heading[2] === "Data Attributes" ? "dataAttributes" : "cssVariables";
        parts[part] ??= { dataAttributes: [], cssVariables: [] };
        continue;
      }
      if (table === undefined) continue;
      if (line.startsWith("#") || (line.startsWith("**") && !line.startsWith("| "))) {
        table = undefined;
        continue;
      }
      const cell = /^\|\s*`?((?:data-|--)[\w-]+)`?\s*\|/.exec(line);
      if (cell?.[1] !== undefined) parts[part]?.[table].push(cell[1]);
    }
    if (Object.keys(parts).length > 0) components[component] = parts;
  }
  return { version, components };
}

function loadHooks(options: { root: string; hooks: string | undefined }): HookList {
  if (options.hooks !== undefined) {
    if (!existsSync(options.hooks)) throw new InputError(`hook list not found: ${options.hooks}`);
    return readHookList(options.hooks);
  }
  const installed = readPackageDocs(options.root);
  if (installed !== undefined) return installed;
  const asset = join(
    dirname(import.meta.dir),
    "..",
    "assets",
    "shadcn-base-ui",
    "style-hooks.json",
  );
  if (!existsSync(asset))
    throw new InputError("no installed @base-ui/react docs and no asset hook list");
  return readHookList(asset);
}

function walk(path: string, test: (name: string) => boolean, out: string[]): void {
  if (!existsSync(path)) return;
  if (statSync(path).isFile()) {
    if (test(path)) out.push(path);
    return;
  }
  for (const name of readdirSync(path).toSorted()) {
    if (SKIP_DIRS.has(name) || name.startsWith(".")) continue;
    walk(join(path, name), test, out);
  }
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let index = 0; index < offset; index += 1) if (text.charCodeAt(index) === 10) line += 1;
  return line;
}

function main(argv: readonly string[]): number {
  const options = parseArgs(argv);
  if (options.dump) {
    const installed = readPackageDocs(options.root);
    if (installed === undefined)
      throw new InputError(`no @base-ui/react docs under ${options.root}/node_modules`);
    console.log(JSON.stringify(installed, null, 2));
    return 0;
  }
  for (const path of options.paths)
    if (!existsSync(path)) throw new InputError(`path not found: ${path}`);
  const hooks = loadHooks(options);

  const baseAttributes = new Set<string>();
  const baseVariables = new Set<string>();
  for (const parts of Object.values(hooks.components)) {
    for (const part of Object.values(parts)) {
      for (const name of part.dataAttributes) baseAttributes.add(name);
      for (const name of part.cssVariables) baseVariables.add(name);
    }
  }

  // The project's own hooks: names in its code, variables declared in its CSS.
  const ownAttributes = new Set<string>();
  const ownVariables = new Set<string>();
  const codeFiles: string[] = [];
  walk(
    options.root,
    (name) => /\.(ts|tsx|js|jsx|html)$/.test(name) && !name.endsWith(".d.ts"),
    codeFiles,
  );
  for (const file of codeFiles) {
    const text = readFileSync(file, "utf8");
    for (const [, name] of text.matchAll(/\b(data-[a-z][\w-]*)/g))
      if (name !== undefined) ownAttributes.add(name);
    for (const [, name] of text.matchAll(/["'`](--[\w-]+)["'`]/g))
      if (name !== undefined) ownVariables.add(name);
  }
  const allCss: string[] = [];
  walk(options.root, (name) => name.endsWith(".css"), allCss);
  for (const file of allCss) {
    for (const [, name] of readFileSync(file, "utf8").matchAll(/(--[\w-]+)\s*:/g))
      if (name !== undefined) ownVariables.add(name);
  }

  const files: string[] = [];
  for (const path of options.paths) walk(path, (name) => name.endsWith(".css"), files);
  if (files.length === 0)
    throw new InputError(
      `no .css file under ${options.paths.map((path) => relative(process.cwd(), path) || ".").join(", ")}`,
    );

  const findings: Finding[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, (match) =>
      match.replace(/[^\n]/g, " "),
    );
    const shown = relative(process.cwd(), file) || file;
    for (const match of text.matchAll(/\[\s*(data-[\w-]+)/g)) {
      const name = match[1];
      if (name === undefined) continue;
      const line = lineOf(text, match.index);
      if (name === "data-state") {
        findings.push({
          kind: "radix-hook",
          severity: "error",
          file: shown,
          line,
          hook: name,
          message:
            "Radix attribute; Base UI sets data-open, data-closed, data-checked, data-highlighted or data-popup-open instead",
        });
      } else if (
        !baseAttributes.has(name) &&
        !ownAttributes.has(name) &&
        !PLATFORM_ATTRIBUTE.test(name)
      ) {
        findings.push({
          kind: "unknown-attribute",
          severity: "error",
          file: shown,
          line,
          hook: name,
          message: `Base UI ${hooks.version} does not set it and no code of the project does`,
        });
      }
    }
    for (const match of text.matchAll(/var\(\s*(--[\w-]+)\s*(,)?/g)) {
      const name = match[1];
      if (name === undefined) continue;
      const line = lineOf(text, match.index);
      if (name.startsWith("--radix-")) {
        findings.push({
          kind: "radix-hook",
          severity: "error",
          file: shown,
          line,
          hook: name,
          message: "Radix variable; Base UI never sets it",
        });
      } else if (!baseVariables.has(name) && !ownVariables.has(name)) {
        const fallback = match[2] === ",";
        findings.push({
          kind: "unknown-variable",
          severity: fallback ? "warning" : "error",
          file: shown,
          line,
          hook: name,
          message: fallback
            ? `neither Base UI ${hooks.version} nor the project sets it; the fallback always applies`
            : `neither Base UI ${hooks.version} nor the project sets it; the declaration is dropped`,
        });
      }
    }
  }

  const errors = findings.filter((finding) => finding.severity === "error");
  if (options.json) {
    console.log(
      JSON.stringify(
        { baseUiVersion: hooks.version, files: files.length, findings, errors: errors.length },
        null,
        2,
      ),
    );
  } else {
    for (const finding of findings)
      console.log(
        `${finding.file}:${finding.line}: ${finding.severity} ${finding.kind} ${finding.hook}: ${finding.message}`,
      );
    console.log(
      `${files.length} CSS file(s) checked against Base UI ${hooks.version}: ${findings.length} finding(s), ${errors.length} error(s)`,
    );
  }
  return errors.length > 0 ? 1 : 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`style-hooks-check: ${error.message}`);
    console.error("Run with --help for usage.");
    process.exit(2);
  }
  throw error;
}
