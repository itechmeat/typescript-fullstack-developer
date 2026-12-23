/**
 * Laws of the scripts of the topic `architecture`: violations as projects write
 * them, and correct code that looks like them.
 *   S1  slice-graph: how an import is written, and the code around it, do not matter
 *   S2  workspace-check: aliases, catalogs, exports and references as the tools read them
 *   S3  decision-check: a check counts when the gate runs it and hears it fail
 *   S4  duplicate-exports: names do not matter, keys of a result do
 *   S5  an input that cannot be read or written is exit 2 with a message
 * Run it as tests/architecture-scripts.test.ts says.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const json = (value: object): string => JSON.stringify(value);
type Files = Readonly<Record<string, string>>;
/** What the case shows, the only kind of finding ("" for none), and the files that differ. */
type Case = readonly [what: string, kind: string, files: Files];

let scratch = "";
beforeAll(() => void (scratch = mkdtempSync(join(process.cwd(), ".cases-architecture-"))));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function write(dir: string, files: Files): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}
const project = (files: Files): string => write(mkdtempSync(join(scratch, "p-")), files);
function run(name: string, args: readonly string[]) {
  const file = join(SKILL, "scripts/architecture", `${name}.ts`);
  const { status, stdout, stderr } = spawnSync("bun", [file, ...args], { encoding: "utf8" });
  // The line of a finding begins with its kind and a run of spaces.
  const kinds = [...stdout.matchAll(/^([a-z]+(?:-[a-z]+)*) +\S+ {2}/gm)].map(([, kind]) => kind);
  return { code: status, kind: [...new Set(kinds)].join(), out: stdout, err: stderr };
}
function check(name: string, kind: string, files: Files, ...args: readonly string[]): string {
  const { out, ...ran } = run(name, ["--root", project(files), ...args]);
  expect([ran.kind, ran.code]).toEqual([kind, kind === "" ? 0 : 1]);
  return out;
}
// --- S1 slice-graph -----------------------------------------------------------
const API = { path: "apps/api", kind: "app", uses: [] };
const FEATURES = "apps/api/src/features";
const slices = (...uses: readonly string[]): string =>
  json({
    packages: { "@a/api": API },
    slices: [{ root: FEATURES, uses: Object.fromEntries(uses.map((name) => [name, []])) }],
  });
