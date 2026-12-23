/**
 * Laws of scripts/typescript/: violations and correct look-alikes as tables.
 *
 * Statements:
 *   T1  escape-hatch-scan counts an escape in every form that TypeScript
 *       accepts, over any line breaks, and nothing that only looks like one.
 *   T2  Text of a JSX element is no code, and the code after it is read.
 *   T3  A comment counts only when it is a directive that turns a check off.
 *   T4  --update lowers a baseline and never raises it.
 *   T5  A file counts once, in any encoding of the compiler; what cannot be
 *       read is exit 2, and what does not close for the scan is named.
 *   T6  tsconfig-audit audits every configuration behind a root without
 *       files, and names the references it leaves out.
 *   T7  An option list that the compiler did not give is exit 2, never a
 *       list of missing options.
 *   T8  The rules follow the version of the compiler of the project.
 *
 * Run from a scratch project that has typescript installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-typescript.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-typescript-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function project(files: Readonly<Record<string, string | Uint8Array>>): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

function run(script: string, cwd: string, ...args: string[]) {
  const child = Bun.spawnSync(
    [process.execPath, join(SKILL, "scripts/typescript", script), ...args],
    { cwd },
  );
  return { code: child.exitCode, out: child.stdout.toString(), err: child.stderr.toString() };
}

const scan = (cwd: string, ...args: string[]) => run("escape-hatch-scan.ts", cwd, ...args);
const audit = (cwd: string, ...args: string[]) => run("tsconfig-audit.ts", cwd, ...args);

/** The kinds above zero: "any 2, cast 1". */
function counts(out: string): string {
  return ["any", "cast", "double-cast", "non-null", "suppression", "lint-off"]
    .map((kind) => [kind, Number(new RegExp(`^${kind} +(\\d+)`, "m").exec(out)?.[1])] as const)
    .filter(([, count]) => count !== 0)
    .map(([kind, count]) => `${kind} ${count}`)
    .join(", ");
}

const ESCAPES: readonly (readonly [code: string, counts: string])[] = [
  // Postfix `!`
  ["f!(); this.cb!(1);", "non-null 2"],
  ["const r = total! / count!;", "non-null 2"],
  ["let a!: string; class A { x!: string; }", "non-null 2"],
  ["if (x) !y; while (x) !y; const z = !a && !b;", ""],
  // Casts, also after a slash that divides
  ["const a = b as 'x'; const c = b as\n  | Foo\n  | Bar;", "cast 2"],
  ["const r = (a! / 2) as Foo;", "cast 1, non-null 1"],
  ["const r = i++ / 2; const c = b as Foo; const z = 1 / 2;", "cast 1"],
  ["if (x) /a'b/.test(y); z as Foo;", "cast 1"],
  ["const a = <{ x: number }>b; const c = <[string, number]>b;", "cast 2"],
  ["const a = <() => void>b; const c = <'x'>b;", "cast 2"],
  ["const f = () => <Foo>b; const a = await <Foo>b; `${<Foo>b}`;", "cast 3"],
  ["<Foo>b;\nf(<\n  Foo\n>b, <Bar>c); const a = c ? <Foo>(b) : d;", "cast 4"],
  ["const f = <T>(x: T) => x; type F = <T>(x: T) => T;", ""],
  ["interface I { <T>(x: T): T; new <T>(): T } const C = class<T> {};", ""],
  ["const a = b?.closest?.<Foo>('a[href]');", ""],
  ["const a = <const>[1]; const b = [1] as const;", ""],
  ["if (a < b || c > (d)) f(); const as = 1; f(as); g({ as });", ""],
  ["class A { as = ''; get as() { return 1; } }", ""],
  // Double casts
  ["(b as unknown) as Foo;", "double-cast 1"],
  ["<Foo><unknown>b; <Foo>(<unknown>b); <Foo>(b as unknown);", "double-cast 3"],
  ["b as\n  unknown as\n  Foo;", "double-cast 1"],
  ["f(b as unknown) as Foo;", "cast 2"],
  // `any`
  ["type A = Foo<\n  any,\n  string\n>; type B = [\n  any,\n];", "any 2"],
  ["type A<T> = T extends string ? any : never; type B = `${any}`;", "any 2"],
  ["const x = c ? y as any : z; 1 satisfies any;", "any 2, cast 1"],
  ["type A = { [K in any]: never; m: Map<string, any> };", "any 2"],
  ["interface I { any: string; any?: string; any(): void } z.any(); o = { any: 1 };", ""],
  ["import { any } from 'x'; f(a, any); const s = [any]; any(1);", ""],
  ["const f = (any: string) => any.length;", ""],
];

