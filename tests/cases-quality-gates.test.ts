/**
 * Laws of `scripts/quality-gates/layer-check.ts` and the small check of
 * `templates/quality-gates`, as tables: violations next to correct code
 * that looks like them.
 *
 *   Q1  An import is found whatever code or JSX stands before it, and text
 *       that shows an import is none.
 *   Q2  Every shape of a literal import is an edge.
 *   Q3  An import that points at a file is resolved as the compiler and
 *       bundlers do, and one that does not is reported.
 *   Q4  An edge is judged by the path of its target, scanned or not. What is
 *       not read or not judged is named.
 *   Q5  A configuration that would switch a rule off is exit 2.
 *   Q6  An allowed import is taken out of the ring it closes.
 *   Q7  Unreadable input is exit 2, with JSON when it was asked for.
 *   Q8  small-check: each workspace entry matches a folder.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-quality-gates.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
type Files = Readonly<Record<string, string>>;

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".cases-quality-gates-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function project(files: Files): string {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}
const bun = (root: string, file: string, args: readonly string[] = []) =>
  spawnSync(process.execPath, [file, ...args], { cwd: root, encoding: "utf8" });

const CONFIG = {
  include: ["src"],
  layers: [
    { name: "low", paths: ["src/low"] },
    { name: "high", paths: ["src/high"] },
  ],
};
const HIGH: Files = { "src/high/b.ts": "export const b = 1;\n" };
const layered = (files: Files, config: object = {}): string =>
  project({
    ...HIGH,
    "src/low/ok.ts": "export const ok = 1;\n",
    "layers.json": JSON.stringify({ ...CONFIG, ...config }),
    ...files,
  });

/** The kinds a run reported, and the rest of what it printed. */
function check(files: Files, config: object = {}) {
  const ran = bun(layered(files, config), join(SKILL, "scripts/quality-gates/layer-check.ts"), [
    "--json",
  ]);
  const kinds = [...ran.stdout.matchAll(/"kind": "([\w-]+)"/g)].map((match) => match[1]);
  return { kinds, code: ran.status, out: ran.stdout, error: ran.stderr };
}
/** What one file of the low layer reports. */
const low = (text: string, name = "a.ts") => check({ [`src/low/${name}`]: text }).kinds;

const UP = 'import("../high/b")';

test.each([
  // A slash that divides, then one that starts a regular expression.
  ["a.ts", `const q = i++ / 2; const z = "a/b"; ${UP};`],
  ["a.ts", `const q = x.return / 2; const z = "a/b"; ${UP};`],
  ["a.ts", `const q = x! / 2; const z = "a/b"; ${UP};`],
  ["a.ts", `if (ok) /'/.exec(s); ${UP};`],
  ["a.ts", `while (next(1)) /\`/.test(s);\n${UP};`],
  ["a.ts", `for await (const x of y) /\`/.test(x);\n${UP};`],
  ["a.ts", `const r = /[/"\`]/; ${UP};`],
  ["a.ts", `const s = \`\${{ a: "}" }.a}\`; ${UP};`],
  ["a.ts", `const f = <T>(x: T) => x; const g = <T>x; ${UP};`],
  // Text between tags, the slash of a closing tag, values of attributes.
  ["a.tsx", `const A = () => <p>Don't</p>;\n${UP};`],
  ["a.tsx", `const A = <p>Press \` to open</p>;\n${UP};`],
  ["a.tsx", `const A = <p><b>x</b>{${UP}}</p>;`],
  ["a.tsx", `const A = <p>http://x /* {${UP}}</p>;`],
  ["a.tsx", `const A = <><b>x</b><i a='"' b={"}"} /></>; ${UP};`],
  ["a.tsx", `const A = <Pick<Set<string>> of={[1]}>it's</Pick>; ${UP};`],
  ["a.tsx", `const A = ok ? <a>/</a> : a < b && c > d; ${UP};`],
  ["a.tsx", `const A = <p>{/* it's */ list.map((x) => <b key={x}>\`{x}</b>)}</p>; ${UP};`],
  // `<T>` that opens no tag.
  ["a.tsx", `const f = <T,>(x: T) => x; ${UP};`],
  ["a.tsx", `const f = <T extends object>(x: T) => x; ${UP};`],
  ["a.tsx", `type F = <T>(x: T) => T; type G = { <T>(x: T): T }; ${UP};`],
  ["a.jsx", `export const A = <p>Don't</p>;\n${UP};`],
  ["a.js", `export const A = <p>Don't</p>;\n${UP};`],
  ["a.mjs", `${UP};`],
])("Q1: %s with %p imports the high layer", (name, text) => {
  expect(low(text, name)).toEqual(["upward"]);
});