const ANY = "./src/features/*";
const ALIASES = { "#when/*": { dev: ANY, default: ANY }, "#end/*": [`${ANY}.ts`] };
const SLICES: Files = {
  "architecture.json": slices("a", "b"),
  "apps/api/package.json": json({ name: "@a/api", imports: { ...ALIASES, "#db": "postgres" } }),
  "apps/api/tsconfig.json": `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }`,
  "apps/api/tsconfig.app.json": `{ "extends": "./base.json" }`,
  "apps/api/base.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } } // aliases`,
  [`${FEATURES}/b/index.ts`]: "export const b = 1;\n",
};
const LAZY = `export const L = () => import("../b/index.ts");\n`;
const EDGE = "undeclared-use";
const SOURCES: readonly (readonly [textInSliceA: string, kind: string, name?: string])[] = [
  [`export const E = () => <p>Don't stop</p>;\n${LAZY}`, EDGE],
  [`export const E = () => <A b="it's">a \` b /* {d ? <i>"</i> : null}</A>;\n${LAZY}`, EDGE],
  [`export const E = () => <S<T> a={1}>it's</S>;\n${LAZY}`, EDGE],
  [`export const id = <T,>(x: T) => x;\nexport type F = <T>(x: T) => T; // '\n${LAZY}`, EDGE],
  [`export const f = (s: string) => {\n  if (s) /'/.test(s);\n};\n${LAZY}`, EDGE, "x.ts"],
  [
    `export const f = (i: number) => i++ / 2; ${LAZY.trimEnd()} export const h = 1 / 2;`,
    EDGE,
    "x.ts",
  ],
  [`export const f = (n: any) => n! / 2; ${LAZY.trimEnd()} export const h = 1 / 2;`, EDGE, "x.ts"],
  ["export const L = () => import(`../b/index.ts`);\n", EDGE],
  [`export const L = () => import("../b/index.ts", { with: {} });\n`, EDGE],
  [`import W from "../b/index.ts?worker";\n`, EDGE],
  [`import { "b-c" as b } from "../b/index.ts";\n`, EDGE, "x.js"],
  [`export * from "../../b/index.ts";\n`, EDGE, "build/x.ts"],
  [`import { b } from "@/features/b";\n`, EDGE],
  [`import { b } from "#when/b/index.ts";\n`, EDGE],
  [`import { b } from "#end/b/index";\n`, EDGE],
  [`export const E = () => <p>take it from "../b/index.ts"</p>;\n`, ""],
  [`export const E = () => <p>\n  import b from "../b/index.ts"\n</p>;\n`, ""],
  [`import { b } from "../../b/index.ts";\n`, "", "__tests__/law.ts"],
  [`import pg from "#db";\nexport const half = (a: number) => (a) / 2; // it's / 2\n`, ""],
];
test.each(SOURCES)("S1: %j is %j", (text, kind, name = "x.tsx") => {
  const out = check("slice-graph", kind, { ...SLICES, [`${FEATURES}/a/${name}`]: text });
  expect(out).not.toContain("not checked");
});
test("S1: a slice may be named like a folder of tests or of output", () => {
  const names = ["a", "tests", "coverage"];
  const files = Object.fromEntries(names.map((name) => [`${FEATURES}/${name}/x.ts`, LAZY]));
  const all = { ...SLICES, "architecture.json": slices("b", ...names), ...files };
  expect(check("slice-graph", EDGE, all)).toContain("3 edge(s)");
});
test("S1: what cannot be judged is printed, and is no finding", () => {
  const second = `$&{"root":"apps/api/src/m","uses":{"m":[]}},`;
  const out = check("slice-graph", "", {
    ...SLICES,
    "architecture.json": slices("a", "b").replace(`"slices":[`, second),
    [`${FEATURES}/a/x.ts`]: `import { q } from "~/q.ts";\n`,
    "apps/api/src/m/m/index.ts": `export { b } from "../../features/b/index.ts";\n`,
  });
  expect(out).toContain("not checked: apps/api/src/m/m uses apps/api/src/features/b");
  expect(out).toContain("ok: no finding, 2 import(s) not checked");
});
// --- S2 workspace-check -------------------------------------------------------
const UI = { path: "packages/ui", kind: "shared", uses: [] };
const developmentPrograms = [{ path: "apps/api/src/seed.ts", reason: "Fills a database." }];
const rules = (...uses: readonly string[]): string =>
  json({ packages: { "@a/api": { ...API, uses }, "@a/ui": UI }, developmentPrograms });
const packages = ["apps/*", "packages/*"];
const root = (rest: object = {}, more: object = {}): Files => ({
  "package.json": json({ name: "a", workspaces: { packages, ...rest }, ...more }),
});
const named = (name: string, rest: object): string =>
  json({ name, scripts: { test: "bun test" }, ...rest });
const api = (dependencies: object = {}, pad = "1.0.0"): Files => {
  const rest = { dependencies, devDependencies: { "left-pad": pad } };
  return at("package.json", named("@a/api", { imports: { "#app/*": "./src/*" }, ...rest }));
};
const config = (rest: object): Files => at("tsconfig.json", json(rest));
const alias = (name: string, path: string): Files =>
  config({ compilerOptions: { paths: { [name]: [path] } } });
