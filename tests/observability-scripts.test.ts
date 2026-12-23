/**
 * Laws and controls for the scripts of the topic `observability`.
 *
 * Statements:
 *   O1  log-scan: a trigger inside a comment, a string or a regular
 *       expression literal never changes the findings; the same trigger as
 *       code is always reported, also inside `${ }` of a template literal.
 *   O2  log-scan: a handler that ignores the error is reported exactly when
 *       it does not use, log or throw the error and has no comment.
 *   O6  log-scan: a console call is left out in a declared command line
 *       program only, wherever the package stands in the project; the other
 *       rules still read the program, and its name is printed.
 *   O3  log-lines-check: a value under the name of a secret is reported at
 *       any depth and in any spelling, and the report never holds the value.
 *       The same line with the value redacted is good.
 *   O4  log-lines-check: a line that is not a JSON object is reported with
 *       its number, wherever it stands.
 *   O5  symbolicate: for a minified bundle, the first frame of a thrown error
 *       becomes the line of the `throw` in the source, whatever stands above
 *       it.
 *
 *   O7  redact.ts (a template): the parameters of a query error made by the
 *       real Drizzle never reach the output, however deep the error is
 *       wrapped, whatever name its field has.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/observability-scripts.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { sqliteTable, text as textColumn } from "drizzle-orm/sqlite-core";
import { drizzle } from "drizzle-orm/sqlite-proxy";
import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCAN = join(SKILL, "scripts/observability/log-scan.ts");
const LINES = join(SKILL, "scripts/observability/log-lines-check.ts");
const SYMBOLICATE = join(SKILL, "scripts/observability/symbolicate.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".observability-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function folder(files: Readonly<Record<string, string>>): string {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  mkdirSync(root, { recursive: true });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function run(script: string, args: readonly string[]): { code: number; out: string } {
  const result = spawnSync("bun", [script, ...args], { encoding: "utf8" });
  if (result.status === 2) throw new Error(`${script} refused the input: ${result.stderr}`);
  return { code: result.status ?? -1, out: result.stdout };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `rule:line` of every finding of a JSON report. */
function rulesOf(out: string): string[] {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings)) throw new Error(`no findings list in: ${out}`);
  return findings.flatMap((item: unknown) =>
    isRecord(item) ? [`${String(item["rule"])}:${String(item["line"])}`] : [],
  );
}

/** The findings of one source file. */
const scan = (source: string, path = "src/a.ts"): string[] =>
  rulesOf(run(SCAN, ["--root", folder({ [path]: source }), "--json"]).out);

const checkLines = (lines: readonly string[]) => {
  const root = folder({ "app.log": `${lines.join("\n")}\n` });
  return run(LINES, [join(root, "app.log"), "--json"]);
};

const TRIGGERS = [
  ["console.log(value);", "console-call"],
  ["log.info('x', { request });", "whole-object-logged"],
  ["c.var.log.warn('x', { userPassword });", "secret-logged"],
  ["work().catch(() => {});", "empty-catch"],
  ["try { work(); } catch { value = 1; }", "swallowed-error"],
  ["log.error('x', { why: error.message });", "error-message-only"],
] as const;

/** Text without what would end a comment, a string or a regular expression early. */
const noise = fc.stringMatching(/^[a-z (){},;:=]{0,20}$/);

/** Each run starts a program one or two times: far above the default of 5 s. */
const SLOW = 60_000;

