#!/usr/bin/env bun
/**
 * Checks the packages of a workspace against the edges that
 * `architecture.json` allows. The layer check of the topic quality-gates
 * looks at files inside a package and skips every import of a package; this
 * script looks at the edges between packages.
 *
 *   bun workspace-check.ts [--root <folder>] [--json]
 *
 * It reports, from the manifests:
 *   unlisted-package   a workspace package that architecture.json does not name
 *   stale-package      a package in architecture.json that is not in the workspace
 *   app-used           a package may use an app. Nothing imports a deployable
 *   package-cycle      packages that may use each other, directly or in a ring
 *   forbidden-edge     a dependency on a workspace package that "uses" does not name
 *   stale-use          a name in "uses" that the manifest does not depend on
 *   not-workspace      a workspace package named with a version, not `workspace:`
 *   not-in-catalog     an outside package that two manifests name, not all with `catalog:`
 *   stale-catalog      an entry of the catalog that no manifest uses
 *   external           an outside package that is not in the closed list "external"
 *   no-test-script     a package with source and no `test` script:
 *                      `bun run --filter '*' test` skips it without a word
 *   not-type-checked   a package that the references of the root tsconfig.json do
 *                      not reach: `bun check` skips it without a word
 * and from the source files:
 *   forbidden-edge     an import of a workspace package that "uses" does not name
 *   undeclared-import  an import of a package that the own manifest does not name
 *   dev-only-import    code under src/ that is no test and uses a devDependency at
 *                      run time: a production install does not have it. Not
 *                      reported for an app with a `build` script, whose bundle holds it,
 *                      and not for a file that "developmentPrograms" names. A runtime
 *                      file that imports such a program is reported instead
 *   deep-import        an import of a path that the `exports` of the package do not name
 *   leaves-package     a relative import of a file outside the package
 *   stale-program      an entry of "developmentPrograms" that is no file or needs no
 *                      devDependency
 * Type-only imports count, except for dev-only-import.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding
 *   2  input error (no architecture.json, no workspace, no source file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, join, resolve } from "node:path";

import {
  importsOf,
  InputError,
  isRecord,
  isTestFile,
  printFindings,
  readArchitecture,
  readArgs,
  readJson,
  readRoot,
  resolveFile,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
  type PackageRule,
} from "./source.ts";

const USAGE = `Usage: bun workspace-check.ts [--root <folder>] [--json]

Checks the dependencies and imports between workspace packages against architecture.json.

  --root <folder>  the root of the workspace (default: the current folder)
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no finding, 1 findings, 2 input error.`;

const FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;
type Field = (typeof FIELDS)[number];

interface Package {
  readonly name: string;
  readonly folder: string;
  readonly manifest: Record<string, unknown>;
  /** Dependency name to its range and the field that names it. */
  readonly dependencies: ReadonlyMap<string, { readonly range: string; readonly field: Field }>;
}

const stringRecord = (value: unknown): [string, string][] =>
  isRecord(value)
    ? Object.entries(value).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      )
    : [];

function readPackage(folder: string): Package {
  const manifest = readJson(join(folder, "package.json"));
  const { name } = manifest;
  if (typeof name !== "string") throw new InputError(`${folder}/package.json has no "name"`);
  const dependencies = new Map<string, { range: string; field: Field }>();
  // The first field wins: a package in both lists is there at run time.
  for (const field of FIELDS)
    for (const [dependency, range] of stringRecord(manifest[field]))
      if (!dependencies.has(dependency)) dependencies.set(dependency, { range, field });
  return { name, folder, manifest, dependencies };
}

function workspacePatterns(manifest: Record<string, unknown>): string[] {
  const { workspaces } = manifest;
  const list = isRecord(workspaces) ? workspaces["packages"] : workspaces;
  if (!Array.isArray(list) || list.length === 0)
    throw new InputError(`package.json of the root names no "workspaces"`);
  return list.filter((item): item is string => typeof item === "string");
}