const ui = (rest: object, index = "export const u = 1;\n"): Files => ({
  "packages/ui/package.json": named("@a/ui", rest),
  "packages/ui/src/index.ts": index,
});
const at = (name: string, text: string): Files => ({ [`apps/api/${name}`]: text });
const x = (text: string): Files => at("src/x.ts", text);
const PACKAGES: Files = {
  "architecture.json": rules(),
  "tsconfig.json": `{ "files": [], "references": [{ "path": "./apps/api" }, { "path": "packages/ui" }] }`,
  "apps/api/src/seed.ts": `import pad from "left-pad";\nexport const s = pad;\n`,
};
const MANIFESTS: Files = { ...root(), ...alias("@/*", "./src/*"), ...api(), ...ui({}) };
const MS = `import ms from "ms";\n`;
const ONE = { "tsconfig.json": `{ "files": [], "references": [{ "path": "./apps/api" }] }` };
const CHAIN = { ...ONE, ...config({ references: [{ path: "../../packages/ui" }] }) };
const OUT = { ...alias("@ui", "../../packages/ui/src/index.ts"), ...x(`export * from "@ui";\n`) };
const OWN = ui({ exports: { ".": "./x.ts" } }, `export * from "@a/ui/y";\n`);
const REACT = { peerDependencies: { react: ">=18" }, devDependencies: { react: "19.3.1" } };
const CLOSED = { exports: { ".": "./src/index.ts", "./*": "./src/*.ts", "./internal/*": null } };
const USES = { "architecture.json": rules("@a/ui"), ...api({ "@a/ui": "workspace:*" }) };
const TO_UI = { ...USES, ...ui(CLOSED) };
const onUi = (from: string): Files => ({
  ...TO_UI,
  ...x(`export * from "${from}";
`),
});
const CATALOGS = root({ catalogs: { old: { "left-pad": "1" } } });
const OVERRIDE = root({ catalog: { ms: "2" } }, { overrides: { "debug>ms": "catalog:" } });
const SETTINGS: Files = {
  "architecture.json": json({
    packages: { "@a/api": API, "@a/ui": UI, "@a/cfg": { ...UI, path: "packages/cfg" } },
    developmentPrograms,
  }),
  "packages/cfg/package.json": json({ name: "@a/cfg" }),
};
const WORKSPACES: readonly Case[] = [
  ["a chain of references reaches each package", "", CHAIN],
  ["a package without a reference", "not-type-checked", ONE],
  ["a program through #", "dev-only-import", x(`export { s } from "#app/seed.ts";\n`)],
  ["import type from", "dev-only-import", x(`import type from "left-pad";\nexport { type };\n`)],
  ["import(x).T", "", x(`export type P = import("left-pad").P | typeof import("left-pad");\n`)],
  ["import(x).then", "dev-only-import", x(`export const p = import("left-pad").then(String);\n`)],
  ["a JavaScript file", "undeclared-import", at("src/y.js", MS)],
  ["a folder src/build", "undeclared-import", at("src/build/y.ts", MS)],
  ["compiled output", "", { ...at("dist/y.js", MS), ...at("src/seed.js", MS) }],
  ["__tests__", "", at("src/__tests__/y.ts", `import pad from "left-pad";\n`)],
  ["an alias out of the package", "leaves-package", OUT],
  ["another name of a package", "forbidden-edge", api({ kit: "workspace:@a/ui@*" })],
  ["a peer that is installed for tests", "", ui(REACT, `export { memo } from "react";\n`)],
  ["a peer range", "", { ...ui({ peerDependencies: { hono: ">=5" } }), ...api({ hono: "5.0.5" }) }],
  ["two versions", "not-in-catalog", ui({ devDependencies: { "left-pad": "1.1.0" } })],
  ["an unused named catalog", "stale-catalog", CATALOGS],
  ["a named catalog", "", { ...CATALOGS, ...api({}, "catalog:old") }],
  ["a catalog that an override uses", "", OVERRIDE],
  ["a closed path", "deep-import", onUi("@a/ui/internal/a")],
  ["an open path", "", onUi("@a/ui/a")],
  ["a closed path of its own", "deep-import", OWN],
  ["a module that a framework serves", "", x(`import { page } from "$app/state";\n`)],
  ["a package without source", "", SETTINGS],
];
test.each(WORKSPACES)("S2: %s: %j", (_what, kind, files) => {
  check("workspace-check", kind, { ...PACKAGES, ...MANIFESTS, ...files });
});
test("S2: a dependency that is not declared is one finding with the number of its imports", () => {
  const files = { ...PACKAGES, ...MANIFESTS, ...x(MS + MS), ...at("src/y.ts", MS) };
  const out = check("workspace-check", "undeclared-import", files);
  expect(out).toContain("does not name ms (3 such imports)");
  expect(out).toContain("1 finding(s)");
});
// --- S3 decision-check --------------------------------------------------------
const record = (head: string, end = "## Consequences\n\n- Y.\n"): string =>
  `---\ndate: 2026-01-02\n${head}\n---\n\n# T\n\n## Context\n\nA.\n\n## Decision\n\nB.\n\n${end}`;
