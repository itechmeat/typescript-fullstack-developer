/**
 * Laws for the scripts of the topic `zod`: a violation in every spelling that
 * projects use is found, and the correct code that looks like it is not.
 *
 * Statements:
 *   S1  border-scan and S2 legacy-scan: each rule finds its spellings only.
 *   S3  Both: text in strings, regular expressions and JSX is not code and
 *       hides no code after it; a file reached twice is scanned once; a link
 *       to nothing is skipped aloud; an unreadable path is exit 2.
 *   S4  contract-diff: a value the old side accepted and the new side refuses
 *       is a break in `data`, the reverse in `readers`, at any depth; the same
 *       set of values written another way is no break.
 *   S5  contract-diff: nothing to compare and a module that does not load are
 *       exit 2, never "0 breaking" and never exit 1.
 *
 * contract-diff reads JSON Schema from the project's zod. Here that is a stub
 * whose schemas carry their JSON Schema, as Zod 4.6.7 writes it.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-zod.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SCRIPTS = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."), "scripts/zod");

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-zod-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function project(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

const run = (script: string, cwd: string, args: string) =>
  spawnSync(process.execPath, [join(SCRIPTS, script), ...args.split(" ")], {
    cwd,
    encoding: "utf8",
  });

type Case = readonly [code: string, findings: readonly string[], file?: string];

/** Puts every case into a file of its own, scans once and compares `line:rule` per file. */
function check(script: string, prefix: string, cases: readonly Case[]): void {
  const name = (index: number): string => `c${index}/${cases[index]?.[2] ?? "a.ts"}`;
  const root = project(
    Object.fromEntries(cases.map(([code], index) => [name(index), `${prefix}${code}\n`])),
  );
  const { stdout, stderr } = run(script, root, ".");
  expect(stderr).toBe("");
  const shown = cases.map(([code], index) => {
    const found = stdout.split("\n").flatMap((line) => {
      const [path, at, rule] =
        /^(\S+?):(\d+)(?::\d+)?(?: (?:removed|deprecated|legacy))? ([\w-]+):/
          .exec(line)
          ?.slice(1) ?? [];
      return path === name(index) ? [`${at}:${rule}`] : [];
    });
    return [code, found];
  });
  expect(shown).toEqual(cases.map(([code, findings]) => [code, [...findings]]));
}

const cast = ["1:json-cast"];
const env = ["1:env-read"];
const inFunction = ["1:schema-in-function"];
const old = (rule: string): string[] => [`2:${rule}`];

test("S1: border-scan, json-cast and env-read", () => {
  check("border-scan.ts", "", [
    ["const u = JSON.parse(raw) as unknown as User;", cast],
    ["const u = (await res.json().catch(() => null)) as User;", cast],
    ["const u = (await res.json()).data as User;", cast],
    ["const u = <User>JSON.parse(raw);", cast],
    ["const u = <User>(await res.json());", cast],
    ["const u = JSON.parse(\n  raw,\n) as User;", cast],
    ["const u = await res.json<User>();", cast],
    ["const u = JSON.parse(raw) as unknown;", []],
    ["const u = await res.json<unknown>();", []],
    ["const u = User.parse(JSON.parse(raw)) as Brand;", []],
    ["const r = Response.json<Body>({ a: 1 });", []],
    ["const u = User.parse(JSON.parse(raw));\nconst v = other as User;", []],
    ['import { env } from "node:process";', env],
    ["const { env } = process;", env],
    ["const a = process?.env?.SECRET;", env],
    ['const a = process["env"].SECRET;', env],
    ["const { DEV, VITE_API } = import.meta.env;", env],
    ["delete process.env.TZ;", []],
    ["if (import.meta.env?.DEV) f();", []],
    ['if (import.meta.env["DEV"]) f();', []],
    ["const { DEV } = import.meta.env;", []],
    ['import { env } from "./env.ts";', []],
    ["process.env.X;", [], "__tests__/a.ts"],
    ["process.env.X;", [], "test/a.ts"],
    ["process.env.X;", [], "drizzle.config.ts"],
    ["const u = (await res.json()) as User;", [], "a.test.ts"],
  ]);
});