function workspacePackages(root: string, manifest: Record<string, unknown>): Package[] {
  const patterns = workspacePatterns(manifest);
  const refused = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => new Bun.Glob(pattern.slice(1).replace(/^\.\//, "")));
  const folders = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) continue;
    const glob = new Bun.Glob(`${pattern.replace(/^\.\//, "").replace(/\/+$/, "")}/package.json`);
    for (const file of glob.scanSync({ cwd: root })) {
      const folder = dirname(file).split("\\").join("/");
      if (folder.split("/").includes("node_modules")) continue;
      if (!refused.some((other) => other.match(folder))) folders.add(folder);
    }
  }
  if (folders.size === 0) throw new InputError(`no package matches ${patterns.join(", ")}`);
  return [...folders].toSorted().map((folder) => readPackage(join(root, folder)));
}

/** The package name of an import, or undefined for a file, an alias, a builtin and a URL. */
function packageOf(specifier: string): string | undefined {
  if (/^[./#]/.test(specifier) || /^[a-z]+:/.test(specifier)) return undefined;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
  return name === "bun" || builtinModules.includes(name) ? undefined : name;
}

/** Whether the `exports` of a package name this path. Without `exports` only the entry is public. */
function isExported(target: Package, specifier: string): boolean {
  const subpath = `.${specifier.slice(target.name.length)}`;
  const { exports } = target.manifest;
  if (!isRecord(exports)) return subpath === ".";
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  return keys.some((key) => {
    if (exports[key] === null) return false;
    const [before = "", after] = key.split("*");
    return after === undefined
      ? key === subpath
      : subpath.startsWith(before) && subpath.endsWith(after);
  });
}

function cyclesOf(rules: readonly PackageRule[]): string[][] {
  const uses = new Map(rules.map((rule) => [rule.name, rule.uses]));
  const reached = (start: string): Set<string> => {
    const seen = new Set<string>();
    const queue = [...(uses.get(start) ?? [])];
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...(uses.get(next) ?? []));
    }
    return seen;
  };
  const from = new Map(rules.map((rule) => [rule.name, reached(rule.name)]));
  const rings = rules
    .filter((rule) => from.get(rule.name)?.has(rule.name))
    .map((rule) =>
      rules
        .filter((o) => from.get(rule.name)?.has(o.name) && from.get(o.name)?.has(rule.name))
        .map((other) => other.name)
        .toSorted(),
    );
  return [...new Map(rings.map((ring) => [ring.join(), ring])).values()];
}

function checkRules(
  rules: readonly PackageRule[],
  packages: readonly Package[],
  shown: (path: string) => string,
): Finding[] {
  const file = "architecture.json";
  const findings: Finding[] = [];
  const kinds = new Map(rules.map((rule) => [rule.name, rule.kind]));
  for (const found of packages) {
    const rule = rules.find((other) => other.name === found.name);
    const path = shown(found.folder);
    if (rule === undefined || rule.path !== path)
      findings.push({
        kind: "unlisted-package",
        file: `${path}/package.json`,
        detail: `${found.name} at ${path} is not in ${file}. Decide its kind and what it may use`,
      });
  }
  for (const rule of rules) {
    const found = packages.find((other) => other.name === rule.name);
    if (found === undefined)
      findings.push({
        kind: "stale-package",
        file,
        detail: `${rule.name} is not in the workspace. Remove the entry`,
      });
    for (const use of rule.uses) {
      if (kinds.get(use) === "app")
        findings.push({
          kind: "app-used",
          file,
          detail: `${rule.name} may use the app ${use}. Move the shared part into a shared package`,
        });
      if (found !== undefined && !found.dependencies.has(use))
        findings.push({
          kind: "stale-use",
          file,
          detail: `${rule.name} does not depend on ${use}. Remove it from "uses"`,
        });
    }
  }
  for (const ring of cyclesOf(rules))
    findings.push({
      kind: "package-cycle",
      file,
      detail: `may use each other: ${ring.join(", ")}`,
    });
  return findings;
}