const scripts = (verify: string, more: object = {}): Files => ({
  "package.json": json({ name: "x", scripts: { verify, lint: "oxlint", "x:a": "a", ...more } }),
});
const RECORDS = "docs/decisions";
const FIRST = "docs/decisions/0001-first.md";
const first = (head: string, end?: string): Files => ({ [FIRST]: record(head, end) });
const second = (head: string): Files => ({ [`${RECORDS}/0002-second.md`]: record(head) });
const ACCEPTED = "status: accepted\ncheck: ";
const DECISIONS: Files = {
  "architecture.json": json({ packages: { "@a/api": API }, decisions: RECORDS }),
  ...scripts("bun run lint"),
  ...first(`${ACCEPTED}bun run lint`),
};
const RULE = first(`${ACCEPTED}lint node/no-process-env`);
const lint = (oxlintrc: object): Files => ({ ".oxlintrc.json": json(oxlintrc), ...RULE });
const ENV = { "node/no-process-env": "deny" };
const PART = { plugins: ["node"], overrides: [{ files: ["src/**"], rules: ENV }] };
const ITSELF = "status: superseded\nsuperseded-by: 0001\nsupersedes: 0001";
const HIDDEN = record(`${ACCEPTED}bun run lint`).replace("# T", "<!--\n# T\n-->");
const OLD = first("status: superseded\nsuperseded-by: 0002");
const FENCE = "```md\n## Consequences\n\nC.\n```\n";
const YAML = `\uFEFF${record("status: 'accepted' # by the owner\ncheck:\n  - bun run lint\n  - package.json")}`;
const GATES: readonly Case[] = [
  ["a script in a comment", "unwired-check", scripts("bun test # && bun run lint")],
  ["a script that is printed", "unwired-check", scripts("echo 'no bun run lint'")],
  ["the script of another folder", "unwired-check", scripts("cd apps/api && bun run lint")],
  ["a failure nobody hears", "unwired-check", scripts("bun run lint || true")],
  ["a failure with a message", "", scripts("bun run lint || exit 1")],
  ["back in the root", "", scripts("(cd apps/api && bun test) && bun run lint")],
  ["a pre script", "", scripts("oxfmt --check", { preverify: "bun run lint" })],
  ["quotes, and bun without run", "", scripts(`concurrently "bun lint" "bun test"`)],
  ["a pattern", "", { ...scripts("run-s 'x:*'"), ...first(`${ACCEPTED}bun run x:a`) }],
  ["a heading in a code block", "no-section", first(`${ACCEPTED}bun run lint`, FENCE)],
  ["a heading in a comment", "no-title", { [FIRST]: HIDDEN }],
  [
    "replaced by a refusal",
    "broken-link",
    { ...OLD, ...second("status: rejected\nsupersedes: 0001") },
  ],
  ["replaced by itself", "broken-link", first(ITSELF)],
  ["a rule without its plugin", "missing-check", lint({ rules: ENV })],
  ["a rule of an override", "", lint(PART)],
  ["a folder", "missing-check", first(`${ACCEPTED}docs`)],
  ["a file outside", "missing-check", first(`${ACCEPTED}../../../../package.json`)],
  ["quotes, a comment, a list, a mark", "", { [FIRST]: YAML }],
];
test.each(GATES)("S3: %s: %j", (_what, kind, files) => {
  check("decision-check", kind, { ...DECISIONS, ...files });
});
test("S3: --base compares with the commit HEAD left, also when the folder moved", () => {
  const dir = project(DECISIONS);
  const git = (...args: readonly string[]): void => {
    const who = "-c user.name=t -c user.email=t@example.invalid -c commit.gpgsign=false";
    expect(spawnSync("git", [...who.split(" "), ...args], { cwd: dir }).status).toBe(0);
  };
  git("init", "-qb", "main");
  git("add", ".");
  git("commit", "-qm", "one");
  write(dir, second(`${ACCEPTED}bun run lint`));
  git("add", ".");
  git("commit", "-qm", "two");
  git("checkout", "-qb", "feature", "HEAD~1");
  const base = ["--root", dir, "--base", "main"];
  expect(run("decision-check", base).code).toBe(0);
  renameSync(join(dir, RECORDS), join(dir, "docs/adr"));
  write(dir, {
    "architecture.json": DECISIONS["architecture.json"]?.replace(RECORDS, "docs/adr") ?? "",
    "docs/adr/0001-first.md": record(`${ACCEPTED}bun run lint`, "## Consequences\n\n- Z.\n"),
  });
  expect(run("decision-check", base)).toMatchObject({ code: 1, kind: "rewritten" });
});
// --- S4 duplicate-exports -----------------------------------------------------
const LONG = `"a text that is long enough to be compared by the script"`;
const of = (text: string, name: string, value: string): string =>
  text.replace("NAME", name).replaceAll("X", value);
