#!/usr/bin/env bun
/**
 * Checks the packages of a workspace against the edges that
 * `architecture.json` allows. The layer check of the topic quality-gates
 * looks at files inside a package and skips every import of a package; this
 * script looks at the edges between packages.
 *
 *   bun workspace-check.ts [<folder> | --root <folder>] [--json]
 *
 * The packages, catalogs and overrides come from the root package.json, or from
 * pnpm-workspace.yaml when pnpm is in use: "packageManager" names it, or the file
 * stands there without a lockfile of Bun alone. pnpm does not read "workspaces".
 * The root itself is no package of the workspace.
 *
 * It reports, from the manifests:
 *   unlisted-package   a workspace package that architecture.json does not name
 *   stale-package      a package in architecture.json that is not in the workspace
 *   app-used           a package may use an app. Nothing imports a deployable
 *   package-cycle      packages that may use each other, directly or in a ring
 *   forbidden-edge     a dependency on a workspace package that "uses" does not name
 *   stale-use          a name in "uses" that the manifest does not depend on
 *   not-workspace      a workspace package named with a version, not `workspace:`. Not
 *                      reported where `linkWorkspacePackages` of pnpm links it all the same
 *   not-in-catalog     an outside package that two manifests install, not all with
 *                      `catalog:`. A range in peerDependencies is no version and does not count.
 *                      One finding for all of them in a workspace without a catalog
 *   stale-catalog      an entry of a catalog that no manifest and no override uses
 *   external           an outside package that is not in the closed list "external"
 *   no-test-script     a package with source and no `test` script:
 *                      `bun run --filter '*' test` and `pnpm -r test` skip it without a word
 *   not-type-checked   a package that the references of the root tsconfig.json do
 *                      not reach: `bun check` skips it without a word. Not reported in a
 *                      pnpm workspace for a package whose own script runs a type checker
 * and from the source files:
 *   forbidden-edge     an import of a workspace package that "uses" does not name
 *   undeclared-import  an import of a package that the own manifest does not name
 *   dev-only-import    code under src/ that is no test and uses a devDependency at
 *                      run time: a production install does not have it. Not
 *                      reported for an app with a `build` script, whose bundle holds it,
 *                      and not for a file that "developmentPrograms" names. A runtime
 *                      file that imports such a program is reported instead
 *   deep-import        an import of a path that the `exports` of the package do not name
 *   leaves-package     an import of a file outside the package, by a path or an alias
 *   stale-program      an entry of "developmentPrograms" that is no file or needs no
 *                      devDependency
 * An import finding stands once for each package and cause, at the first place,
 * with the number of the imports. Type-only imports count, except for dev-only-import. Tests are *.test.*, *.spec.*
 * and the folders test, tests, e2e, __tests__ and __mocks__. An alias of `imports` in
 * package.json or `paths` in tsconfig.json is followed; one that leads to no file is
 * printed as "not checked". Not seen: a computed path, and folders named dist, build,
 * coverage, out and public outside src/.
 *
 * Exit codes:
 *   0  no finding
 *   1  at least one finding
 *   2  input error (no architecture.json, no workspace, a file that cannot be read, no
 *      source file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { basename, dirname, join, resolve } from "node:path";

import {
  importsOf,
  InputError,
  isRecord,
  isTestFile,
  localFile,
  printFindings,
  printResult,
  readArchitecture,
  readArgs,
  readJson,
  readRoot,
  readWorkspace,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
  type PackageRule,
  type Workspace,
} from "./source.ts";

const USAGE = `Usage: bun workspace-check.ts [<folder> | --root <folder>] [--json]

Checks the dependencies and imports between workspace packages against architecture.json.

  --root <folder>  the root of the workspace, also as <folder> (default: the current folder)
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no finding, 1 findings, 2 input error.`;

/** In the order that decides: what stands in an earlier field is there at run time. */
const FIELDS = [
  "dependencies",
  "optionalDependencies",
  "peerDependencies",
  "devDependencies",
] as const;
type Field = (typeof FIELDS)[number];

interface Package {
  readonly name: string;
  readonly folder: string;
  readonly manifest: Record<string, unknown>;
  readonly dependencies: ReadonlyMap<string, Dependency>;
}

