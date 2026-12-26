/**
 * Laws for the scripts of the topic `zod`: a violation in every spelling that
 * projects use is found, and the correct code that looks like it is not.
 *
 * Statements:
 *   S1  border-scan and S2 legacy-scan: each rule finds its spellings only.
 *       The environment as a whole, given to a schema or to a function of the
 *       env module, is no env-read. What Zod does not deprecate is one line.
 *   S3  Both: text in strings, regular expressions and JSX is not code and
 *       hides no code after it; a file reached twice is scanned once; a link
 *       to nothing is skipped aloud; an unreadable path is exit 2.
 *   S4  contract-diff: a value the old side accepted and the new side refuses
 *       is a break in `data`, the reverse in `readers`, at any depth; the same
 *       set of values written another way is no break. A union that takes
 *       exactly one option refuses what fits two of them. A field that is new
 *       checks a key that was unknown: a break where the old object kept it, a
 *       note where it dropped it. For random schemas and values: what one side
 *       accepts and the other refuses is never without a line.
 *   S5  contract-diff: nothing to compare and a module that does not load are
 *       exit 2, never "0 breaking" and never exit 1.
 *
 * contract-diff reads JSON Schema from the project's zod. Here that is a stub
 * whose schemas carry their JSON Schema, as Zod 4.6.7 writes it.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-zod.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
    ["const s = Settings.parse(process.env);", []],
    ["const s = z.object({ A: z.string() }).safeParse(\n  Bun.env,\n);", []],
    ["const s = z.parse(Settings, import.meta.env);", []],
    ["const s = Settings.parse(process.env.SETTINGS);", env],
    ["const s = Settings.parse({ a: process.env });", env],
    ["const s = JSON.parse(process.env);", env],
    ["const s = read(process.env); Settings.parse(s);", env],
    ['import { parseEnv } from "./env.ts";\nexport const env = parseEnv(Bun.env);', []],
    ['import { parseEnv as read } from "@/platform/env";\nread<Env>(process.env, 1);', []],
    ['import * as settings from "../env.server";\nsettings.load(process.env);', []],
    ['import { parseEnv } from "./env.ts";\nparseEnv(Bun.env.A);', ["2:env-read"]],
    ['import { parseEnv } from "./env.ts";\nother.parseEnv(Bun.env);', ["2:env-read"]],
    ['import { parseEnv } from "./other.ts";\nparseEnv(Bun.env);', ["2:env-read"]],
    ['import { parseEnv } from "./env.ts";\nspawn("x", { env: process.env });', ["2:env-read"]],
    ["function parse(env = process.env) {}", env],
    ["process.env.X;", [], "__tests__/a.ts"],
    ["process.env.X;", [], "test/a.ts"],
    ["process.env.X;", [], "drizzle.config.ts"],
    ["const u = (await res.json()) as User;", [], "a.test.ts"],
  ]);
});

test("S1: --env-module names the module whose functions may take the environment", () => {
  const call = (from: string) => `import { load } from "${from}";\nload(process.env);\n`;
  const root = project({
    "src/config/settings.ts": "export const load = (env: unknown) => env;\n",
    "src/env.ts": "export const load = (env: unknown) => env;\n",
    "src/near.ts": call("./config/settings.ts"),
    "src/alias.ts": call("@/config/settings"),
    "src/other.ts": call("./other/settings.ts"),
    "src/wrong.ts": call("./env.ts"),
  });
  const { stdout } = run("border-scan.ts", root, "src --env-module src/config/settings.ts");
  expect(stdout.match(/^\S+(?= env-read)/gm)).toEqual(["src/other.ts:2", "src/wrong.ts:2"]);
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
    ['A.superRefine((v, ctx) => { ctx.addIssue({ message: "x" }); });', []],
    ["type T = z.ZodTypeAny;", old("zod-type-any")],
    ['z.object({}).strict().strip().describe("x");', []],
    ['A._def; z.literal(Symbol("a"));', ["2:def-property", "2:symbol-literal"]],
    ["appRouter._def.procedures;", []],
  ]);
});

test("S2: what is not deprecated is one line, and style never fails", () => {
  const root = project({
    "a.ts": 'import * as z from "zod";\nz.object({}).strict();\nz.object({}).strip();\n',
    "b.ts":
      'import * as z from "zod";\nz.string().superRefine(f);\nz.string().min(1, { message: "x" });\n',
  });
  const all = run("legacy-scan.ts", root, ".");
  expect([all.status, all.stdout.match(/message-param:/g)?.length]).toEqual([1, 1]);
  expect(all.stdout.match(/^.*(?:strict|super).*$/gm)).toEqual([
    "not deprecated, another form is preferred (--json lists each): 2 object-strict-strip, 1 super-refine",
  ]);
  expect(run("legacy-scan.ts", root, "a.ts --fail-on legacy").status).toBe(0);
  const legacy = run("legacy-scan.ts", root, "b.ts --fail-on legacy");
  expect([legacy.status, legacy.stdout.includes("b.ts:2:11 legacy super-refine:")]).toEqual([
    1,
    true,
  ]);
  expect(run("legacy-scan.ts", root, "a.ts --fail-on style").status).toBe(2);
  expect(run("legacy-scan.ts", root, "a.ts --json").stdout.match(/"style"/g)?.length).toBe(2);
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

const xorOf = (one: string, two: string) => oneOf(object({ [one]: text }), object({ [two]: text }));
const loose = { additionalProperties: {} };
const closed = { additionalProperties: false };
const optional = (more: object) => ({ ...object({ c: text }, more), required: [] });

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
    ["a union takes one option", anyOf(text, lit("x")), oneOf(text, lit("x")), "data"],
    ["a union takes any option", oneOf(text, lit("x")), anyOf(text, lit("x")), "readers"],
    ["one option, none shared", anyOf(text, number({})), oneOf(text, number({})), ""],
    ["one option, told apart by a tag", anyOf(a, b), oneOf(a, b), ""],
    ["one option, both may fit", anyOf(...xorOf("a", "b").oneOf), xorOf("a", "b"), "data"],
    ["an option that overlaps", oneOf(text), oneOf(text, lit("x")), "data"],
    [
      "an option beside an overlap",
      oneOf(text, lit("x")),
      oneOf(text, lit("x"), number({})),
      "readers",
    ],
    [
      "the same overlap, deeper",
      object({ u: anyOf(oneOf(text, lit("x")), { type: "null" }) }),
      object({ u: anyOf(oneOf(text, lit("x")), { type: "null" }), n: {} }),
      "data",
    ],
    [
      "a field in one of two overlapping options",
      oneOf(object({}), {}),
      oneOf(optional({}), {}),
      "",
    ],
    ["a field for a loose object", object({}, loose), optional(loose), "data"],
    ["a field for a stripping object", object({}), optional({}), ""],
    ["a field for a strict object", object({}, closed), optional(closed), "readers"],
    [
      "a field that takes anything",
      object({}, loose),
      { ...optional(loose), properties: { c: {} } },
      "",
    ],
    ["a field goes from a loose object", optional(loose), object({}, loose), "readers"],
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
}, 60_000);

test("S4: a new field of a stripping object is a note that names the refused data", () => {
  const root = project({
    ...STUB,
    "old.ts": contract(object({})),
    "new.ts": contract(optional({})),
  });
  run("contract-diff.ts", root, "snapshot old.ts --out s.json");
  const there = run("contract-diff.ts", root, "check new.ts --against s.json").stdout;
  expect(there).toContain(
    "note A data /c: a new field: the old schema dropped this key unchecked, a value that does not fit the field (string) is now refused",
  );
  run("contract-diff.ts", root, "snapshot new.ts --out s.json");
  const back = run("contract-diff.ts", root, "check old.ts --against s.json").stdout;
  expect(back).toContain("note A readers /c: the field is no longer declared");
});

/** Whether a JSON Schema of the kinds built below accepts a value. */
function accepts(schema: unknown, value: unknown): boolean {
  if (!isRecord(schema)) return schema !== false;
  const { type, properties, required, additionalProperties: rest } = schema;
  if (Array.isArray(schema["anyOf"])) return schema["anyOf"].some((item) => accepts(item, value));
  if (Array.isArray(schema["oneOf"]))
    return schema["oneOf"].filter((item) => accepts(item, value)).length === 1;
  if ("const" in schema) return schema["const"] === value;
  if (type === "null") return value === null;
  if (type === "string")
    return typeof value === "string" && value.length >= Number(schema["minLength"] ?? 0);
  if (type === "number" || type === "integer")
    return (
      typeof value === "number" &&
      (type === "number" || Number.isInteger(value)) &&
      value >= Number(schema["minimum"] ?? value)
    );
  if (type !== "object") return true;
  if (!isRecord(value) || !isRecord(properties) || !Array.isArray(required)) return false;
  return (
    required.every((name) => String(name) in value) &&
    Object.entries(value).every(([name, item]) => accepts(properties[name] ?? rest, item))
  );
}