test.each([...ESCAPES])("T1: %j gives %j", (code, expected) => {
  const ran = scan(project({ "a.ts": code }), "a.ts");
  expect([counts(ran.out), ran.out.includes("UNREAD")]).toEqual([expected, false]);
});

const ELEMENTS: typeof ESCAPES = [
  ["let h = 0;\nh = c + ((h << 5) - h); h = (h << n) | 1;\nb!;", "non-null 1"],
  ["const a = <a>src/*.ts</a>;\nlet c: any = d as any;\ne!.f;", "any 2, cast 1, non-null 1"],
  ["const a = <p>a ` b</p>; b!;", "non-null 1"],
  ["const a = <a>http://x.y {b as Foo}</a>;", "cast 1"],
  ["const a = <p>don't {(b as Foo).x}<br/>it's</p>; b!;", "cast 1, non-null 1"],
  ['const a = <><Foo<any> as={z} y="it\'s" /></>;', "any 1"],
  ["const f = <T,>(x: T) => x as Foo; type F = <T>(x: T) => T;", "cast 1"],
  ["type F = <\n  in out T extends A = B,\n>(x: T) => T; z as Foo;", "cast 1"],
  ["const a = <p>known as Foo! any value: any</p>;", ""],
  ["const a = <p>Use // @ts-ignore and /* eslint-disable */</p>;", ""],
];

test.each([...ELEMENTS])("T2: %j gives %j", (code, expected) => {
  const ran = scan(project({ "a.tsx": code }), "a.tsx");
  expect([counts(ran.out), ran.out.includes("UNREAD")]).toEqual([expected, false]);
});

const COMMENTS: typeof ESCAPES = [
  ['/* eslint no-console: "off" */', "lint-off 1"],
  ["/* eslint no-console: 0 */", "lint-off 1"],
  ["// tslint:disable-next-line\n/* tslint:disable */", "lint-off 2"],
  ["// biome-ignore-start lint: x\n// biome-ignore-end lint: x", "lint-off 1"],
  ["// eslint-disable-next-line\n// biome-ignore lint/a/b: x", "lint-off 2"],
  ["//@ts-ignore\n/** @ts-expect-error x */", "suppression 2"],
  ['/* eslint no-console: "error" */\n// tslint:enable', ""],
  ["// We removed the @ts-ignore that was here", ""],
  ["// the eslint-disable comments were removed", ""],
  ["// biome-ignore format: aligned by hand", ""],
];

test.each([...COMMENTS])("T3: %j gives %j", (code, expected) => {
  expect(counts(scan(project({ "a.ts": `${code}\n` }), "a.ts").out)).toBe(expected);
});

test("T4: --update lowers a number and does not raise one", async () => {
  const root = project({ "a.ts": "let a: any; b!;" });
  const check = (...more: string[]) => scan(root, "a.ts", "--baseline", "b.json", ...more).code;
  const saved = () => Bun.file(join(root, "b.json")).json();
  expect(check("--update")).toBe(0);
  writeFileSync(join(root, "a.ts"), "let a: any, c: any;");
  expect([check(), check("--update"), check()]).toEqual([1, 1, 1]);
  expect(await saved()).toMatchObject({ counts: { any: 1, "non-null": 0 } });
  writeFileSync(join(root, "a.ts"), "let a: any;");
  expect(check()).toBe(0);
});

test("T5: a file is read once, and by its byte order mark", () => {
  const code = "export let a: any;";
  const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(code, "utf16le")]);
  const root = project({ "src/a.ts": code, "src/wide.ts": wide });
  symlinkSync(".", join(root, "src/loop"));
  symlinkSync("nowhere", join(root, "src/dangling"));
  const ran = scan(root, "src", "src/a.ts");
  expect([ran.code, counts(ran.out)]).toEqual([0, "any 2"]);
  expect(ran.out).toContain("2 file(s)");
});

test("T5: a generated file is no growth, however the generator marks it", () => {
  const more = "export const a = b as any;\n";
  const files = {
    "routeTree.gen.ts": more,
    "pb.ts": `// License\n\n// @generated by a generator\n${more}`,
    "icon.ts": `// Autogenerated file, DO NOT MODIFY\n${more}`,
  };
  const ran = scan(project({ "a.ts": `// DO NOT retry\n${more}`, ...files }));
  expect([counts(ran.out), ran.err]).toEqual(["any 1, cast 1", "3 generated file(s) skipped\n"]);
  expect(scan(project(files)).code).toBe(2);
});

test("T5: what cannot be read or written is exit 2, what does not close is named", () => {
  const root = project({ "src/a.ts": "a;", "open/a.ts": "const a = `x" });
  symlinkSync("nowhere", join(root, "src/b.ts"));
  for (const args of [["src"], ["open", "--baseline", "no/b.json", "--update"]]) {
    const ran = scan(root, ...args);
    expect([ran.code, ran.err.startsWith("input error: ")]).toEqual([2, true]);
  }
  expect(scan(root, "open").out).toContain("UNREAD");
});

