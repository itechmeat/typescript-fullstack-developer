#!/usr/bin/env bun
/**
 * Lists the dependencies of a project that a Bun built-in replaces, with the
 * built-in to use and the case where the package is still the right choice.
 *
 *   bun builtin-scan.ts [--root <dir>] [--imports] [--json]
 *
 * It reads package.json of the root and of every workspace it declares. With
 * --imports it also lists source files that import such a package, which
 * catches packages that are used without being declared.
 *
 * A finding is a question, not a verdict: a library that must also run on
 * Node keeps its package. The list it checks against is
 * assets/bun/builtin-replacements.json (references/bun/utilities.md).
 *
 * Exit codes:
 *   0  no replaceable package found
 *   1  replaceable packages were found (each is listed)
 *   2  input error (no package.json, unreadable file, bad argument, bad asset)
 *
 * Needs: Bun only. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const USAGE = `Usage: bun builtin-scan.ts [options]

Lists dependencies that a Bun built-in replaces.

  --root <dir>  the project folder (default: the current directory)
  --imports     also list source files that import such a package
  --json        print the findings as JSON
  --help        print this text

Exit codes: 0 none found, 1 found, 2 input error.`;

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
] as const;
const SOURCE_GLOB = "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}";
const SKIP_DIRS = /(^|\/)(node_modules|dist|build|coverage|\.git)(\/|$)/;
const IMPORT_PATTERN =
  /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|^\s*import\s+)["']([^"']+)["']/g;

class InputError extends Error {}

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

function readManifest(path: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${messageOf(error)}`);
  }
  if (!isRecord(value)) throw new InputError(`cannot read ${path}: not an object`);
  return value;
}

/** The root manifest and the manifests of its workspaces. */
function manifests(root: string): string[] {
  const rootManifest = join(root, "package.json");
  if (!existsSync(rootManifest)) throw new InputError(`no package.json in ${root}`);
  const found = [rootManifest];
  const workspaces = readManifest(rootManifest).workspaces;
  const patterns = Array.isArray(workspaces)
    ? workspaces
    : isRecord(workspaces) && Array.isArray(workspaces.packages)
      ? workspaces.packages
      : [];
  for (const pattern of patterns) {
    if (typeof pattern !== "string" || pattern.startsWith("!")) continue;
    const glob = new Bun.Glob(`${pattern.replace(/\/$/, "")}/package.json`);
    for (const match of glob.scanSync({ cwd: root, onlyFiles: true })) {
      if (!SKIP_DIRS.test(match)) found.push(join(root, match));
    }
  }
  return found;
}

/** Source files per imported package name (only names in the list). */
function importsByPackage(root: string, known: Map<string, Replacement>): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const file of new Bun.Glob(SOURCE_GLOB).scanSync({ cwd: root, onlyFiles: true })) {
    if (SKIP_DIRS.test(file)) continue;
    const text = readFileSync(join(root, file), "utf8");
    const lines = text.split("\n");
    lines.forEach((line, index) => {
      for (const match of line.matchAll(IMPORT_PATTERN)) {
        const specifier = match[1] ?? "";
        const name = specifier.startsWith("@")
          ? specifier.split("/").slice(0, 2).join("/")
          : (specifier.split("/")[0] ?? "");
        if (!known.has(name)) continue;
        const places = result.get(name) ?? [];
        places.push(`${file}:${index + 1}`);
        result.set(name, places);
      }
    });
  }
  return result;
}

function scan(root: string, withImports: boolean): Finding[] {
  const known = loadReplacements();
  const findings: Finding[] = [];
  const declared = new Set<string>();
  for (const manifestPath of manifests(root)) {
    const manifest = readManifest(manifestPath);
    for (const field of DEPENDENCY_FIELDS) {
      const deps = manifest[field];
      if (typeof deps !== "object" || deps === null) continue;
      for (const name of Object.keys(deps)) {
        const replacement = known.get(name);
        if (replacement === undefined) continue;
        declared.add(name);
        findings.push({
          package: name,
          manifest: relative(root, manifestPath) || "package.json",
          field,
          builtin: replacement.builtin,
          keepWhen: replacement.keepWhen,
          reference: replacement.reference,
        });
      }
    }
  }
  if (!withImports) return findings;

  const imports = importsByPackage(root, known);
  const withPlaces = findings.map((finding) => {
    const places = imports.get(finding.package);
    return places === undefined ? finding : { ...finding, importedIn: places };
  });
  for (const [name, places] of imports) {
    if (declared.has(name)) continue;
    const replacement = known.get(name);
    if (replacement === undefined) continue;
    withPlaces.push({
      package: name,
      manifest: "(not declared)",
      field: "import",
      builtin: replacement.builtin,
      keepWhen: replacement.keepWhen,
      reference: replacement.reference,
      importedIn: places,
    });
  }
  return withPlaces;
}

function main(): number {
  const argv = process.argv.slice(2);
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  let root = process.cwd();
  let json = false;
  let withImports = false;
  try {
    for (let index = 0; index < argv.length; index++) {
      const argument = argv[index];
      if (argument === "--json") json = true;
      else if (argument === "--imports") withImports = true;
      else if (argument === "--root") {
        const value = argv[++index];
        if (value === undefined || value.startsWith("--"))
          throw new InputError("--root needs a value");
        root = resolve(value);
      } else throw new InputError(`unknown argument ${argument}`);
    }
    const findings = scan(root, withImports);
    if (json) {
      console.log(JSON.stringify({ findings }, null, 2));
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
    return findings.length === 0 ? 0 : 1;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`input error: ${error.message}`);
    return 2;
  }
}

process.exit(main());