describe("log-scan", () => {
  test(
    "O1 comments, strings and regex literals never hide or invent a finding",
    async () => {
      await fc.assert(
        fc.property(
          fc.constantFrom(...TRIGGERS),
          noise,
          fc.constantFrom<(text: string) => string>(
            (text) => `// ${text}`,
            (text) => `/* ${text}\n ${text} */`,
            (text) => `const s = ${JSON.stringify(text)};`,
            (text) => `const t = \`${text}\`;`,
            (text) => `const r = /${text.replaceAll(/[/()[\]{}.*+?|\\$^]/g, "\\$&")}/;`,
          ),
          ([trigger, rule], text, hide) => {
            const hidden = `${hide(`${text} ${trigger}`)}\n`;
            expect(scan(hidden)).toEqual([]);
            const line = hidden.split("\n").length;
            expect(scan(`${hidden}${trigger}\n`)).toEqual([`${rule}:${line}`]);
          },
        ),
        { numRuns: 60 },
      );
      expect(scan("const t = `a ${console.log(1)} b`;\n")).toEqual(["console-call:1"]);
    },
    SLOW,
  );

  test(
    "O2 a handler is reported exactly when the error ends there without a reason",
    async () => {
      const body = fc.constantFrom(
        { text: "", ends: true },
        { text: "value = 1;", ends: true },
        { text: "return undefined;", ends: true },
        { text: "value = 'log error throw';", ends: true },
        { text: "return fail(NAME);", ends: false },
        { text: "throw new Error('x', { cause: NAME });", ends: false },
        { text: "log.error('x', {}, NAME);", ends: false },
      );
      const shape = fc.constantFrom<(name: string, inside: string) => string>(
        (name, inside) => `try { work(); } catch (${name}) { ${inside} }`,
        (name, inside) => `try { work(); } catch (${name}: unknown) {\n  ${inside}\n}`,
        (name, inside) => `work().catch((${name}) => { ${inside} });`,
        (name, inside) => `work().catch(async (${name}: unknown) => {\n${inside}\n});`,
      );
      await fc.assert(
        fc.property(
          body,
          shape,
          fc.constantFrom("e", "error", "$cause"),
          fc.boolean(),
          ({ text, ends }, wrap, name, hasComment) => {
            const reason = hasComment ? "/* a missing cache entry is fine */ " : "";
            const source = wrap(name, `${reason}${text.replace("NAME", () => name)}`);
            const reported = scan(`function f() {\n${source}\n}\n`).length > 0;
            expect(reported).toBe(ends && !hasComment);
          },
        ),
        { numRuns: 60 },
      );
    },
    SLOW,
  );

  test("named cases: near misses of the rules for calls", () => {
    const fine = [
      "log.info('note.created', { requestId, status: response.status, hasToken: true });",
      "log.info('model.called', { inputTokens: 5, outputTokens });",
      "log.warn('sign_in.refused', { reason: 'wrong password, no token' });",
      "logger.error('job.run', { job }, error);",
      "catalog.info(request);",
    ].join("\n");
    expect(scan(fine)).toEqual([]);
    expect(scan("log.info('x', { 'set-cookie': value });\n")).toEqual(["secret-logged:1"]);
    expect(scan("log.info(`note ${id} created`);\n")).toEqual(["event-name-with-values:1"]);
    expect(scan("try { a(); } catch (e) { log.error('x', {}, e); throw e; }\n")).toEqual([
      "logged-and-rethrown:1",
    ]);
    // Logged and ended in one branch, thrown in the other: one line per error.
    const branch = (end: string) =>
      `try { a(); } catch (e) { if (known(e)) { log.error(\`x \${e.id}\`); ${end} } throw e; }\n`;
    expect(scan(branch("process.exit(2);"))).not.toContain("logged-and-rethrown:1");
    expect(scan(branch("return;"))).not.toContain("logged-and-rethrown:1");
    expect(scan(branch(""))).toContain("logged-and-rethrown:1");
    expect(scan("console.log('usage');\n", "scripts/tool.ts")).toEqual([]);
  });

  test("named cases: a metric attribute", () => {
    const metric = (attributes: string) =>
      `import { metrics } from "@opentelemetry/api";\ncounter.add(1, { ${attributes} });\n`;
    expect(scan(metric("route, status"))).toEqual([]);
    expect(scan(metric("route, userId"))).toEqual(["metric-attribute-without-limit:2"]);
    expect(scan(metric("path: c.req.path"))).toEqual(["metric-attribute-without-limit:2"]);
  });

  test(
    "O6 only the declared programs may print text",
    async () => {
      const print = "console.log(1);\nwork().catch(() => {});\n";
      const declared = ["src/db/migrate.ts", "src/db/seed.ts"];
      const near = [
        "src/migrate.ts",
        "src/db/migrate-all.ts",
        "old-src/db/seed.ts",
        "src/db/db.ts",
      ];
      await fc.assert(
        fc.property(
          fc.constantFrom("", "apps/api/", "server/"),
          fc.constantFrom(...declared),
          fc.constantFrom(...near),
          (prefix, program, other) => {
            const path = `${prefix}${program}`;
            const { out } = run(SCAN, ["--root", folder({ [path]: print }), "--json"]);
            expect(rulesOf(out)).toEqual(["empty-catch:2"]);
            expect(JSON.parse(out)).toMatchObject({ programs: [path] });
            expect(scan(print, `${prefix}${other}`)).toEqual(["empty-catch:2", "console-call:1"]);
          },
        ),
        { numRuns: 12 },
      );
    },
    SLOW,
  );

  test("the exit code follows the severity, and --ignore leaves a folder out", () => {
    const root = folder({
      "src/cli/a.ts": "work().catch(() => {});\n",
      "src/b.ts": "try { a(); } catch { value = 1; }\n",
    });
    expect(run(SCAN, ["--root", root]).code).toBe(1);
    expect(run(SCAN, ["--root", root, "--ignore", "src/cli"]).code).toBe(0);
    expect(run(SCAN, ["--root", root, "--ignore", "src/cli", "--strict"]).code).toBe(1);
  });
});