test("S1: the rules on Zod calls, under every name of Zod", () => {
  check("border-scan.ts", "", [
    ['import { z as zod } from "zod"; zod.coerce.boolean();', ["1:coerce-boolean"]],
    ['import * as Z from "zod/mini"; Z.custom<File>();', ["1:custom-without-check"]],
    ['import { coerce } from "zod"; coerce.boolean();', ["1:coerce-boolean"]],
    ['import { custom } from "zod"; custom<File>();', ["1:custom-without-check"]],
    ['import { custom } from "./form.ts"; custom<File>(); form.custom();', []],
    ["z.custom<Map<string, Array<number>>>();", ["1:custom-without-check"]],
    ["z.custom<(a: string) => void>();", ["1:custom-without-check"]],
    ['z.custom<File>(undefined, "x");', ["1:custom-without-check"]],
    ["z.custom<(a: string) => void>((v) => isFn(v));", []],
    ['A.safeParse(x, { "reportInput": true });', ["1:report-input"]],
    ['A.safeParse(x, { "reportInput": false });', []],
  ]);
});

test("S1: schema-in-function", () => {
  check("border-scan.ts", "", [
    ['import { z as zod } from "zod"; const f = () => { zod.object({}); };', inFunction],
    ["function f(x) { return z.email().safeParse(x).success; }", inFunction],
    ["function f(x) { return z.iso.datetime().parse(x); }", inFunction],
    ["function f(x) { return User.partial().safeParse(x); }", inFunction],
    ["const f = (x) =>\n  z\n    .string()\n    .min(3)\n    .parse(x);", ["2:schema-in-function"]],
    ["function f(x) { return User.safeParse(x).success; }", []],
    ["const f = (x) => x + 1\nconst A = z.object({})", []],
    ["type F = (x: string) => void\nconst A = z.object({})", []],
    ["const f = (x) =>\n  x &&\n  z.object({})", ["3:schema-in-function"]],
    ["export function userSchema(t: T) {\n  return z.object({ a: z.object({}) });\n}", []],
    ["export const userFormSchema = (t: T) =>\n  z.object({});", []],
    ["const userSchema = (t) => t;\nconst f = () => { z.object({}); };", ["2:schema-in-function"]],
    ["class C extends mix(X) {\n  static s = z.object({});\n}", []],
    ["class C extends mix(X) {\n  m() { z.object({}); }\n}", ["2:schema-in-function"]],
    ['const C = z.object({ get "sub-x"() { return z.array(C); } });', []],
  ]);
});

