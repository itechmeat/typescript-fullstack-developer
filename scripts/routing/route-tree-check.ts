#!/usr/bin/env bun
/**
 * Compares the committed route tree with the route files, without writing.
 *
 * The generated file is not type checked (`@ts-nocheck`). When a route file
 * is deleted or renamed and the tree is not generated again, the import of
 * the missing file becomes `any` and the type check stays green; the build
 * or the page fails later. This check finds it in a fast gate, where no
 * Vite runs.
 *
 *   bun route-tree-check.ts [<dir> | --root <dir>] [--routes <dir>] [--tree <file>] [--list] [--json]
 *
 * What it reports:
 *   gone      the tree imports a file that does not exist
 *   missing   a file in the routes folder has a route and is not in the tree
 *   moved     the path in createFileRoute("...") is not the id in the tree
 *   no-route  a file in the routes folder does not create a route and export
 *             it as `Route`: name it with a leading "-" or move it out
 *
 * --list prints the route table instead of findings: the address of every
 * route, its id and its file. It still exits 1 when the tree is stale.
 *
 * Comments and strings are not read as code. `routeFileIgnorePattern` is
 * followed when it is one string in tsr.config.json or in the Vite config of
 * the root; a pattern that is built there is named on stderr. Not covered: a
 * project with virtual file routes, or with another ignore prefix than "-".
 *
 * Exit codes:
 *   0  the tree matches the files
 *   1  at least one finding
 *   2  input error (bad argument, no routes folder, no tree, no route in it)
 *
 * Needs: Bun. No other dependency. It changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { blank } from "./route-audit.ts";

type Kind = "gone" | "missing" | "moved" | "no-route";

interface Finding {
  readonly kind: Kind;
  readonly file: string;
  readonly detail: string;
}

interface TreeEntry {
  /** Absolute path of the route file, without its extension. */
  readonly stem: string;
  /** The id in the tree: "/_authenticated/subjects/". */
  readonly id: string;
  /** The address: "/subjects". */
  readonly address: string;
}

class InputError extends Error {}

const USAGE = `Usage: bun route-tree-check.ts [<dir>] [options]

Compares the committed route tree of TanStack Router with the route files. Changes nothing.

  --root <dir>    the project folder, also as <dir> (default: the current directory)
  --routes <dir>  the routes folder, from the root (default: src/routes)
  --tree <file>   the generated tree, from the root (default: src/routeTree.gen.ts)
  --list          print the route table
  --json          print the result as JSON
  --help          print this text

Exit codes: 0 the tree matches, 1 it is stale, 2 input error.`;

const ROUTE_FILE = /\.[jt]sx?$/;
const ROOT_ID = "__root__";

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, route-tree-check.ts <dir>`);
  return resolve(folder);
}

function parseArgs(argv: readonly string[]) {
  const folders: string[] = [];
  const options = {
    root: process.cwd(),
    routes: "src/routes",
    tree: "src/routeTree.gen.ts",
    list: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--root") options.root = resolve(value());
    else if (arg === "--routes") options.routes = value();
    else if (arg === "--tree") options.tree = value();
    else if (arg === "--list") options.list = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== undefined && /^[^-]/.test(arg)) folders.push(arg);
    else throw new InputError(`unknown argument: ${arg}`);
  }
  options.root = onlyFolder(argv, folders) ?? options.root;
  return options;
}

const CONFIG = /^(?:tsr\.config\.json|vite\.config\.[cm]?[jt]s)$/;

/** The option `routeFileIgnorePattern` of the generator, or undefined. */
function ignorePattern(root: string): RegExp | undefined {
  for (const name of readdirSync(root).filter((entry) => CONFIG.test(entry))) {
    const text = blank(readFileSync(join(root, name), "utf8"), true);
    const option = /\brouteFileIgnorePattern["']?\s*:\s*/.exec(text);
    if (option === null) continue;
    const value = text.slice(option.index + option[0].length);
    const literal = /^(["'`])((?:\\.|(?!\1|\$\{)[^\\\n])*)\1\s*[,}\n]/.exec(value)?.[2];
    if (literal === undefined) {
      console.error(`not followed: routeFileIgnorePattern of ${name} is not one string`);
      continue;
    }
    try {
      return new RegExp(literal.replaceAll(/\\(.)/g, "$1"), "g");
    } catch (error) {
      throw new InputError(`routeFileIgnorePattern of ${name}: ${String(error)}`);
    }
  }
  return undefined;
}

/** Every file of the routes folder that the generator looks at. */
function routeFiles(dir: string, ignored: RegExp | undefined): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter(({ name }) => !name.startsWith("-") && !name.startsWith("."))
    .filter(({ name }) => ignored === undefined || name.match(ignored) === null)
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return routeFiles(path, ignored);
      return ROUTE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts") ? [path] : [];
    });
}

