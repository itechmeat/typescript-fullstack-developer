/**
 * Laws of the scripts that find the packages of a workspace, in a workspace of pnpm:
 * scripts/architecture/workspace-check.ts and scripts/lint-format/lint-setup-audit.ts.
 *
 *   P1  packages, catalogs and overrides come from pnpm-workspace.yaml when pnpm is in use
 *   P2  a rule that holds for Bun only is silent there
 *   P3  beside Bun the file is a leftover and is not read; a file that cannot be read is exit 2
 *
 *   SKILL_ROOT=<skill> bun test tests/cases-pnpm.test.ts
 */

import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
type Files = Readonly<Record<string, string>>;

const scratch = mkdtempSync(join(tmpdir(), "cases-pnpm-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function run(script: string, files: Files) {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const path = join(SKILL, "scripts", script);
  const ran = spawnSync(process.execPath, [path, "--root", root], { encoding: "utf8" });
  const kinds = [...ran.stdout.matchAll(/^([a-z]+(?:-[a-z]+)*) +\S+ {2}/gm)].map(
    ([, kind]) => kind,
  );
  return { code: ran.status, kinds, out: ran.stdout, err: ran.stderr };
}
const workspace = (files: Files) => run("architecture/workspace-check.ts", files);
const setup = (files: Files) => run("lint-format/lint-setup-audit.ts", files);

const json = JSON.stringify;
const SETTINGS = "pnpm-workspace.yaml";
const member = (name: string, rest: object = {}): Files => ({
  [`packages/${name}/package.json`]: json({ name, scripts: { test: "vitest" }, ...rest }),
  [`packages/${name}/src/index.ts`]: `export const ${name} = 1;\n`,
});
const listed = (...uses: readonly string[]): Files => ({
  "architecture.json": json({
    packages: {
      a: { path: "packages/a", kind: "shared", uses },
      b: { path: "packages/b", kind: "shared", uses: [] },
    },
  }),
});
const manifest = (more: object): Files => ({ "package.json": json({ private: true, ...more }) });
const PACKAGES: Files = { ...listed(), ...manifest({}), ...member("a"), ...member("b") };
/** A workspace of pnpm: package.json names no packages. */
const pnpm = (settings: string, files: Files = {}): Files => ({
  ...PACKAGES,
  [SETTINGS]: `packages: ["!packages/old", "./packages/**", "."]\n${settings}`,
  "packages/old/package.json": "{}",
  ...files,
});
const takes = (range: string): Files => member("a", { dependencies: { ms: range } });
const PLAIN = { ...listed("b"), ...member("a", { dependencies: { b: "1.0.0" } }) };
const TYPES = {
  "tsconfig.json": `{ "files": [], "references": [{ "path": "packages/b" }] }`,
  ...member("a", { scripts: { test: "vitest", types: "tsc --noEmit" } }),
};
const TWO = { ...takes("1.0.0"), ...member("b", { dependencies: { ms: "2.0.0" } }) };
const RANGE = `overrides: { "x@>=1>ms@>=1 <2": "catalog:" }`;
const OLD_OVERRIDE = manifest({ pnpm: { overrides: { ms: "catalog:" } } });
const BUN = { workspaces: { packages: ["packages/*"], catalog: { zod: "1.0.0" } } };
const LEFTOVER = { ...PACKAGES, [SETTINGS]: "packages: [nothing/*]\n" };

test.each<[what: string, kind: string, files: Files]>([
  ["packages and negated globs", "", pnpm("")],
  ["an unused entry", "stale-catalog", pnpm("catalog: { ms: 1.0.0 }")],
  [
    "the default catalog by name",
    "",
    pnpm("catalogs: { default: { ms: '1' } }", takes("catalog:")),
  ],
  ["a named catalog", "", pnpm("catalogs: { x: { ms: '1' } }", takes("catalog:x"))],
  ["an override with ranges", "", pnpm(`catalog: { ms: "1" }\n${RANGE}`)],
  ["an override in package.json", "", pnpm(`catalog: { ms: "1" }`, OLD_OVERRIDE)],
  ["a catalog of package.json is not read", "", pnpm("", manifest({ catalog: { ms: "1" } }))],
  ["two versions", "not-in-catalog", pnpm("catalog: {}", TWO)],
  ["a plain range", "not-workspace", pnpm("", PLAIN)],
  ["P2: a plain range that pnpm links", "", pnpm("linkWorkspacePackages: true", PLAIN)],
  ["P2: a package that checks its types itself", "", pnpm("", TYPES)],
  [
    "P2: the same under Bun",
    "not-type-checked",
    { ...PACKAGES, ...manifest({ workspaces: ["packages/*"] }), ...TYPES },
  ],
  ["P3: a lockfile of Bun", "stale-catalog", { ...LEFTOVER, ...manifest(BUN), "bun.lock": "" }],
  [
    "P3: Bun as packageManager",
    "stale-catalog",
    { ...LEFTOVER, ...manifest({ ...BUN, packageManager: "bun@1.5.0" }) },
  ],
])("P1: workspace-check, %s: %j", (_what, kind, files) => {
  const ran = workspace(files);
  expect([ran.kinds.join(), ran.code, ran.err]).toEqual([kind, kind === "" ? 0 : 1, ""]);
});

test("P1: without a catalog the packages that need one are one finding", () => {
  const twice = (zod: string): object => ({ dependencies: { ms: "1.0.0", zod } });
  const ran = workspace(
    pnpm("", { ...member("a", twice("1.0.0")), ...member("b", twice("2.0.0")) }),
  );
  expect(ran.kinds).toEqual(["not-in-catalog"]);
  expect(ran.out).toContain("2 packages are named by several manifests");
  expect(ran.out).toContain("Not the same version: zod (1.0.0, 2.0.0)");
});

test("P3: a file that cannot be read or names no packages is exit 2", () => {
  for (const text of ["packages: [", "- a\n", "packages: []\n"]) {
    const ran = workspace(pnpm("", { [SETTINGS]: text }));
    expect([ran.code, ran.err.includes(SETTINGS)]).toEqual([2, true]);
  }
  expect(setup(pnpm("", { [SETTINGS]: "packages: [" })).code).toBe(2);
});

test("P1: lint-setup-audit reads the packages and the catalog, and knows the names Bun takes", () => {
  const eslint = { devDependencies: { eslint: "9.0.0" } };
  const files = {
    ...pnpm("catalog: { oxlint: ^1.0.0 }", member("a", eslint)),
    ...member("old", eslint),
    ...manifest({ scripts: { lint: "oxlint" }, devDependencies: { oxlint: "catalog:" } }),
  };
  const ran = setup(files);
  expect(ran.out).toContain('oxlint is "^1.0.0"');
  expect(ran.out).toContain("packages/a/package.json: eslint is still a dependency");
  expect(ran.out).not.toMatch(/packages\/old|script-name/);
  const bun = setup({ ...files, "bun.lock": "" }).out;
  expect(bun).toContain('script "lint": Bun 1.5 runs it');
  expect(bun).not.toMatch(/eslint|\^1\.0\.0/);
});