const PAIR = `export const NAME = (p: string) => {\n  const [X] = p.split("-");\n  return X.trim() + ${LONG};\n};\n`;
const GENERIC = `export function NAME<X>(...all: X[]): X[] {\n  return all.filter((a) => a !== ${LONG});\n}\n`;
const BOX = `export const NAME = (X: number) => {\n  return { X, unit: ${LONG} };\n};\n`;
const CALL = `export const NAME = (signal: AbortSignal) => load(X, { signal, why: ${LONG} });\n`;
const SHOW = `export const NAME = (X: string) => <p title="a">Hello {X}, ${LONG.slice(1, -1)}</p>;\n`;
const ANONYMOUS = `export default function (a: number): string {\n  return a + ${LONG};\n}\n`;
const listed = (value: number): string => `const limit = ${value};\nexport { limit };\n`;
const OVERLOADS = `export function f(a: 1): 1;\nexport function f(a: 2): 2;\nexport function f(a: 1 | 2) {\n  return a;\n}\n`;
const ICON = `const Svg = "PATH";\nexport const Icon = (p: object) => draw(Svg, p, ${LONG});\n`;
const ROUTE = `export const Route = createFileRoute("/PATH")({ component: Page });\n`;
const COPIES: readonly (readonly [what: string, kind: string, one: string, two: string])[] = [
  ["names of an array pattern", "same-body", of(PAIR, "f", "open"), of(PAIR, "g", "shown")],
  ["type parameters", "same-body", of(GENERIC, "f", "T"), of(GENERIC, "g", "Item")],
  ["default exports", "same-body", ANONYMOUS, ANONYMOUS],
  ["a value between tags", "same-body", of(SHOW, "F", "name"), of(SHOW, "G", "label")],
  ["names exported by a list", "same-name", listed(5), listed(6)],
  ["keys of a result", "", of(BOX, "f", "width"), of(BOX, "g", "height")],
  ["constants of the module", "", of(CALL, "f", "USERS"), of(CALL, "g", "ORDERS")],
  ["overloads", "", OVERLOADS, ""],
  ["another value of the file", "same-name", ICON, ICON.replace("PATH", "M1")],
  ["the same value of the file", "same-body", ICON, ICON],
  ["routes", "", ROUTE, ROUTE.replace("PATH", "a")],
  ["generated files", "", `// @generated\n${ANONYMOUS}`, ANONYMOUS],
];
test.each(COPIES)("S4: %s: %j", (_what, kind, one, two) => {
  const files = { ...SLICES, "apps/api/src/one.tsx": one, "apps/api/src/two.tsx": two };
  check("duplicate-exports", kind, files, "--strict");
});
test("S4: a generated file does not stop the gate", () => {
  const many = Array.from({ length: 8000 }, (_, n) => of(CALL, `f${n}`, `P${n}`)).join("");
  check("duplicate-exports", "", { "architecture.json": slices("a"), "apps/api/src/x.ts": many });
}, 5000);
// --- S5 broken input ----------------------------------------------------------
test("S5: a link to nothing and a link to its own folder do not stop the scan", () => {
  const dir = project({ ...SLICES, [`${FEATURES}/a/x.ts`]: LAZY });
  symlinkSync("nowhere.ts", join(dir, FEATURES, "a/dead.ts"));
  symlinkSync(".", join(dir, FEATURES, "a/loop"));
  const { code, kind, err } = run("slice-graph", ["--root", dir]);
  expect([code, kind, err.includes("not read")]).toEqual([1, EDGE, true]);
});
test("S5: a record or a target that is a link to nothing is an input error", () => {
  const dir = project(DECISIONS);
  symlinkSync("nowhere.md", join(dir, RECORDS, "0009-dead.md"));
  symlinkSync("nowhere", join(dir, "out"));
  const refused = [
    run("decision-check", ["--root", dir]),
    run("scaffold", ["--out", `${dir}/out`]),
  ];
  for (const ran of refused) expect(ran.err.startsWith("input error") && ran.code).toBe(2);
});