interface Dependency {
  readonly range: string;
  readonly field: Field;
  /** The package itself: `"kit": "workspace:@a/ui@*"` is @a/ui under another name. */
  readonly target: string;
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
  const dependencies = new Map<string, Dependency>();
  for (const field of FIELDS)
    for (const [dependency, range] of stringRecord(manifest[field]))
      if (!dependencies.has(dependency)) {
        const target = /^workspace:(@?[^@]+)@/.exec(range)?.[1] ?? dependency;
        dependencies.set(dependency, { range, field, target });
      }
  return { name, folder, manifest, dependencies };
}

const manifestsOf = (pattern: string): string =>
  `${pattern.replace(/^\.\//, "").replace(/\/+$/, "")}/package.json`;

function workspacePackages(root: string, { patterns, file: source }: Workspace): Package[] {
  const refused = patterns
    .filter((pattern) => pattern.startsWith("!"))
    .map((pattern) => new Bun.Glob(manifestsOf(pattern.slice(1))));
  const folders = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) continue;
    const glob = new Bun.Glob(manifestsOf(pattern));
    for (const file of glob.scanSync({ cwd: root })) {
      const folder = dirname(file).split("\\").join("/");
      // The root holds the workspace. `**` and `.` find it too.
      if (folder === "." || folder.split("/").includes("node_modules")) continue;
      if (!refused.some((other) => other.match(`${folder}/package.json`))) folders.add(folder);
    }
  }
  if (folders.size === 0)
    throw new InputError(`no package matches ${patterns.join(", ")} of ${source}`);
  return [...folders].toSorted().map((folder) => readPackage(join(root, folder)));
}

