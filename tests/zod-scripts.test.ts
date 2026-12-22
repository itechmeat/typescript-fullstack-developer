/**
 * Laws and controls for the scripts of the topic `zod`.
 *
 * Statements:
 *   Z1  Comments, strings, template text and regular expression literals
 *       never change what border-scan reports, json-cast included, whatever
 *       they contain; the code inside `${ }` is still code.
 *   Z2  A schema built inside any function body is reported
 *       (schema-in-function): an arrow function with a block or an
 *       expression body, a function declaration or expression, a method of
 *       a class or an object, with or without a return type, on one line or
 *       over several.
 *   Z3  A schema inside a block that is not a function body is never
 *       reported: if, else, for, while, do, switch, try, catch, finally, a
 *       bare block, an object literal; nor inside a getter or the function
 *       given to z.lazy, which Zod 4 calls once.
 *   Z5  A folder above the project that is called `tests` does not turn
 *       every file into a test: the probe runs below such a folder (the
 *       scratch project of this suite may be one).
 *   Z4  Setting a variable of the environment (`process.env.TZ = "UTC"` in a
 *       test configuration) is not a read and is never reported as
 *       env-read; every read form next to it still is.
 *   Z6  `import.meta.env.<name>` is reported as env-read for every name but
 *       the five constants the build of Vite writes: BASE_URL, DEV, PROD,
 *       MODE and SSR. A name that only starts or ends like one is reported.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/zod-scripts.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCAN = join(SKILL, "scripts/zod/border-scan.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".zod-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Finding {
  readonly rule: string;
  readonly line: number;
}

interface FileFinding extends Finding {
  readonly file: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFileFinding(value: unknown): value is FileFinding {
  return (
    isRecord(value) &&
    typeof value["rule"] === "string" &&
    typeof value["line"] === "number" &&
    typeof value["file"] === "string"
  );
}

/** The findings of the JSON border-scan printed, kept whole so that toEqual sees every field. */
function readFindings(out: string): FileFinding[] {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings) || !findings.every((item: unknown) => isFileFinding(item)))
    throw new Error(`border-scan printed no findings list: ${out}`);
  return findings;
}

let counter = 0;
function scan(source: string): Finding[] {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "probe.ts"), source);
  const run = spawnSync(process.execPath, [SCAN, "probe.ts", "--json"], {
    cwd: dir,
    encoding: "utf8",
  });
  rmSync(dir, { recursive: true, force: true });
  if (run.status !== 0 && run.status !== 1)
    throw new Error(`border-scan exited ${run.status}: ${run.stderr}`);
  return readFindings(run.stdout);
}
const rules = (findings: readonly Finding[]): string[] =>
  findings.map((finding) => `${finding.line}:${finding.rule}`).toSorted();

describe("Z1: comments and strings do not change a scan", () => {
  // Every form of every rule of the scan, as text.
  const BAIT = [
    "await res.json() as User",
    "(await res.json()) as User",
    "res.json<User>()",
    "JSON.parse(text) as User",
    "process.env.TOKEN",
    "z.coerce.boolean()",
    "z.custom<User>()",
    "reportInput: true",
    "z.object({ a: z.string() })",
  ];
  const text = fc.constantFrom(...BAIT);
  // Each piece of noise stands on its own line, so the line numbers of the code below never move.
  const noise = fc.oneof(
    text.map((t) => `// ${t}`),
    text.map((t) => `/* ${t} */`),
    text.map((t) => `export const s$ = "${t.replaceAll('"', "'")}";`),
    text.map((t) => `export const t$ = '${t.replaceAll("'", '"')}';`),
    text.map((t) => `export const u$ = \`${t}\`;`),
    text.map((t) => `export const r$ = /${t.replaceAll("/", " ")}/u;`),
    // A quote inside a regular expression must not open a string.
    fc.constant("export const q$ = /[\"'`]/;"),
  );
  const CODE = [
    'import { z } from "zod";',
    "declare const res: Response;",
    "export const User = z.object({ name: z.string() });",
    "export type User = z.infer<typeof User>;",
    "export const read = async (): Promise<User> => User.parse(await res.json());",
  ];

  test("a clean file stays clean with any noise between its lines", async () => {
    await fc.assert(
      fc.property(
        fc.array(fc.option(noise, { nil: undefined }), {
          minLength: CODE.length,
          maxLength: CODE.length,
        }),
        (extra) => {
          const lines = CODE.flatMap((line, index) => {
            const piece = extra[index];
            return piece === undefined ? [line] : [line, piece.replace("$", String(index))];
          });
          expect(scan(`${lines.join("\n")}\n`)).toEqual([]);
        },
      ),
      { numRuns: 40 },
    );
  });

  test("control: a cast inside ${ } of a template literal is code", () => {
    const source =
      "declare const res: Response;\ntype User = { name: string };\nexport const v = async () => `name ${((await res.json()) as User).name}`;\n";
    expect(rules(scan(source))).toEqual(["3:json-cast"]);
  });

  test("control: each json-cast form written as code is reported", () => {
    const forms = BAIT.slice(0, 4);
    const source = [
      "declare const res: Response;",
      "declare const text: string;",
      "type User = { name: string };",
      ...forms.map((form, index) => `export const v${index} = async () => ${form};`),
    ].join("\n");
    expect(rules(scan(`${source}\n`))).toEqual([
      "4:json-cast",
      "5:json-cast",
      "6:json-cast",
      "7:json-cast",
    ]);
  });
});