test.each([
  ["a.tsx", `const A = <pre>const x = require("../high/b")</pre>;`],
  ["a.tsx", `const A = <pre title='import "../high/b"'>import "../high/b"</pre>;`],
  ["a.tsx", `const A = <p>{/* import("../high/b") */}</p>;`],
  ["a.ts", `if (ok) /import("..\\/high\\/b")/.test('import "../high/b"');`],
  ["a.ts", 'const a = `import("../high/b")`; // import "../high/b"'],
  ["a.ts", 'x.import("../high/b"); x.require("../high/b");'],
  ["a.ts", 'const from = 1; export const a = Array.from("../high/b");'],
  ["a.ts", "export const a = import(`../high/${name}`);"],
])("Q1: %s with %p imports nothing", (name, text) => {
  expect(low(text, name)).toEqual([]);
});

test.each([
  'import { b } from "../high/b";',
  'import { "a-b" as b } from "../high/b";',
  'export { b as "some name" } from "../high/b";',
  'export * as "all of it" from "../high/b";',
  'import type { B } from "../high/b";',
  'import b = require("../high/b");',
  'const all = [...require("../high/b")];',
  'const x = import("../high/b",);',
  'const x = import("../high/b", { with: { a: "b" } });',
  "const x = await import(`../high/b`);",
  'type B = import("../high/b", { with: { a: "b" } }).B;',
])("Q2: %p is an edge", (text) => {
  expect(low(text)).toEqual(["upward"]);
});

test("Q3: an alias that is missing is one finding with the number of its imports", () => {
  const text = 'import "#lib/a";\nimport "#lib/b";\nimport "@/c";\n';
  const { kinds, out } = check({ "src/low/a.ts": text });
  expect(kinds).toEqual(["unresolved", "unresolved"]);
  expect(out).toContain('(2 imports begin with \\"#lib/\\")');
});

test("Q2: an import without a semicolon before it has its own line", () => {
  expect(
    check({ "src/low/a.ts": `export class A {}\n\nimport { b } from "../high/b"\n` }).out,
  ).toContain('"line": 3');
});

const PRESENT: Files = {
  "src/low/Button.tsx": "",
  "src/low/t.d.ts": "",
  "src/low/s.js": "",
  "src/low/i.svg": "",
  "src/low/data.json": "",
  "src/low/d/x.ts": "",
  "src/low/e/index.tsx": "",
};
test.each([
  ["./Button.js", []],
  ["./Button", []],
  ["./t.js", []],
  ["./data", []],
  ["./i.svg?raw", []],
  ["./ok.ts?raw", []],
  ["./ok?worker", []],
  ["./d", ["unresolved"]],
  ["./nope", ["unresolved"]],
  ["./nope.svg?raw", ["unresolved"]],
])("Q3: %p gives %p", (specifier, kinds) => {
  expect(check({ ...PRESENT, "src/low/a.ts": `import "${specifier}";` }).kinds).toEqual(kinds);
});

test.each([
  [{ "@/*": "src/*" }, "@/high/b", ["upward"]],
  [{ "@/": "src/" }, "@/high/b", ["upward"]],
  [{ "#*": "./src/*" }, "#high/b", ["upward"]],
  [{ "@high": "src/high" }, "@high/b", ["upward"]],
  [{ "#b": "src/high/b.ts" }, "#b", ["upward"]],
  [{ "@high": "src/high", app: "src", "@": "src" }, "@higher", []],
  [{ app: "src" }, "application-kit", []],
  [{}, "@/high/b", ["unresolved"]],
  [{}, "~/high/b", ["unresolved"]],
  [{}, "@scope/kit", []],
  [{}, "node:fs", []],
])("Q3: the aliases %j make %p %p", (aliases, specifier, kinds) => {
  expect(check({ "src/low/a.ts": `import "${specifier}";` }, { aliases }).kinds).toEqual(kinds);
});

test.each([
  ["../high/gen/x", { "src/high/gen/x.ts": "" }, { ignore: ["src/high/gen"] }, ["upward"]],
  ["../high/z", { "src/high/z.ts": "" }, { include: ["src/low", "src/high/b.ts"] }, ["upward"]],
  ["../high/Z.vue", { "src/high/Z.vue": "" }, {}, ["upward"]],
  ["../high/z.json", { "src/high/z.json": "{}" }, {}, ["upward"]],
  ["../high/dist/z", { "src/high/dist/z.ts": "" }, {}, ["upward"]],
  ["../../package.json", { "package.json": "{}" }, {}, []],
])("Q4: %p is judged although it is not scanned", (specifier, files, config, kinds) => {
  const found = check({ ...files, "src/low/a.ts": `import "${specifier}";` }, config);
  expect(found.kinds).toEqual(kinds);
});

test("Q4: what is not read or not judged is named, and a folder is read when include names it", () => {
  const files = {
    "src/low/build/a.ts": 'import "../../high/b";',
    "src/low/.server/a.ts": "",
    "src/low/A.vue": "",
    "src/low/env.d.ts": "",
    "server/db.ts": "",
    "src/low/a.ts": 'import "../../server/db";',
  };
  const plain = bun(layered(files), join(SKILL, "scripts/quality-gates/layer-check.ts")).stdout;
  expect(plain).toContain(
    "not read: src/low/.server/, src/low/A.vue, src/low/build/, src/low/env.d.ts",
  );
  expect(plain).toContain("not judged: 1 import(s)");
  expect(plain).not.toContain("ok: no finding\n");
  expect(check(files, { include: ["src", "src/low/build"] }).kinds).toEqual(["upward"]);
});