/** Reads the generated file, in the shape that generator 1.x writes with any quote style. */
function readTree(file: string): TreeEntry[] {
  const text = readFileSync(file, "utf8");
  const stemOf = (from: string) => resolve(dirname(file), from.replace(ROUTE_FILE, ""));

  // FileRoutesByPath names the import of each route next to its id and address.
  const declared = new Map<string, { readonly id: string; readonly address: string }>();
  const declaration =
    /\bid:\s*["']([^"']*)["'][,;]?\s*path:\s*["'][^"']*["'][,;]?\s*fullPath:\s*["']([^"']*)["'][,;]?\s*preLoaderRoute:\s*typeof (\w+)/g;
  for (const [, id = "", address = "", name = ""] of text.matchAll(declaration))
    declared.set(name, { id, address: address.replace(/(?<=.)\/$/, "") });

  const entries: TreeEntry[] = [];
  const imported = /import\s*\{\s*Route as (\w+)\s*\}\s*from\s*["']([^"']+)["']/g;
  for (const [, name = "", from = ""] of text.matchAll(imported))
    entries.push({ stem: stemOf(from), ...(declared.get(name) ?? { id: ROOT_ID, address: "" }) });
  // `x.lazy.tsx` is loaded with import(), in the statement that updates its route.
  for (const { 1: from = "", index } of text.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)) {
    const name = [...text.slice(0, index).matchAll(/(\w+)\s*\.update\(/g)].at(-1)?.[1] ?? "";
    entries.push({ stem: stemOf(from), ...(declared.get(name) ?? { id: "", address: "" }) });
  }
  return entries;
}

interface Declared {
  /** It creates a route, or the root, and exports it as `Route`. */
  readonly route: boolean;
  /** The path in createFileRoute("...") or createLazyFileRoute("..."). */
  readonly path?: string | undefined;
}

function declaredRoute(source: string): Declared {
  const code = blank(source);
  const exported =
    /\bexport\s+(?:const|let|var)\s+Route\b/.test(code) ||
    /\bexport\s*\{(?:[^}]*[,\s])?Route\s*[,}]/.test(code);
  const names = ["createFileRoute", "createLazyFileRoute"];
  for (const [, alias = ""] of code.matchAll(/\bcreate(?:Lazy)?FileRoute\s+as\s+(\w+)/g))
    names.push(alias);
  const call = new RegExp(`\\b(?:${names.join("|")})\\s*\\(\\s*["'\`]`).exec(code);
  if (call === null) return { route: exported && /\bcreateRootRoute/.test(code) };
  // The text of the string is blanked in `code`, at the same place.
  const start = call.index + call[0].length;
  return { route: exported, path: source.slice(start, source.indexOf(source[start - 1]!, start)) };
}

function compare(
  root: string,
  files: readonly string[],
  tree: readonly TreeEntry[],
  treeFile: string,
): Finding[] {
  const findings: Finding[] = [];
  const shown = (path: string) => relative(root, path);
  const byStem = new Map(tree.map((entry) => [entry.stem, entry]));
  const stems = new Set(files.map((file) => file.replace(ROUTE_FILE, "")));

  for (const { stem, id } of tree)
    if (!stems.has(stem))
      findings.push({
        kind: "gone",
        file: shown(stem),
        detail: `${shown(treeFile)} imports it for ${id}, and the file does not exist`,
      });

  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const entry = byStem.get(file.replace(ROUTE_FILE, ""));
    const { route, path } = declaredRoute(source);
    if (!route)
      findings.push({
        kind: "no-route",
        file: shown(file),
        detail:
          'it does not export a route as `Route`; export it, start its name with "-" or move it out of the routes folder',
      });
    else if (entry === undefined)
      findings.push({
        kind: "missing",
        file: shown(file),
        detail: `it is not in ${shown(treeFile)}`,
      });
    else if (path !== undefined && path !== entry.id)
      findings.push({
        kind: "moved",
        file: shown(file),
        detail: `it says "${path}", the tree says "${entry.id}"`,
      });
  }
  return findings;
}

function main(): number {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`route-tree-check: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const routes = resolve(options.root, options.routes);
    const treeFile = resolve(options.root, options.tree);
    if (!existsSync(routes) || !statSync(routes).isDirectory())
      throw new InputError(`no routes folder: ${routes}`);
    if (!existsSync(treeFile)) throw new InputError(`no generated route tree: ${treeFile}`);
    const tree = readTree(treeFile);
    // The root alone is not enough: then the declarations were not understood.
    if (!tree.some(({ id }) => id !== ROOT_ID))
      throw new InputError(`no route found in ${treeFile}: not a tree of generator 1.x`);

    // The tree may be generated into the routes folder.
    const files = routeFiles(routes, ignorePattern(options.root)).filter(
      (file) => file !== treeFile,
    );
    const findings = compare(options.root, files, tree, treeFile);
    const table = tree
      .filter(({ id }) => id !== ROOT_ID)
      .map(({ stem, id, address }) => ({ address, id, file: relative(options.root, stem) }))
      .toSorted((a, b) => a.address.localeCompare(b.address) || a.id.localeCompare(b.id));

    if (options.json) console.log(JSON.stringify({ routes: table, findings }, null, 2));
    else {
      if (options.list)
        for (const { address, id, file } of table) console.log(`${address}  ${id}  ${file}`);
      for (const { kind, file, detail } of findings) console.log(`${kind}  ${file}: ${detail}`);
      console.log(
        findings.length === 0
          ? `ok: ${table.length} routes, the tree matches the files`
          : `${findings.length} differences; run the dev server or the build once and commit the tree`,
      );
    }
    return findings.length === 0 ? 0 : 1;
  } catch (error) {
    // An error with a code comes from the file system: a file that cannot be read.
    if (error instanceof InputError || (error instanceof Error && "code" in error)) {
      console.error(`route-tree-check: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(main());
