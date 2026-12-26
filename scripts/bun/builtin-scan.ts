#!/usr/bin/env bun
/**
 * Lists the dependencies of a project that a Bun built-in replaces, with the
 * built-in to use and the case where the package is still the right choice.
 *
 *   bun builtin-scan.ts [<dir> | --root <dir>] [--imports] [--migrate] [--json]
 *
 * It reads package.json of the root and of every workspace it declares, and
 * with --imports also the one above a file that imports such a package; an
 * alias (`npm:<name>@<range>`) counts as the package it installs. With
 * --imports it also lists source files that import such a package, which
 * catches packages that are used without being declared, and it prints how
 * many files it read: .ts, .tsx, .mts, .cts, .js, .jsx, .mjs, .cjs and the
 * script blocks of .vue and .svelte. It does not follow links and skips
 * node_modules, folders with a dot, and dist, build and coverage next to a
 * package.json.
 *
 * The built-ins exist only under Bun. A project that npm, pnpm or yarn installs and
 * in which nothing uses Bun gets no advice: exit 2 and one sentence. A use of Bun is what
 * audit-project.ts counts (a script, a workflow, an image, the types of Bun), or a
 * source file that imports `bun` or `bun:*`, starts with a `#!` line for bun, or uses the
 * global (`Bun.serve()`) in a file without markup. A file that also names `Bun` alone (`typeof Bun`, `globalThis.Bun`,
 * a variable of that name) asks for Bun or means something else and does not count. The code
 * inside `${ }` is not read for this. A package is judged with its workspace.
 * --migrate prints the list all the same, for a project that is about to move to Bun.
 *
 * A finding is a question, not a verdict: a library that must also run on
 * Node keeps its package. The list it checks against is
 * assets/bun/builtin-replacements.json (references/bun/utilities.md).
 *
 * Exit codes:
 *   0  no replaceable package found
 *   1  replaceable packages were found (each is listed)
 *   2  input error (no package.json, unreadable file, bad argument, bad asset, a project
 *      that another package manager installs and in which nothing uses Bun, without --migrate)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { InputError } from "../architecture/source.ts";
import { managerWithoutBun } from "./audit-project.ts";

const USAGE = `Usage: bun builtin-scan.ts [<dir>] [options]

Lists dependencies that a Bun built-in replaces.

  --root <dir>  the project folder, also as <dir> (default: the current directory)
  --imports     also list source files that import such a package
  --migrate     also for a project that does not use Bun yet and is about to move to it
  --json        print the findings as JSON
  --help        print this text

Exit codes: 0 none found, 1 found, 2 input error, or a project that does not use
Bun, without --migrate.`;

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;
const SOURCE = /\.([mc]?[jt]s|[jt]sx|vue|svelte)$/;
const OUTPUT_DIRS = new Set(["dist", "build", "coverage"]);
/** Comments, imports, and the other literals, whichever begins first; only an import has a name. */
const IMPORT_PATTERN = new RegExp(
  [
    /\/\/[^\n]*|\/\*[\s\S]*?\*\//,
    /(?<![.\w$])(?:import\s*(?:(?:[\w$\s{},*]|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*?\bfrom\s*)?|export\s*(?:type\s*)?(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*|(?:import|require(?:\.resolve)?)\s*\(\s*(?:\/\*[\s\S]*?\*\/\s*)*)(?<quote>["'`])(?<name>[^"'`\n]+)\k<quote>/,
    /"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`/,
    /\/(?<=(?:^|[(,=:[!&|?{};\n]|\breturn)\s*\/)(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\//,
  ]
    .map((part) => part.source)
    .join("|"),
  "g",
);

interface Replacement {
  readonly packages: readonly string[];
  readonly builtin: string;
  readonly keepWhen: string;
  readonly reference: string;
}

interface Finding {
  readonly package: string;
  readonly manifest: string;
  readonly field: string;
  readonly builtin: string;
  readonly keepWhen: string;
  readonly reference: string;
  readonly importedIn?: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Checks one entry of the replacement list and returns it typed. */
function parseReplacement(entry: unknown): Replacement {
  if (
    !isRecord(entry) ||
    !Array.isArray(entry.packages) ||
    !entry.packages.every((name) => typeof name === "string") ||
    typeof entry.builtin !== "string"
  ) {
    throw new InputError("a replacement entry lacks `packages` or `builtin`");
  }
  const packages: string[] = entry.packages.filter((name) => typeof name === "string");
  const { builtin, keepWhen, reference } = entry;
  if (typeof keepWhen !== "string" || typeof reference !== "string") {
    throw new InputError("a replacement entry lacks `keepWhen` or `reference`");
  }
  return { packages, builtin, keepWhen, reference };
}

function loadReplacements(): Map<string, Replacement> {
  const path = new URL("../../assets/bun/builtin-replacements.json", import.meta.url);
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the replacement list ${path.pathname}: ${messageOf(error)}`);
  }
  const list = isRecord(data) ? data.replacements : undefined;
  if (!Array.isArray(list))
    throw new InputError("the replacement list has no `replacements` array");
  const byPackage = new Map<string, Replacement>();
  for (const item of list) {
    const entry = parseReplacement(item);
    for (const name of entry.packages) byPackage.set(name, entry);
  }
  return byPackage;
}

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
}

function readManifest(path: string): Record<string, unknown> {
  const text = readText(path);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
  if (!isRecord(value)) throw new InputError(`cannot read ${path}: not an object`);
  return value;
}

/** The root manifest and the manifests of its workspaces; an entry with `!` takes folders out. */
function manifests(root: string): string[] {
  const rootManifest = join(root, "package.json");
  if (!existsSync(rootManifest)) throw new InputError(`no package.json in ${root}`);
  const found = new Set([rootManifest]);
  const workspaces = readManifest(rootManifest).workspaces;
  const patterns = Array.isArray(workspaces)
    ? workspaces
    : isRecord(workspaces) && Array.isArray(workspaces.packages)
      ? workspaces.packages
      : [];
  const globs = patterns
    .filter((pattern) => typeof pattern === "string")
    .map((pattern) => pattern.replace(/^(!?)\.\//, "$1").replace(/\/$/, ""));
  const out = globs
    .filter((glob) => glob.startsWith("!"))
    .map((glob) => new Bun.Glob(glob.slice(1)));
  for (const pattern of globs.filter((glob) => !glob.startsWith("!"))) {
    for (const match of new Bun.Glob(`${pattern}/package.json`).scanSync({ cwd: root })) {
      const folder = dirname(match);
      if (/(^|\/)node_modules(\/|$)/.test(folder) || out.some((glob) => glob.match(folder)))
        continue;
      found.add(join(root, match));
    }
  }
  return [...found];
}

const blank = (part: string): string => part.replace(/[^\n]/g, " ");

function sourceFiles(root: string, folder: string): string[] {
  let entries;
  try {
    entries = readdirSync(join(root, folder), { withFileTypes: true });
  } catch (error) {
    throw new InputError(`cannot read ${join(root, folder)}: ${messageOf(error)}`);
  }
  const isPackage = entries.some((entry) => entry.name === "package.json");
  return entries.flatMap((entry) => {
    const path = join(folder, entry.name);
    if (!entry.isDirectory()) return entry.isFile() && SOURCE.test(entry.name) ? [path] : [];
    const skipped =
      entry.name === "node_modules" ||
      entry.name.startsWith(".") ||
      (isPackage && OUTPUT_DIRS.has(entry.name));
    return skipped ? [] : sourceFiles(root, path);
  });
}

/** The places that import each package, by the name in the import. */
function importsByPackage(root: string, files: readonly string[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const file of files) {
    let text = readText(join(root, file));
    if (/\.(vue|svelte)$/.test(file)) {
      // Only the script blocks count; the rest becomes empty lines.
      text = text.replace(
        /([\s\S]*?)(?:(<script\b[^>]*>)([\s\S]*?)<\/script>|$)/g,
        (_, before: string, tag = "", code = "") => `${blank(before + tag)}${code}`,
      );
    }
    for (const match of text.matchAll(IMPORT_PATTERN)) {
      const specifier = match.groups?.["name"];
      if (specifier === undefined) continue;
      const name = specifier.split("/", specifier.startsWith("@") ? 2 : 1).join("/");
      const at = match.index + match[0].length;
      const places = result.get(name) ?? [];
      places.push(`${file}:${text.slice(0, at).split("\n").length}`);
      result.set(name, places);
    }
  }
  return result;
}

/** The package.json above a file that declares the package, and the field: `api/package.json dependencies`. */
function declaringManifest(root: string, file: string, name: string): string | undefined {
  for (let folder = dirname(file); ; folder = dirname(folder)) {
    const path = join(root, folder, "package.json");
    if (existsSync(path)) {
      const manifest = readManifest(path);
      const field = DEPENDENCY_FIELDS.find((key) => {
        const dependencies = manifest[key];
        return isRecord(dependencies) && name in dependencies;
      });
      if (field !== undefined) return `${relative(root, path)} ${field}`;
    }
    if (folder === ".") return undefined;
  }
}

/** Whether a file runs only under Bun: a `#!` line, or the global used without asking for it. */
function needsBun(text: string): boolean {
  if (/^#!.*\bbun\b/.test(text)) return true;
  const code = text
    .replace(IMPORT_PATTERN, (part) => (/^(?:import|export)\b/.test(part) ? part : " "))
    .replaceAll("...", " ");
  const uses = /(?<![.\w$])Bun\.(?!js\b)[A-Za-z]\w*(?=[(<`[]|\.\w)/;
  return uses.test(code) && !/(?<![\w$])Bun(?![\w$]|\.\w)|\.\s*Bun\b/.test(code);
}

/** Refuses a project that runs without Bun: a built-in does not exist there. */
function refuseWithoutBun(root: string): void {
  const manager = managerWithoutBun(root);
  if (manager === "") return;
  const files = sourceFiles(root, "");
  const imported = [...importsByPackage(root, files).keys()];
  if (imported.some((name) => name === "bun" || name.startsWith("bun:"))) return;
  const programs = files.filter((file) => /\.[mc]?[jt]s$/.test(file));
  if (programs.some((file) => needsBun(readText(join(root, file))))) return;
  throw new InputError(
    `nothing in ${root} uses Bun; ${manager} installs it, so no built-in of Bun can replace a package there; --migrate prints the list for a project that is about to move to Bun`,
  );
}

interface Scan {
  readonly findings: readonly Finding[];
  /** Source files read for --imports, null without it. */
  readonly filesRead: number | null;
}

function scan(root: string, withImports: boolean): Scan {
  const known = loadReplacements();
  const paths = manifests(root);
  const files = withImports ? sourceFiles(root, "") : null;
  const imports = importsByPackage(root, files ?? []);
  const findings: Finding[] = [];
  const declared = new Set<string>();
  const report = (
    name: string,
    importedIn: readonly string[] | undefined,
    manifest: string,
    field: string,
  ): void => {
    const replacement = known.get(name);
    if (replacement === undefined) return;
    const { builtin, keepWhen, reference } = replacement;
    findings.push({
      package: name,
      manifest,
      field,
      builtin,
      keepWhen,
      reference,
      ...(importedIn === undefined ? {} : { importedIn }),
    });
  };
  for (const path of paths) {
    const manifest = readManifest(path);
    for (const field of DEPENDENCY_FIELDS) {
      const deps = manifest[field];
      if (!isRecord(deps)) continue;
      for (const [key, value] of Object.entries(deps)) {
        declared.add(key);
        const alias = typeof value === "string" ? /^npm:(@?[^@]+)/.exec(value)?.[1] : undefined;
        report(alias ?? key, imports.get(key), relative(root, path), field);
      }
    }
  }
  for (const [name, places] of imports) {
    if (declared.has(name) || !known.has(name)) continue;
    // A package that no workspace entry of the root names, for example one of pnpm.
    const owners = Map.groupBy(places, (place) => declaringManifest(root, place, name));
    for (const [owner = "(not declared) import", own] of owners) {
      const at = owner.lastIndexOf(" ");
      report(name, own, owner.slice(0, at), owner.slice(at + 1));
    }
  }
  return { findings, filesRead: files === null ? null : files.length };
}

/** The project folder given without a name: one, and not next to --root. */
function onlyFolder(argv: readonly string[], folders: readonly string[]): string | undefined {
  const [folder] = folders;
  if (folder === undefined) return undefined;
  if (folders.length > 1 || argv.includes("--root"))
    throw new InputError(`one project folder, as <dir> or as --root <dir>, not both: ${folder}`);
  if (statSync(folder, { throwIfNoEntry: false })?.isFile() === true)
    throw new InputError(`${folder} is a file: give the project folder, builtin-scan.ts <dir>`);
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
  let withImports = false;
  let isMigration = false;
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === "--json") json = true;
      else if (argument === "--imports") withImports = true;
      else if (argument === "--migrate") isMigration = true;
      else if (argument === "--root") {
        const value = argv[++index];
        if (value === undefined || value.startsWith("--"))
          throw new InputError("--root needs a value");
        root = resolve(value);
      } else if (argument !== undefined && /^[^-]/.test(argument)) folders.push(argument);
      else throw new InputError(`unknown argument ${argument}`);
    }
    root = onlyFolder(argv, folders) ?? root;
    if (!isMigration && existsSync(join(root, "package.json"))) refuseWithoutBun(root);
    const { findings, filesRead } = scan(root, withImports);
    if (json) {
      console.log(JSON.stringify({ findings, filesRead }, null, 2));
    } else if (findings.length === 0) {
      console.log("no dependency that a Bun built-in replaces");
    } else {
      for (const finding of findings) {
        console.log(
          `${finding.package} (${finding.manifest} ${finding.field}): use ${finding.builtin}`,
        );
        console.log(`  keep it when ${finding.keepWhen}; see ${finding.reference}`);
        for (const place of finding.importedIn ?? []) console.log(`  imported in ${place}`);
      }
      console.log(
        `\n${findings.length} replaceable packages. Each needs a decision: replace, or keep with the reason.`,
      );
    }
    if (!json && filesRead !== null) console.log(`${filesRead} source files read for imports`);
    return findings.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

process.exit(main());