const goodLine = {
  level: "info",
  time: "2026-01-01T00:00:00.000Z",
  event: "http.request",
  service: "api",
  release: "1",
  requestId: "r1",
  route: "/api/notes/:id",
  outcome: "ok",
  status: 200,
};

describe("log-lines-check", () => {
  test(
    "O3 a value under the name of a secret is reported and not printed",
    async () => {
      await fc.assert(
        fc.property(
          fc.constantFrom("password", "user_password", "API-KEY", "accessToken", "Set-Cookie"),
          fc.array(fc.constantFrom("inner", "list"), { maxLength: 5 }),
          fc.stringMatching(/^[a-z0-9]{16,24}$/),
          (key, path, value) => {
            const wrap = (inside: unknown) =>
              path.reduce<unknown>((deep, step) => (step === "list" ? [deep] : { deep }), inside);
            const line = (inside: unknown) => JSON.stringify({ ...goodLine, data: wrap(inside) });
            const bad = checkLines([line({ [key]: value })]);
            expect(rulesOf(bad.out)).toEqual(["secret-key:1"]);
            expect(bad.out).not.toContain(value);
            expect(checkLines([line({ [key]: "[redacted]" })]).code).toBe(0);
          },
        ),
        { numRuns: 40 },
      );
    },
    SLOW,
  );

  test(
    "O4 a line that is not JSON is reported with its number",
    async () => {
      await fc.assert(
        fc.property(
          fc.nat({ max: 6 }),
          fc.constantFrom("listening on 3000", "[1]", "42", '{"level":', "    at f (a.ts:1:1)"),
          (before, text) => {
            const lines = Array.from({ length: 7 }, (_, index) =>
              JSON.stringify({ ...goodLine, requestId: `r${index}` }),
            );
            expect(checkLines(lines).code).toBe(0);
            const { code, out } = checkLines(lines.toSpliced(before, 0, text));
            expect({ code, rules: rulesOf(out) }).toEqual({
              code: 1,
              rules: [`not-json:${before + 1}`],
            });
          },
        ),
        { numRuns: 30 },
      );
    },
    SLOW,
  );

  test("named cases: one fault in a line, one finding", () => {
    const cases: readonly (readonly [Readonly<Record<string, unknown>>, string])[] = [
      [{ level: 30 }, "missing-field:1"],
      [{ time: "yesterday" }, "missing-field:1"],
      [{ release: undefined }, "missing-field:1"],
      [{ note: "sent Bearer abcdefghijkl" }, "secret-text:1"],
      [{ note: "postgres://app:hunter2@db/app" }, "secret-text:1"],
      [{ note: "mail to ann@example.com" }, "secret-text:1"],
      [{ route: "/api/notes/42" }, "raw-path:1"],
      [{ outcome: "failed", status: 500 }, "failure-without-error:1"],
    ];
    for (const [change, finding] of cases) {
      const { out } = checkLines([JSON.stringify({ ...goodLine, ...change })]);
      expect(rulesOf(out)).toEqual([finding]);
    }
    const twice = checkLines([JSON.stringify(goodLine), JSON.stringify(goodLine)]);
    expect(rulesOf(twice.out)).toEqual(["repeated-request:2"]);
  });
});