const GOOD = {
  strict: true,
  noUncheckedIndexedAccess: true,
  exactOptionalPropertyTypes: true,
  noImplicitOverride: true,
  noFallthroughCasesInSwitch: true,
  verbatimModuleSyntax: true,
  erasableSyntaxOnly: true,
  noUncheckedSideEffectImports: true,
  moduleDetection: "force",
  module: "preserve",
  types: [],
  skipLibCheck: true,
};
const config = (options: object, more: object = { include: ["a.ts"] }): string =>
  JSON.stringify({ compilerOptions: { ...GOOD, ...options }, ...more });
const refer = (path: string, more: object) => config({}, { ...more, references: [{ path }] });

test("T6: a root without files leads to every configuration behind it", () => {
  const app = { "app.json": config({ strict: false }), "a.ts": "export {};\n" };
  for (const root of [{ files: [] }, { include: [] }]) {
    const ran = audit(project({ ...app, "tsconfig.json": refer("./app.json", root) }));
    expect([ran.code, /WEAKENED .*app\.json: strict/.test(ran.out)]).toEqual([1, true]);
  }
  const nested = audit(
    project({
      "tsconfig.json": refer("./pkg", { files: [] }),
      "pkg/tsconfig.json": refer("./app.json", { files: [] }),
      "pkg/app.json": app["app.json"],
      "pkg/a.ts": app["a.ts"],
    }),
  );
  expect([nested.code, /WEAKENED .*app\.json: strict/.test(nested.out)]).toEqual([1, true]);
  const own = audit(project({ ...app, "tsconfig.json": refer("./app.json", { files: ["a.ts"] }) }));
  expect([own.code, /not audited: .*app\.json/.test(own.out)]).toEqual([0, true]);
});

test("T7: a refused configuration is exit 2 with the errors and the removed option", () => {
  for (const [text, named] of [
    [config({ preserveValueImports: true }), "REMOVED   preserveValueImports"],
    [config({ target: "es3" }), "REMOVED   target"],
    [config({}, { include: ["nope"] }), "TS18003"],
  ] as const) {
    const ran = audit(project({ "a.ts": "export {};\n", "tsconfig.json": text }));
    expect([ran.code, ran.out, ran.err.includes(named)]).toEqual([2, "", true]);
  }
  const removed = audit(
    project({ "a.ts": "export {};\n", "tsconfig.json": config({ baseUrl: "." }) }),
  );
  expect([removed.code, removed.out.includes("REMOVED   baseUrl")]).toEqual([1, true]);
});

/** A project with a compiler that only prints its version and a configuration. */
function withCompiler(version: string, options: object, files = 1): string {
  const shown = `JSON.stringify({ compilerOptions: ${JSON.stringify(options)}, files: Array(${files}).fill("./src/a-file.ts") })`;
  return project({
    "tsconfig.json": "{}",
    "node_modules/.bin/tsc": `console.log(process.argv.includes("--version") ? "Version ${version}" : ${shown});`,
  });
}

test("T8: defaults and options are those of the installed compiler", () => {
  const { strict: _, ...noStrict } = GOOD;
  expect(audit(withCompiler("6.0.2", noStrict)).code).toBe(0);
  expect(audit(withCompiler("5.9.3", noStrict)).out).toContain("MISSING   strict");
  const { noUncheckedSideEffectImports: ___, ...silent } = GOOD;
  expect(audit(withCompiler("6.0.3", silent)).code).toBe(0);
  expect(audit(withCompiler("5.9.3", silent)).out).toContain("MISSING   noUncheckedSideEffect");
  const { erasableSyntaxOnly: __, ...older } = GOOD;
  const old = audit(withCompiler("5.4.5", older));
  expect([old.code, old.out.includes("erasableSyntaxOnly needs TypeScript 5.8")]).toEqual([
    0,
    true,
  ]);
  expect(audit(withCompiler("5.8.3", older)).out).toContain("MISSING   erasableSyntaxOnly");
  expect(audit(withCompiler("7.1.2", { ...GOOD, skipDefaultLibCheck: true })).code).toBe(0);
});

test("the compiler is found above the real folder, and a long file list is read", () => {
  const root = withCompiler("7.1.2", GOOD, 100_000);
  const link = join(scratch, "link");
  mkdirSync(join(root, "packages"));
  writeFileSync(join(root, "packages/tsconfig.json"), "{}");
  symlinkSync(join(root, "packages"), link);
  expect(audit(scratch, "--project", link).code).toBe(0);
});