test("S4: what one side accepts and the other refuses is never without a line", async () => {
  const plain = fc.constantFrom<object>(
    text,
    lit("x"),
    lit("red"),
    { type: "string", minLength: 3 },
    { type: "null" },
    {},
    number({}),
    number({ minimum: 5 }),
    { type: "integer" },
  );
  const { schema } = fc.letrec<{ schema: object }>((tie) => ({
    schema: fc.oneof(
      { maxDepth: 2 },
      plain,
      fc.array(tie("schema"), { minLength: 1, maxLength: 3 }).map((list) => anyOf(...list)),
      fc.array(tie("schema"), { minLength: 1, maxLength: 3 }).map((list) => oneOf(...list)),
      fc
        .tuple(
          fc.dictionary(fc.constantFrom("a", "b"), tie("schema")),
          fc.constantFrom({}, loose, closed, { additionalProperties: text }),
          fc.boolean(),
        )
        .map(([fields, rest, needed]) => ({
          ...object(fields, rest),
          ...(needed ? {} : { required: [] }),
        })),
    ),
  }));
  const single = ["x", "red", 7, 1.5, null];
  const some = [undefined, ...single, { a: "x" }, { b: 7 }];
  const values = [
    ...single,
    ...some.flatMap((one) =>
      some.map((two) => ({
        ...(one === undefined ? {} : { a: one }),
        ...(two === undefined ? {} : { b: two }),
      })),
    ),
  ];
  const fields = (list: readonly object[]) =>
    `export const S = { ${list.map((json, at) => `f${at}: { _zod: {}, json: ${JSON.stringify(json)} }`).join(", ")} };`;
  // One run compares many pairs: a pair is two schemas, or one inside two kinds of union.
  const pair = fc.oneof(
    fc.tuple(schema, schema),
    fc.tuple(schema, schema).map(([one, two]) => [anyOf(one, two), oneOf(one, two)] as const),
    fc.tuple(schema, schema).map(([one, two]) => [oneOf(one), oneOf(one, two)] as const),
    schema.map((one) => [one, one] as const),
  );
  await fc.assert(
    fc.property(fc.array(pair, { minLength: 40, maxLength: 60 }), (pairs) => {
      const root = project({
        ...STUB,
        "old.ts": fields(pairs.map(([before]) => before)),
        "new.ts": fields(pairs.map(([, after]) => after)),
      });
      run("contract-diff.ts", root, "snapshot old.ts --out s.json");
      const { stdout } = run("contract-diff.ts", root, "check new.ts --against s.json");
      const silent = pairs.flatMap(([before, after], at) => {
        const lost = (from: object, to: object) =>
          values.some((value) => accepts(from, value) && !accepts(to, value));
        const said = (side: string) => stdout.includes(` S.f${at} ${side} `);
        const wrong =
          (lost(before, after) && !said("data")) ||
          (lost(after, before) && !said("readers")) ||
          (JSON.stringify(before) === JSON.stringify(after) && (said("data") || said("readers")));
        return wrong ? [[before, after]] : [];
      });
      expect(silent).toEqual([]);
    }),
    { numRuns: 12 },
  );
}, 60_000);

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