/** Builds a minified bundle whose `boom` throws at a known line; returns the folder and the stack. */
async function throwingBundle(above: readonly string[]) {
  const source = [
    ...above,
    "function boom(value: { deep?: { x: number } }): number {",
    "  if (value.deep === undefined) {",
    '    throw new TypeError("no deep value");',
    "  }",
    "  return value.deep.x;",
    "}",
    "let stack = '';",
    "try { boom({}); } catch (error) { stack = error instanceof Error ? error.stack ?? '' : ''; }",
    "console.log(stack);",
  ];
  const root = folder({ "src/entry.ts": source.join("\n") });
  const built = await Bun.build({
    entrypoints: [join(root, "src/entry.ts")],
    outdir: join(root, "dist/assets"),
    minify: true,
    // Without the comment in the bundle, so Bun does not resolve the stack itself.
    sourcemap: "external",
  });
  if (!built.success) throw new Error("the bundle did not build");
  const { stdout } = spawnSync("bun", [join(root, "dist/assets/entry.js")], { encoding: "utf8" });
  const first = stdout.split("\n").slice(0, 2).join("\n");
  const stack = first.replace(join(root, "dist"), "https://app.example.com");
  return { root, stack, line: above.length + 3 };
}

describe("symbolicate", () => {
  test(
    "O5 the first frame becomes the line of the throw",
    async () => {
      const filler = fc.constantFrom(
        "",
        "// a comment",
        "globalThis.name = 'filler';",
        "globalThis.length = [1, 2].map((item) => item + 1).length;",
        "/* two\nlines */",
      );
      await fc.assert(
        fc.property(fc.array(filler, { maxLength: 12 }), async (above) => {
          const lines = above.length === 0 ? [] : above.join("\n").split("\n");
          const { root, stack, line } = await throwingBundle(lines);
          const file = join(root, "stack.txt");
          writeFileSync(file, stack);
          const { code, out } = run(SYMBOLICATE, ["--maps", join(root, "dist"), file]);
          expect(out).toContain(`src/entry.ts:${line}:`);
          expect(code).toBe(0);
        }),
        { numRuns: 20 },
      );
    },
    SLOW,
  );

  test("reads the stack of a log line, and says which frame has no map", async () => {
    const { root, stack, line } = await throwingBundle([]);
    const other = "    at g (https://cdn.example.com/other.js:1:5)";
    const file = join(root, "line.json");
    writeFileSync(file, JSON.stringify({ event: "browser.error", stack: `${stack}\n${other}` }));
    const { code, out } = run(SYMBOLICATE, ["--maps", join(root, "dist"), file]);
    expect(out).toContain(`src/entry.ts:${line}:`);
    expect(out).toContain(other);
    expect(code).toBe(1);
  });
});

test("O7 the parameters of a real query error never reach the output", async () => {
  const loaded: unknown = await import(join(SKILL, "templates/observability/server/src/redact.ts"));
  const toLogFields = isRecord(loaded) ? loaded["toLogFields"] : undefined;
  if (typeof toLogFields !== "function") throw new Error("redact.ts has no toLogFields");
  const people = sqliteTable("people", { id: textColumn().primaryKey(), note: textColumn() });
  const db = drizzle(async () => {
    throw new Error("the database is locked");
  });
  const opaque = fc.string({ unit: fc.constantFrom(..."nopqrstuvw".split("")), minLength: 12 });
  const field = fc.constantFrom("error", "cause", "err", "context");
  await fc.assert(
    fc.property(opaque, fc.array(field, { maxLength: 4 }), async (value, wrappers) => {
      const thrown: unknown = await db
        .insert(people)
        .values({ id: "1", note: value })
        .catch((error: unknown) => error);
      // The witness: the error of the library does hold the value.
      expect(String(thrown)).toContain(value);
      const wrapped = wrappers.reduce<unknown>(
        (inner, name) => Object.assign(new Error(`failed: ${String(inner)}`), { [name]: inner }),
        thrown,
      );
      const printed: unknown = Reflect.apply(toLogFields, undefined, [{ error: wrapped }]);
      expect(printed).toBeDefined();
      expect(JSON.stringify(printed)).not.toContain(value);
    }),
    { numRuns: 200 },
  );
});