test("S2: legacy-scan", () => {
  check("legacy-scan.ts", "", [
    ['import { z as zod } from "zod"; zod.string().email();', ["1:string-format-method"]],
    ['import zod from "zod"; zod.nativeEnum(E);', ["1:native-enum"]],
    ['import { nativeEnum } from "zod"; nativeEnum(E);', ["1:native-enum"]],
    ['import{z}from"zod";z.nativeEnum(E);', ["1:native-enum"]],
    ['import { z } from "zod"; graph.nativeEnum(E);', []],
  ]);
  check("legacy-scan.ts", 'import * as z from "zod";\n', [
    ["r.error?.errors;", old("zod-error-errors")],
    ["if (e instanceof z.ZodError) log(e.errors);", old("zod-error-errors")],
    ["if (e instanceof AggregateError) log(e.errors);", []],
    ["r.error?.flatten();", old("error-format-flatten")],
    ["r.error.flatten<string>();", old("error-format-flatten")],
    ["z.record(z.object({ a: z.string() }));", old("record-one-argument")],
    ["z.record(z.string().min(1), z.array(z.string()));", []],
    ['z.string({ error: "x" }).email();', old("string-format-method")],
    ["z.string().regex(/^(a)$/).email();", old("string-format-method")],
    ["z\n  .string()\n  .min(Math.max(1, 2))\n  .email();", old("string-format-method")],
    ["z.email(); z.string().min(1); form.email();", []],
    ["z.string({ required_error });", old("required-error-param")],
    ['z.string({ "required_error": "x" });', old("required-error-param")],
    ['z.enum(["a"], { errorMap });', old("error-map-param")],
    ["z.config({ customError: errorMap });", []],
    ['import { errorMap } from "./errors.ts";', []],
    ['z.string().ip("bad");', old("string-ip-cidr")],
    ["request.ip();", []],
    ['Role.Enum["a"];', old("enum-legacy-members")],
    ["const role = z.enum(E); role.Values.a;", old("enum-legacy-members")],
    ["role.enum.a; Object.values(E);", []],
    ["const base = z.object({}); base.merge(B);", old("object-merge")],
    ["userSchema.merge(other);", old("object-merge")],
    ["branch.merge(other); repo.branch().merge(other);", []],
    ['A.refine(f, { path: ["b"], message: "x" });', old("message-param")],
    ['z.string().min(1, {\n  message: "x",\n});', ["3:message-param"]],
    ["z.object({ message: z.string() });", []],
    ['A.parse({ message: "hi" }); z.object({});', []],
    ['A.superRefine((v, ctx) => { ctx.addIssue({ message: "x" }); });', old("super-refine")],
    ['A._def; z.literal(Symbol("a"));', ["2:def-property", "2:symbol-literal"]],
    ["appRouter._def.procedures;", []],
  ]);
});

test("S3: text hides nothing and is not reported", () => {
  check("border-scan.ts", "", [
    ["export const A = () => <b>/*</b>;\nprocess.env.A;", ["2:env-read"], "a.tsx"],
    ["export const A = () => <p>use ` here</p>;\nprocess.env.A;", ["2:env-read"], "a.tsx"],
    ["const A = <p>don't {(JSON.parse(raw) as User).name}</p>;", cast, "a.tsx"],
    ['const A = <p title="{`">process.env.X</p>;', [], "a.jsx"],
    ["const f = <T,>(x: T) => process.env.A;", env, "a.tsx"],
    ["type F = <T>(x: T) => T;\nprocess.env.A;", ["2:env-read"], "a.tsx"],
    ['export default { define: { "process.env.X": "1" } };', []],
  ]);
  check("legacy-scan.ts", 'import * as z from "zod";\n', [
    ["const r = /\\/*x/;\nz.nativeEnum(E);", ["3:native-enum"]],
    ['const s = "never call z.nativeEnum(E)";', []],
    ["const s = `required_error: x`;", []],
  ]);
});

test("S3: paths", () => {
  for (const script of ["border-scan.ts", "legacy-scan.ts"]) {
    const root = project({
      "src/a.ts": 'import * as z from "zod";\nz.custom<File>(); z.nativeEnum(E);\n',
    });
    symlinkSync("/nowhere/x.ts", join(root, "src/x.ts"));
    const twice = run(script, root, "src/a.ts src src/");
    expect([twice.status, twice.stdout.match(/a\.ts:2/g)?.length]).toEqual([1, 1]);
    expect(twice.stderr).toContain("link to nothing");
    symlinkSync("loop.ts", join(root, "src/loop.ts"));
    const loop = run(script, root, "src");
    expect([loop.status, loop.stderr.includes("cannot read")]).toEqual([2, true]);
  }
});

const STUB = {
  "node_modules/zod/package.json": '{"name":"zod","version":"4.6.7","main":"index.js"}',
  "node_modules/zod/index.js": "export const toJSONSchema = (schema) => schema.json;",
};
const contract = (json: unknown): string =>
  `export const A = { _zod: {}, json: ${JSON.stringify(json)} };`;