// A schema call on its own line inside a body, so the expected line is known.
const SCHEMA = "z.object({ id: z.string() })";

/** Function forms: the header before the body, and how the body ends. */
const FUNCTIONS: readonly (readonly [string, string, string])[] = [
  ["arrow with a block", "export const make = (name: string) => {", "};"],
  ["arrow with a return type", "export const make = (name: string): z.ZodType => {", "};"],
  ["async arrow", "export const make = async () => {", "};"],
  ["function declaration", "export function make(name: string) {", "}"],
  [
    "function with a return type",
    "export function make(name: string): z.ZodObject<{ id: z.ZodString }> {",
    "}",
  ],
  [
    "function with an object return type",
    "export function make(name: string): { schema: unknown } {",
    "}",
  ],
  ["generic function", "export function make<T extends { id: string }>(value: T): unknown {", "}"],
  ["function expression", "export const make = function (name: string): unknown {", "};"],
  ["class method", "export class Repo {\n  make(name: string) {", "  }\n}"],
  [
    "class method with a return type",
    "export class Repo {\n  async make(name: string): Promise<unknown> {",
    "  }\n}",
  ],
  [
    "static method with a type predicate",
    "export class Repo {\n  static make(value: unknown): value is string {",
    "  }\n}",
  ],
  ["object method", "export const repo = {\n  make(name: string): unknown {", "  },\n};"],
  ["callback", 'export const handler = app.post("/users", async (c) => {', "});"],
];

/** Blocks that are not function bodies, at module level. */
const BLOCKS: readonly (readonly [string, string, string])[] = [
  ["if", "if (process.argv.length > 2) {", "}"],
  ["else", "if (process.argv.length > 2) {\n  console.log(1);\n} else {", "}"],
  [
    "else if",
    "if (process.argv.length > 2) {\n  console.log(1);\n} else if (process.argv.length > 3) {",
    "}",
  ],
  ["for", "for (const arg of process.argv) {", "}"],
  ["for await", "for await (const arg of [Promise.resolve(1)]) {", "}"],
  ["while", "while (process.argv.length > 99) {", "}"],
  ["do", "do {", "} while (process.argv.length > 99);"],
  ["switch", "switch (process.argv.length) {\n  case 1: {", "  }\n}"],
  ["try", "try {", "} catch {\n  console.log(1);\n}"],
  ["catch", "try {\n  console.log(1);\n} catch (error) {", "}"],
  ["finally", "try {\n  console.log(1);\n} finally {", "}"],
  ["bare block", "{", "}"],
  ["object literal", "export const schemas = {\n  user:", "};"],
];

function wrap(
  [, open, close]: readonly [string, string, string],
  oneLine: boolean,
  statement: string,
): { source: string; line: number } {
  const header =
    'import { z } from "zod";\ndeclare const app: { post: (path: string, handler: (c: unknown) => unknown) => unknown };\n';
  const before = header.split("\n").length - 1;
  if (oneLine && !open.includes("\n") && !close.includes("\n")) {
    return { source: `${header}${open} ${statement} ${close}\n`, line: before + 1 };
  }
  return {
    source: `${header}${open}\n    ${statement}\n${close}\n`,
    line: before + open.split("\n").length + 1,
  };
}

describe("Z2: a schema built inside a function body is reported", () => {
  test("for every function form, on one line or over several", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...FUNCTIONS), fc.boolean(), (form, oneLine) => {
        const { source, line } = wrap(form, oneLine, `return ${SCHEMA};`);
        expect(rules(scan(source))).toEqual([`${line}:schema-in-function`]);
      }),
      { numRuns: 60 },
    );
  });

  test("an arrow with an expression body", () => {
    const source = `import { z } from "zod";\nexport const make = (name: string): z.ZodType =>\n  ${SCHEMA};\nexport const pick = [1].map(() => ${SCHEMA});\n`;
    expect(rules(scan(source))).toEqual(["3:schema-in-function", "4:schema-in-function"]);
  });
});