function checkManifest(
  found: Package,
  rule: PackageRule,
  names: ReadonlySet<string>,
  file: string,
): Finding[] {
  const findings: Finding[] = [];
  for (const [dependency, { range, field }] of found.dependencies) {
    if (names.has(dependency)) {
      if (!rule.uses.includes(dependency))
        findings.push({
          kind: "forbidden-edge",
          file,
          detail: `${found.name} depends on ${dependency}, which its "uses" does not name`,
        });
      if (!range.startsWith("workspace:"))
        findings.push({
          kind: "not-workspace",
          file,
          detail: `${dependency} is "${range}". Write "workspace:*"`,
        });
    } else if (
      rule.external !== undefined &&
      field !== "devDependencies" &&
      !rule.external.includes(dependency)
    )
      findings.push({
        kind: "external",
        file,
        detail: `${dependency} is not in the closed list of ${found.name}`,
      });
  }
  const { scripts } = found.manifest;
  if (!isRecord(scripts) || typeof scripts["test"] !== "string")
    findings.push({
      kind: "no-test-script",
      file,
      detail: `${found.name} has no "test" script, so a run over all packages skips it`,
    });
  return findings;
}

function checkCatalog(root: Package, packages: readonly Package[]): Finding[] {
  const file = "package.json";
  const names = new Set(packages.map((found) => found.name));
  const ranges = new Map<string, string[]>();
  for (const { dependencies } of [root, ...packages])
    for (const [name, { range }] of dependencies)
      if (!names.has(name)) ranges.set(name, [...(ranges.get(name) ?? []), range]);
  const findings: Finding[] = [];
  for (const [name, list] of ranges)
    if (list.length > 1 && !list.every((range) => range.startsWith("catalog:")))
      findings.push({
        kind: "not-in-catalog",
        file,
        detail: `${name} is named ${list.length} times (${[...new Set(list)].join(", ")}). Give it one version in the catalog`,
      });
  const { workspaces } = root.manifest;
  const holders = [root.manifest, isRecord(workspaces) ? workspaces : {}];
  for (const holder of holders)
    for (const [name] of stringRecord(holder["catalog"]))
      if (!ranges.get(name)?.some((range) => /^catalog:(default)?$/.test(range)))
        findings.push({
          kind: "stale-catalog",
          file,
          detail: `no manifest takes ${name} from the catalog. Remove the entry`,
        });
  return findings;
}

function checkImports(
  found: Package,
  rule: PackageRule,
  all: ReadonlyMap<string, Package>,
  programs: ReadonlySet<string>,
  shown: (path: string) => string,
): { readonly files: number; readonly findings: Finding[]; readonly used: readonly string[] } {
  const used: string[] = [];
  const findings: Finding[] = [];
  const { scripts } = found.manifest;
  const isBundled = rule.kind === "app" && isRecord(scripts) && "build" in scripts;
  const files = sourceFiles(found.folder);
  for (const file of files) {
    const isProgram = programs.has(shown(file));
    const isRuntime = shown(file).startsWith(`${rule.path}/src/`) && !isTestFile(shown(file));
    for (const { specifier, line, typeOnly } of importsOf(readSource(file))) {
      const at = { file: shown(file), line };
      if (specifier.startsWith(".")) {
        const target = resolveFile(file, specifier) ?? resolve(dirname(file), specifier);
        if (!target.startsWith(`${found.folder}/`))
          findings.push({
            kind: "leaves-package",
            ...at,
            detail: `"${specifier}" is a file outside ${found.name}. Import a package`,
          });
        if (isRuntime && !isProgram && !typeOnly && programs.has(shown(target)))
          findings.push({
            kind: "dev-only-import",
            ...at,
            detail: `"${specifier}" is a development program and is needed at run time`,
          });
        continue;
      }
      const name = packageOf(specifier);
      if (name === undefined || name === found.name) continue;
      const declared = found.dependencies.get(name);
      const target = all.get(name);
      if (target !== undefined && !rule.uses.includes(name))
        findings.push({
          kind: "forbidden-edge",
          ...at,
          detail: `${found.name} imports ${name}, which its "uses" does not name`,
        });
      if (target !== undefined && !isExported(target, specifier))
        findings.push({
          kind: "deep-import",
          ...at,
          detail: `"${specifier}" is not in the "exports" of ${name}`,
        });
      const typesName = `@types/${name.replace(/^@/, "").replace("/", "__")}`;
      if (declared === undefined) {
        if (!(typeOnly && found.dependencies.has(typesName)))
          findings.push({
            kind: "undeclared-import",
            ...at,
            detail: `the manifest of ${found.name} does not name ${name}`,
          });
      } else if (isRuntime && !isBundled && !typeOnly && declared.field === "devDependencies") {
        if (isProgram) used.push(shown(file));
        else
          findings.push({
            kind: "dev-only-import",
            ...at,
            detail: `${name} is a devDependency and is needed at run time`,
          });
      }
    }
  }
  return { files: files.length, findings, used };
}