const text = { type: "string" };
const lit = (value: unknown) => ({ type: "string", const: value });
const object = (properties: object, more: object = {}) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  ...more,
});
const oneOf = (...list: readonly object[]) => ({ oneOf: list });
const anyOf = (...list: readonly object[]) => ({ anyOf: list });
const number = (more: object) => ({ type: "number", ...more });
const record = (propertyNames: object) => ({
  type: "object",
  propertyNames,
  additionalProperties: text,
});
const a = object({ t: lit("a") });
const b = object({ t: lit("b") });
const tree = (name: object) => object({ name, sub: { type: "array", items: { $ref: "#" } } });
const both = { type: "string", allOf: [{ pattern: "^b" }, { pattern: "c$" }] };

test("S4: contract-diff finds a break at any depth, in the right direction", () => {
  const cases: readonly (readonly [string, object, object, string])[] = [
    ["a literal of a union goes", anyOf(lit("x"), lit("y")), anyOf(lit("x")), "data"],
    ["a member goes", oneOf(a, b), oneOf(a), "data"],
    ["a member is renamed", oneOf(a, b), oneOf(a, object({ t: lit("c") })), "data readers"],
    ["a member needs more", oneOf(a, b), oneOf(a, object({ t: lit("b"), x: text })), "data"],
    ["a recursive schema stays", tree(text), tree(text), ""],
    ["a recursive schema is wider", tree(text), tree({}), "readers"],
    ["two patterns come", text, both, "data"],
    ["one of two patterns goes", both, { type: "string", pattern: "^b" }, "readers"],
    ["the keys of a record", record(text), record({ ...text, pattern: "^x" }), "data"],
    ["a catchall comes", object({}), object({}, { additionalProperties: text }), "data"],
    ["nothing is accepted", text, { not: {} }, "data"],
    ["any value is accepted", text, {}, "readers"],
    ["an enum as a union", { ...text, enum: ["x", "y"] }, anyOf(lit("x"), lit("y")), ""],
    ["a boolean as a union", { type: "boolean" }, anyOf({ const: true }, { const: false }), ""],
    ["a whole literal", number({ const: 1 }), { type: "integer" }, "readers"],
    ["> 1 to >= 1", number({ exclusiveMinimum: 1 }), number({ minimum: 1 }), "readers"],
    ["a coarser step", number({ multipleOf: 5 }), number({ multipleOf: 10 }), "data"],
  ];
  const root = project(STUB);
  for (const [name, before, after, expected] of cases) {
    writeFileSync(join(root, "old.ts"), contract(before));
    writeFileSync(join(root, "new.ts"), contract(after));
    run("contract-diff.ts", root, "snapshot old.ts --out s.json");
    const { status, stdout } = run("contract-diff.ts", root, "check new.ts --against s.json");
    const sides = ["data", "readers"].filter((side) => stdout.includes(`breaking A ${side} `));
    expect([name, sides.join(" "), status]).toEqual([name, expected, expected === "" ? 0 : 1]);
  }
});

test("S5: contract-diff never passes what it did not compare", () => {
  const root = project({
    ...STUB,
    "good.ts": contract(text),
    "none.ts": "export const x = 1;",
    "broken.ts": "export const = (",
    "throws.ts": 'throw new Error("boom");',
    "folder/a.ts": "",
    "empty.json": '{"tool":"contract-diff","zod":"4.6.7","schemas":{}}',
    "fields.ts": `export const S = { A: { _zod: {}, json: ${JSON.stringify(text)} } };`,
  });
  for (const args of [
    "snapshot none.ts",
    "snapshot broken.ts",
    "snapshot throws.ts",
    "snapshot folder",
    "snapshot good.ts --out no/dir/s.json",
    "check good.ts --against empty.json",
  ]) {
    const { status, stderr } = run("contract-diff.ts", root, args);
    expect([args, status, stderr.startsWith("input error: ")]).toEqual([args, 2, true]);
  }
  expect(run("contract-diff.ts", root, "snapshot fields.ts").stdout).toContain('"S.A"');
});