describe("Z3: a schema outside a function body is not reported", () => {
  test("for every block that is not a function body", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...BLOCKS), fc.boolean(), (form, oneLine) => {
        const statement = form[0] === "object literal" ? `${SCHEMA},` : `console.log(${SCHEMA});`;
        expect(scan(wrap(form, oneLine, statement).source)).toEqual([]);
      }),
      { numRuns: 60 },
    );
  });

  test("a getter of a recursive schema and the function given to z.lazy", () => {
    const source = [
      'import { z } from "zod";',
      "export const Node = z.object({",
      "  get children(): z.ZodArray<typeof Node> {",
      "    return z.array(Node);",
      "  },",
      "});",
      `export const Lazy = z.lazy(() => ${SCHEMA});`,
      "export const Later = z.lazy(() => {",
      `  return ${SCHEMA};`,
      "});",
      "",
    ].join("\n");
    expect(scan(source)).toEqual([]);
  });

  test("a function type in a signature does not leak out of the function", () => {
    const source = [
      'import { z } from "zod";',
      "export function on(listener: () => void): Promise<() => void> {",
      "  return Promise.resolve(listener);",
      "}",
      `export const After = ${SCHEMA};`,
      "type Make = (name: string) => unknown;",
      "export class Repo {",
      "  find(id: string): string {",
      "    return id;",
      "  }",
      "}",
      `export const Last = ${SCHEMA};`,
      "",
    ].join("\n");
    expect(scan(source)).toEqual([]);
  });

  test("control: the same schema inside a function next to them is reported", () => {
    const source = `import { z } from "zod";\nexport const Lazy = z.lazy(() => ${SCHEMA});\nexport function make(): unknown { return ${SCHEMA}; }\n`;
    expect(rules(scan(source))).toEqual(["3:schema-in-function"]);
  });
});

describe("Z4: a write to the environment is not a read", () => {
  const target = fc.constantFrom(
    "process.env.TZ",
    'process.env["TZ"]',
    "Bun.env.TZ",
    "process.env.FEATURE_FLAG",
  );
  const read = fc.constantFrom(
    "const zone = process.env.TZ;",
    'const zone = process.env["TZ"];',
    "const zone = Bun.env.TZ;",
    'if (process.env.TZ === "UTC") zone();',
    "const all = { ...process.env };",
    "const zone = import.meta.env.VITE_ZONE;",
  );
  test("an assignment alone gives no finding; a read beside it still does", async () => {
    await fc.assert(
      fc.property(target, fc.boolean(), read, (left, withRead, readLine) => {
        const source = `${left} = "UTC";\n${withRead ? readLine : "export {};"}\n`;
        expect(rules(scan(source))).toEqual(withRead ? ["2:env-read"] : []);
      }),
      { numRuns: 40 },
    );
  });
});

test("Z6: only the five constants of Vite are not a read of the environment", async () => {
  const constant = fc.constantFrom("BASE_URL", "DEV", "PROD", "MODE", "SSR");
  const part = fc.stringMatching(/^[A-Z0-9_$]{0,6}$/);
  await fc.assert(
    fc.property(fc.constantFrom("", "VITE_"), constant, part, (before, name, after) => {
      const full = `${before}${name}${after}`;
      const expected = full === name ? [] : ["1:env-read"];
      expect(rules(scan(`export const value = import.meta.env.${full};\n`))).toEqual(expected);
    }),
    { numRuns: 60 },
  );
  expect(rules(scan("export const all = import.meta.env;\n"))).toEqual(["1:env-read"]);
});

test("Z5: a folder called tests above the project changes nothing", () => {
  const outer = join(scratch, "tests", "app");
  mkdirSync(outer, { recursive: true });
  writeFileSync(
    join(outer, "probe.ts"),
    `import { z } from "zod";\nexport const make = () => z.object({ a: z.string() });\n`,
  );
  const run = spawnSync(process.execPath, [SCAN, "probe.ts", "--json"], {
    cwd: outer,
    encoding: "utf8",
  });
  expect(readFindings(run.stdout).map((finding) => finding.rule)).toEqual(["schema-in-function"]);
  const inside = join(outer, "tests");
  mkdirSync(inside, { recursive: true });
  writeFileSync(
    join(inside, "probe.ts"),
    `import { z } from "zod";\nexport const make = () => z.object({ a: z.string() });\n`,
  );
  const control = spawnSync(process.execPath, [SCAN, ".", "--json"], {
    cwd: outer,
    encoding: "utf8",
  });
  const found = readFindings(control.stdout);
  expect(found.map((finding) => finding.file)).toEqual(["probe.ts"]);
});