/** The package name of an import, or undefined for a file, an alias, a builtin and a URL. */
function packageOf(specifier: string): string | undefined {
  // No package can be named `$app`: a framework serves it.
  if (/^[./#$]/.test(specifier) || /^[a-z]+:/.test(specifier)) return undefined;
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? "");
  return name === "bun" || builtinModules.includes(name) ? undefined : name;
}

/** Whether the `exports` of a package name this path. Without `exports` only the entry is public. */
function isExported({ manifest }: Package, subpath: string): boolean {
  const { exports } = manifest;
  if (!isRecord(exports)) return subpath === ".";
  const keys = Object.keys(exports);
  if (!keys.some((key) => key.startsWith("."))) return subpath === ".";
  // As the runtime does: the exact name, else the pattern with the longest start. Null closes a path.
  const pattern = keys
    .filter((key) => {
      const [before = "", after] = key.split("*");
      return after !== undefined && subpath.startsWith(before) && subpath.endsWith(after);
    })
    .toSorted((a, b) => b.indexOf("*") - a.indexOf("*"))[0];
  const key = keys.includes(subpath) ? subpath : pattern;
  return key !== undefined && exports[key] !== null;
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
      if (
        found !== undefined &&
        ![...found.dependencies.values()].some(({ target }) => target === use)
      )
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
  { hasSource, linksRanges }: { readonly hasSource: boolean; readonly linksRanges: boolean },
): Finding[] {
  const findings: Finding[] = [];
  for (const [dependency, { range, field, target }] of found.dependencies) {
    if (names.has(target)) {
      if (!rule.uses.includes(target))
        findings.push({
          kind: "forbidden-edge",
          file,
          detail: `${found.name} depends on ${target}, which its "uses" does not name`,
        });
      if (!linksRanges && !range.startsWith("workspace:"))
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
  if (hasSource && (!isRecord(scripts) || typeof scripts["test"] !== "string"))
    findings.push({
      kind: "no-test-script",
      file,
      detail: `${found.name} has no "test" script, so a run over all packages skips it`,
    });
  return findings;
}

/** `a@1>b@>=2` of pnpm is b@>=2: a `>` after a space or an `@` belongs to a range. */
const lastOf = (name: string): string => /^(?:.*?[^ |@]>)*(.*)$/.exec(name)?.[1] ?? name;

/** The names of `overrides` and `resolutions`: `"a>b": "catalog:"` and `{ "a": { "b": "catalog:" } }` are b. */
const overridden = (value: unknown, name = ""): [string, string][] =>
  isRecord(value)
    ? Object.entries(value).flatMap(([key, inner]) => overridden(inner, key === "." ? name : key))
    : [[/(?:^|\/)((?:@[^/@]+\/)?[^/@]+)(?:@.*)?$/.exec(lastOf(name))?.[1] ?? name, String(value)]];

function checkCatalog(
  root: Record<string, unknown>,
  { file, catalogs, overrides }: Workspace,
  packages: readonly Package[],
): Finding[] {
  const names = new Set(packages.map((found) => found.name));
  const ranges = new Map<string, string[]>();
  const add = (name: string, range: string): void => {
    ranges.set(name, [...(ranges.get(name) ?? []), range]);
  };
  const findings: Finding[] = [];
  for (const manifest of [root, ...packages.map((found) => found.manifest)]) {
    const installed = new Map(
      FIELDS.filter((field) => field !== "peerDependencies").flatMap((field) =>
        stringRecord(manifest[field]),
      ),
    );
    for (const [name, range] of installed) if (!names.has(name)) add(name, range);
  }
  const several = [...ranges]
    .filter(([, list]) => list.length > 1 && !list.every((range) => range.startsWith("catalog:")))
    .map(([name, list]) => ({ name, times: list.length, versions: [...new Set(list)] }));
  if (catalogs.size === 0 && several.length > 1) {
    const differing = several
      .filter(({ versions }) => versions.length > 1)
      .map(({ name, versions }) => `${name} (${versions.join(", ")})`);
    findings.push({
      kind: "not-in-catalog",
      file,
      detail: `there is no catalog, and ${several.length} packages are named by several manifests. Not the same version: ${differing.join(", ") || "none"}`,
    });
  } else
    for (const { name, times, versions } of several)
      findings.push({
        kind: "not-in-catalog",
        file,
        detail: `${name} is named ${times} times (${versions.join(", ")}). Give it one version in the catalog`,
      });
  for (const { manifest } of packages)
    for (const [name, range] of stringRecord(manifest["peerDependencies"])) add(name, range);
  for (const value of overrides.filter(isRecord))
    for (const [name, range] of overridden(value)) add(name, range);
  for (const [catalog, entries] of catalogs)
    for (const [name] of stringRecord(entries))
      if (
        !ranges.get(name)?.some((range) => range.replace(/:default$/, ":") === `catalog:${catalog}`)
      )
        findings.push({
          kind: "stale-catalog",
          file,
          detail: `no manifest takes ${name} from the catalog${catalog === "" ? "" : ` "${catalog}"`}. Remove the entry`,
        });
  return findings;
}

interface ImportFinding extends Finding {
  /** What the finding is about, when it is not its detail. */
  readonly about?: string;
}

/** One finding for each cause: a dependency that is not declared is one line to add, not 200. */
function once(findings: readonly ImportFinding[]): Finding[] {
  const groups = Map.groupBy(findings, ({ kind, about, detail }) => `${kind}\n${about ?? detail}`);
  return [...groups.values()].flatMap(([first, ...more]) => {
    if (first === undefined) return [];
    const { about: _about, ...finding } = first;
    const detail = `${first.detail}${more.length === 0 ? "" : ` (${more.length + 1} such imports)`}`;
    return [{ ...finding, detail }];
  });
}

function checkImports(
  found: Package,
  rule: PackageRule,
  all: ReadonlyMap<string, Package>,
  programs: ReadonlySet<string>,
  shown: (path: string) => string,
): {
  readonly files: number;
  readonly findings: Finding[];
  readonly used: readonly string[];
  readonly notChecked: readonly string[];
} {
  const used: string[] = [];
  const notChecked: string[] = [];
  const findings: ImportFinding[] = [];
  const { scripts } = found.manifest;
  const isBundled = rule.kind === "app" && isRecord(scripts) && "build" in scripts;
  const files = sourceFiles(found.folder);
  for (const file of files) {
    const isProgram = programs.has(shown(file));
    const isRuntime = shown(file).startsWith(`${rule.path}/src/`) && !isTestFile(shown(file));
    for (const { specifier, line, typeOnly } of importsOf(readFileSync(file, "utf8"), file)) {
      const at = { file: shown(file), line };
      const name = packageOf(specifier);
      const declared = found.dependencies.get(name ?? "");
      const target = all.get(declared?.target ?? name ?? "");
      const isOwn = name === found.name;
      const local =
        declared === undefined && (target === undefined || isOwn)
          ? localFile(file, specifier)
          : undefined;
      if (local === null && !specifier.startsWith(".")) {
        notChecked.push(`${at.file}:${line} "${specifier}" is an alias that leads to no file`);
        continue;
      }
      if (local !== undefined) {
        const path = local ?? resolve(dirname(file), specifier);
        if (!path.startsWith(`${found.folder}/`))
          findings.push({
            kind: "leaves-package",
            ...at,
            about:
              [...all.values()].find(({ folder }) => path.startsWith(`${folder}/`))?.name ??
              dirname(path),
            detail: `"${specifier}" is a file outside ${found.name}. Import a package`,
          });
        if (isRuntime && !isProgram && !typeOnly && programs.has(shown(path)))
          findings.push({
            kind: "dev-only-import",
            ...at,
            detail: `"${specifier}" is a development program and is needed at run time`,
          });
        continue;
      }
      if (name === undefined) continue;
      if (target !== undefined && !isOwn && !rule.uses.includes(target.name))
        findings.push({
          kind: "forbidden-edge",
          ...at,
          detail: `${found.name} imports ${target.name}, which its "uses" does not name`,
        });
      const isOpen = isOwn && found.manifest["exports"] === undefined;
      if (
        target !== undefined &&
        !isOpen &&
        !isExported(target, `.${specifier.slice(name.length)}`)
      )
        findings.push({
          kind: "deep-import",
          ...at,
          detail: `"${specifier}" is not in the "exports" of ${target.name}`,
        });
      if (isOwn) continue;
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
  return { files: files.length, findings: once(findings), used, notChecked };
}

/** Whether a script of the package names a type checker: `pnpm -r` then runs it. */
const runsTypeCheck = ({ scripts }: Record<string, unknown>): boolean =>
  stringRecord(scripts).some(([, body]) =>
    /(?<![\w-])(?:tsc|tsgo|tsrs|vue-tsc)(?![\w-])/.test(body),
  );

/** A package that no reference of the root tsconfig.json reaches is never type checked. */
function checkReferences(
  root: string,
  packages: readonly Package[],
  isPnpm: boolean,
  shown: (path: string) => string,
): Finding[] {
  const path = join(root, "tsconfig.json");
  if (!existsSync(path)) return [];
  const { files } = readJson(path);
  // A root with files of its own checks what its "include" says; that is not judged here.
  if (!Array.isArray(files) || files.length > 0) return [];
  const configs = new Set([path]);
  // The set grows while it is read: a reference leads to the references of that file.
  for (const config of configs) {
    const { references } = existsSync(config) ? readJson(config) : {};
    for (const item of Array.isArray(references) ? references : []) {
      const target = isRecord(item) && typeof item["path"] === "string" ? item["path"] : ".";
      configs.add(
        resolve(dirname(config), target.endsWith(".json") ? target : join(target, basename(path))),
      );
    }
  }
  const folders = [...configs].map((config) => dirname(config));
  return packages
    .filter((found) => !folders.includes(found.folder) && sourceFiles(found.folder).length > 0)
    .filter(({ manifest }) => !(isPnpm && runsTypeCheck(manifest)))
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
  const workspace = readWorkspace(root);
  const { linksRanges } = workspace;
  const packages = workspacePackages(root, workspace);
  const all = new Map(packages.map((found) => [found.name, found]));

  const findings = [
    ...checkRules(rules, packages, shown),
    ...checkCatalog(rootManifest, workspace, packages),
    ...checkReferences(root, packages, workspace.file === "pnpm-workspace.yaml", shown),
  ];
  const programs = new Set(developmentPrograms.map(({ path }) => path));
  const unused = new Set(programs);
  const notChecked: string[] = [];
  let files = 0;
  for (const found of packages) {
    const rule = rules.find((other) => other.name === found.name);
    if (rule === undefined) continue; // reported as unlisted-package
    const imports = checkImports(found, rule, all, programs, shown);
    const file = `${shown(found.folder)}/package.json`;
    const options = { hasSource: imports.files > 0, linksRanges };
    findings.push(...checkManifest(found, rule, new Set(all.keys()), file, options));
    files += imports.files;
    for (const path of imports.used) unused.delete(path);
    findings.push(...imports.findings);
    notChecked.push(...imports.notChecked);
  }
  for (const path of unused)
    findings.push({
      kind: "stale-program",
      file: "architecture.json",
      detail: `"developmentPrograms" names ${path}, which is no file that needs a devDependency. Remove it`,
    });
  if (files === 0 && findings.length === 0)
    throw new InputError("the packages hold no source file");

  if (args.has("--json"))
    console.log(
      JSON.stringify({ packages: packages.length, files, findings, notChecked }, null, 2),
    );
  else {
    console.log(`${packages.length} package(s), ${files} source file(s)`);
    printFindings(findings);
    for (const { path, reason } of developmentPrograms)
      console.log(`development program: ${path} (${reason})`);
    printResult(findings, notChecked);
  }
  return findings.length === 0 ? 0 : 1;
});