test.each([
  [["src/low/g.d.ts"], []],
  [["src/low/build"], []],
  [["src/low/gone.ts"], ["stale-ignore"]],
  [["**/w"], ["stale-ignore"]],
])("Q4: ignore %j gives %p", (ignore, kinds) => {
  const files = {
    "src/low/g.d.ts": "",
    "src/low/x.json": "{}",
    "src/low/build/a.ts": "",
    "src/low/new/a.ts": "",
  };
  expect(check(files, { ignore }).kinds).toEqual(kinds);
});

const ENTRY = { from: "src/low/a.ts", to: "src/high/b.ts", reason: "Moved with the next release" };
test.each([
  [{ door: ["src/high/*"] }, 'unknown key "door"'],
  [{ doors: ["src/hihg/*"] }, "matches no scanned folder"],
  [{ allow: [{ ...ENTRY, untill: "2020-01-01" }] }, 'unknown key "untill"'],
  [{ allow: [{ ...ENTRY, until: "2999-02-30" }] }, "must be a date"],
  [{ aliases: { "@/*": "src/" } }, "a star stands"],
  [{ layers: [{ name: "x", paths: ["src/high/"] }, ...CONFIG.layers] }, "stands twice"],
])("Q5: %j is refused", (config, message) => {
  const found = check({ "src/low/a.ts": 'import "../high/b";' }, config);
  expect([found.code, found.error.includes(message)]).toEqual([2, true]);
});

test("Q5: a right configuration is accepted", () => {
  const allow = [{ ...ENTRY, owner: "The team of low", until: "2999-02-28" }];
  const files = { "src/low/a.ts": 'import "../high/b";' };
  expect(check(files, { $schema: "x", doors: ["src/*"], allow }).code).toBe(0);
});

test("Q6: an allowed edge opens its ring, another ring stays", () => {
  const files = {
    "src/low/x.ts": 'import "./y";',
    "src/low/y.ts": 'import "./x";',
    "src/low/v.ts": 'import "./w";',
    "src/low/w.ts": 'import "./v";',
  };
  const allow = [{ ...ENTRY, from: "src/low/x.ts", to: "src/low/y.ts" }];
  expect(check(files).kinds).toEqual(["cycle", "cycle"]);
  expect(check(files, { allow }).kinds).toEqual(["cycle"]);
  expect(check({}, { allow }).kinds).toEqual(["stale-allow"]);
});

test("Q7: a link to nowhere is exit 2, a link to a folder above is passed over", () => {
  const script = join(SKILL, "scripts/quality-gates/layer-check.ts");
  const root = layered({});
  symlinkSync("..", join(root, "src/low/loop"));
  expect(bun(root, script).status).toBe(0);
  symlinkSync("nope", join(root, "src/low/gone.ts"));
  for (const args of [["--json"], ["--json", "--bogus"]]) {
    const ran = bun(root, script, args);
    expect(ran.status).toBe(2);
    expect(JSON.parse(ran.stdout)).toMatchObject({ findings: [] });
    expect(ran.stderr).not.toContain("    at ");
  }
});

const GOOD = JSON.stringify({ scripts: { typecheck: "tsc", test: "bun test" } });
test.each([
  [["packages/*"], {}, "ok: 1 package(s)"],
  [["packages/*", "./packages/a/"], {}, "ok: 1 package(s)"],
  [["packages/**"], { "packages/a/node_modules/x/package.json": "{}" }, "ok: 1 package(s)"],
  [["packages/*", "!packages/old"], { "packages/old/package.json": "{}" }, "ok: 1 package(s)"],
  [["packages/*", "apps/*"], {}, "apps/* matches no folder"],
  [["packages/*", "apps/web"], {}, "apps/web matches no folder"],
  [["packages/*"], { "packages/b/x.ts": "" }, "packages/b: package.json cannot be read"],
  [["packages/*"], { "packages/b/package.json": '{"scripts":{"test":""}}' }, 'no "test" script'],
  [[], {}, "workspaces match no folder"],
])("Q8: the workspaces %j with %j give %p", (workspaces, files, message) => {
  const root = project({
    "package.json": JSON.stringify({ workspaces }),
    "packages/a/package.json": GOOD,
    "packages/a/src/index.ts": "",
    ...files,
  });
  cpSync(join(SKILL, "templates/quality-gates/small-check.ts"), join(root, "scripts/check.ts"));
  const ran = bun(root, "scripts/check.ts");
  expect(`${ran.stdout}${ran.stderr}`).toContain(message);
  expect(ran.status).toBe(message.startsWith("ok") ? 0 : 1);
});