const readSource = (file: string): string => readFileSync(file, "utf8");

/** A package that no reference of the root tsconfig.json reaches is never type checked. */
function checkReferences(
  root: string,
  packages: readonly Package[],
  shown: (path: string) => string,
): Finding[] {
  const path = join(root, "tsconfig.json");
  if (!existsSync(path)) return [];
  const { files, references } = readJson(path);
  // A root with files of its own checks what its "include" says; that is not judged here.
  if (!Array.isArray(files) || files.length > 0) return [];
  const targets = (Array.isArray(references) ? references : []).flatMap((item: unknown) =>
    isRecord(item) && typeof item["path"] === "string" ? [resolve(root, item["path"])] : [],
  );
  const folders = targets.map((target) => (target.endsWith(".json") ? dirname(target) : target));
  return packages
    .filter((found) => !folders.includes(found.folder))
    .map((found) => ({
      kind: "not-type-checked",
      file: "tsconfig.json",
      detail: `no reference reaches ${shown(found.folder)}. Its types are checked by nobody`,
    }));
}

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--root"], ["--json"]);
  const root = readRoot(args.value("--root"));
  const shown = shownFrom(root);
  const { packages: rules, developmentPrograms } = readArchitecture(root);
  const rootManifest = readJson(join(root, "package.json"));
  const packages = workspacePackages(root, rootManifest);
  const all = new Map(packages.map((found) => [found.name, found]));

  const findings = [
    ...checkRules(rules, packages, shown),
    ...checkCatalog(readPackage(root), packages),
    ...checkReferences(root, packages, shown),
  ];
  const programs = new Set(developmentPrograms.map(({ path }) => path));
  const unused = new Set(programs);
  let files = 0;
  for (const found of packages) {
    const rule = rules.find((other) => other.name === found.name);
    if (rule === undefined) continue; // reported as unlisted-package
    findings.push(
      ...checkManifest(found, rule, new Set(all.keys()), `${shown(found.folder)}/package.json`),
    );
    const imports = checkImports(found, rule, all, programs, shown);
    files += imports.files;
    for (const path of imports.used) unused.delete(path);
    findings.push(...imports.findings);
  }
  for (const path of unused)
    findings.push({
      kind: "stale-program",
      file: "architecture.json",
      detail: `"developmentPrograms" names ${path}, which is no file that needs a devDependency. Remove it`,
    });
  if (files === 0 && findings.length === 0)
    throw new InputError("the packages hold no TypeScript file");

  if (args.has("--json"))
    console.log(JSON.stringify({ packages: packages.length, files, findings }, null, 2));
  else {
    console.log(`${packages.length} package(s), ${files} source file(s)`);
    printFindings(findings);
    for (const { path, reason } of developmentPrograms)
      console.log(`development program: ${path} (${reason})`);
    console.log(findings.length === 0 ? "ok: no finding" : `${findings.length} finding(s)`);
  }
  return findings.length === 0 ? 0 : 1;
});
