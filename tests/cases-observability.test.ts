/**
 * Named cases for the scripts of the topic `observability`: what a real project
 * writes and a pattern misses, next to correct code that looks alike.
 *
 *   1  log-scan finds each fault in every spelling of the table, also next to
 *      JSX text and a division, and reports none of the look-alikes. It says
 *      what it left out and refuses a rule that would check nothing.
 *   2  log-lines-check: one fault, one finding; a redacted value, a frame of a
 *      stack and a sentence are none. A run without a request event says so.
 *   3  symbolicate: a place without a source has no position; index maps, a
 *      source root and addresses with brackets are read.
 *
 * Run: see tests/observability-scripts.test.ts.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (name: string): string => join(SKILL, "scripts/observability", name);
const RULES = join(SKILL, "assets/observability/scan-rules.json");

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-observability-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function folder(files: Readonly<Record<string, string>>): string {
  counter += 1;
  const root = join(scratch, `p${counter}`);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

function run(name: string, args: readonly string[]) {
  const command = [script(name), ...args];
  const { status, stdout, stderr } = spawnSync("bun", command, { encoding: "utf8" });
  return { code: status, out: stdout, err: stderr };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function findingsOf(out: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(out);
  const list = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(list)) throw new Error(`no findings in ${out}`);
  return list.filter(isRecord);
}

/** Scans every source as a file of its own and returns the rules that each one breaks. */
function scanEach(sources: readonly string[], ending = "tsx"): Record<string, string[]> {
  const name = (index: number) => `src/c${index}.${ending}`;
  const root = folder(Object.fromEntries(sources.map((text, index) => [name(index), text])));
  const found = findingsOf(run("log-scan.ts", ["--root", root, "--json"]).out);
  return Object.fromEntries(
    sources.map((text, index) => [
      text,
      found.filter(({ file }) => file === name(index)).map(({ rule }) => String(rule)),
    ]),
  );
}

const each = (sources: readonly string[], rules: readonly string[]) =>
  Object.fromEntries(sources.map((text) => [text, [...rules]]));

const OTEL = 'import { metrics } from "@opentelemetry/api";\n';

const FOUND: Readonly<Record<string, readonly string[]>> = {
  "console-call": [
    "const A = () => <p>Press ` to open</p>;\nconsole.log(1);",
    "const A = () => <div><b>Hi</b>{f(() => console.log(1))}</div>;",
    "const A = () => <><Icon size={16} /><button onClick={() => console.log(1)} /></>;",
    "const A = () => <p>Don't {f(() => console.log(1))}</p>;",
    'const A = () => <p title="it\'s">see http://x.y {console.log("x")}</p>;',
    "const f = <T,>(x: T) => x;\nconst g = `a`;\nconsole.log(g);",
    "const r = n! / 2 + n++ / 2; console.log(r); // half",
    "if (x) /`/.test(y);\nconsole.log(1);",
    'globalThis.console.log("x");',
    'console?.log("x");',
    'console["log"]("x");',
    'console.group("x");',
    "p.catch(console.error);",
    'f(...console.log("x"));',
    'console\n  .log("x");',
  ],
  "empty-catch": [
    "p.catch(function () {});",
    "// Loads the page.\nwork().catch(() => {});",
    "p.catch((): void => {});",
    "p?.catch?.(() => {});",
    "p\n  .catch(async function named(e: unknown): Promise<void> {});",
  ],
  "swallowed-error": [
    "p.catch((e: unknown): Result | null => { return null; });",
    "p.catch<null>(() => null);",
    // Each of them chooses a fallback, whichever it is.
    "p.catch(() => undefined);",
    "p.catch(() => void 0);",
    "p.catch(() => { return; });",
    "p.catch(() => ({}));",
    "try { a(); } catch (error) { setState({ error: true }); }",
    "try { a(); } catch (error) { state.error = true; }",
  ],
  "logged-and-rethrown": ["try { a(); } catch (e) { log.warn('x', { a: {} }, e); throw e; }"],
  "secret-logged": [
    'logger?.info("x", { password });',
    'this.log!.info("x", { password });',
    'this._logger.info("x", { password });',
    'requestLogger.info("x", { password });',
    "const l = log.child({ password });",
    'log.info("x", { a: c.req.header("authorization") });',
    'log.info("x", { h: req.headers.get("authorization") });',
    'log.info("x", { a: process.env["API_KEY"] });',
    'log.info("x", { ["password"]: p });',
    'log.info("x", { otp, count });',
    'log.info("x", { pin: value });',
  ],
  "whole-object-logged": [
    "const l = log.child({ req });",
    'log.info("x", { env: process.env });',
    'const env = parse(process.env);\nlog.info("x", { env });',
    'logger\n  .info("x", { req });',
    'log.info("x", { r: req as any });',
    'log.info("x", { r: ctx.req! });',
    'log.info("x", { r: ctx?.request });',
    'log.info("x", { r: c.req.raw });',
    'log.info("x", { h: c.req.header() });',
    'log.info("x", { r: req ?? null });',
    'log.info("x", { r: known ? req : null });',
    'log.info("x", { h: Object.fromEntries(req.headers.entries()) });',
  ],
  "error-message-only": ['log.error("x", { reason: error.message });'],
  "metric-attribute-without-limit": [
    `${OTEL}counter.add(1, { "userId": u });`,
    `${OTEL}counter.add(1, { route, "user.id": u });`,
    `${OTEL}this.counter?.add(1, { userId });`,
    `${OTEL}m.createCounter("a").add(1, { userId });`,
    `${OTEL}hist.record(d, { a: f({ b: 1 }), userId });`,
    'const { metrics } = require("@opentelemetry/api");\ncounter.add(1, { userId });',
  ],
};

const FINE = [
  'const A = () => <code>console.log("x")</code>;',
  'const A = () => <pre>try to catch {"{ }"}</pre>;',
  "type F = <T>(x: T) => void;\nconst s = 'console.log(1)';",
  "if (a) /console.log(x)/.test(b);",
  'vm.console.log("x"); myconsole.log("x");',
  "p.catch((e) => { setError(e); });",
  "p.catch((error) => show({ error }));",
  "p.catch((error) => ({ ...error }));",
  "p.catch(() => /* absent is fine */ null);",
  "work()\n  // The next scroll retries it.\n  .catch(() => {});",
  "p.catch(\n  // absent is fine\n  () => null,\n);",
  'const s = z.string().min(1).catch(() => "x");',
  "try { a(); } catch (e) { if (e instanceof X) { log.warn('x', {}, e); return null; } throw e; }",
  'catalog.info("x", { password }); blog.info("x", { req }); Math.log(token);',
  'log.info("x", { method: req.method, status: res.status, request: requestId });',
  "const env = process.env.NODE_ENV || 'dev';\nlog.info('x', { env, port });",
  "try { a(); } catch (e) { b().catch((e2) => log.error('x', {}, e2)); throw e; }",
  "#!/usr/bin/env bun\nconsole.log(1);",
  'log.info("x", { known: req ? 1 : 0, headers: req.headers.size });',
  'log.info("x", { known: Boolean(token), set: !!user.password, sent: password !== undefined });',
  'log.info("x", { known: Boolean(c.req.header("authorization")) });',
  'log.info("x", { missing: ["password"], pinned, shipping, author });',
  'log.info("x", { input_tokens: u.input_tokens, outputTokens });',
  'log.error("x", { reason: error.message }, error);',
  `${OTEL}counter.add(1, { valid: true, route, paid });`,
  `${OTEL}queue.add("mail", { userId });`,
  `${OTEL}counter.add(1, { "http.route": route, plan: planOf({ userId }) });`,
];

describe("log-scan", () => {
  test.each(Object.entries(FOUND))("%s is found in every spelling", (rule, sources) => {
    expect(scanEach(sources)).toEqual(each(sources, [rule]));
  });

  test("correct code that looks alike is not reported", () => {
    expect(scanEach(FINE)).toEqual(each(FINE, []));
    const cast = "const a = <T>value;\nconst b = '</T>';\nconsole.log(1);";
    expect(scanEach([cast], "ts")).toEqual({ [cast]: ["console-call"] });
  });

  test("a console call is a warning, with a secret in it an error too", () => {
    const print = (...list: string[]) => list.map((it) => `console.log(${it});`);
    const secrets = print("`code ${o.otp}`", '"code", otp', '"a", apiToken');
    const whole = print("req", '"env", process.env', "request.headers");
    const fine = print(
      "`pass=${pass} fail=${n}`",
      "maskUrl(databaseUrl)",
      "logNumber(x.passwords)",
    );
    const both = { ...each(secrets, ["secret-logged"]), ...each(whole, ["whole-object-logged"]) };
    for (const [text, rules] of Object.entries(both)) both[text] = [...rules, "console-call"];
    const sources = [...secrets, ...whole, ...fine];
    expect(scanEach(sources)).toEqual({ ...both, ...each(fine, ["console-call"]) });
    const tool = run("log-scan.ts", ["--root", folder({ "scripts/a.ts": secrets.join("\n") })]);
    expect(tool.out).not.toContain("secret-logged");
  });

  test("the module of the logger, a story and a seed may print", () => {
    const names = ["src/logger.ts", "src/a.stories.tsx", "prisma/seed/user.ts", "src/catalog.ts"];
    const root = folder(Object.fromEntries(names.map((name) => [name, "console.log(1);\n"])));
    const { out } = run("log-scan.ts", ["--root", root, "--json"]);
    expect(findingsOf(out)).toMatchObject([{ file: "src/catalog.ts" }]);
  });

  test("tests are left out and counted, and a link to a folder is followed once", () => {
    const root = folder({
      "src/__tests__/a.ts": "console.log(1);\n",
      "src/a.ts": "export {};\n",
      "shared/b.ts": "console.log(1);\n",
    });
    symlinkSync(join(root, "shared"), join(root, "src/shared"));
    symlinkSync(join(root, "src"), join(root, "src/loop"));
    const linked = run("log-scan.ts", ["--root", join(root, "src"), "--json"]);
    expect(JSON.parse(linked.out)).toMatchObject({ exempt: 1, warnings: 1 });
    expect(`${linked.code} ${linked.err}`).toMatch(/^0 .*1 files are tests/s);
    expect(findingsOf(linked.out)).toMatchObject([{ rule: "console-call" }]);
    const all = findingsOf(run("log-scan.ts", ["--root", root, "--json"]).out);
    expect(all).toMatchObject([{ file: "shared/b.ts" }]);
  });

  const rule = '"kind": "line",\n      "pattern":';
  test.each([
    ["no pattern", rule, '"kind": "line",\n      "patern":'],
    ["a wrong pattern", `${rule} "`, `${rule} "(`],
    ["no forbid", '"forbid": ["$SECRET"],\n      "forbidInStrings"', '"forbiden"'],
  ])("a rule with %s is an input error", (_, from, to) => {
    const text = readFileSync(RULES, "utf8");
    expect(text).toContain(from);
    const root = folder({ "a.ts": "export {};\n", "rules.json": text.replace(from, () => to) });
    const { code, err } = run("log-scan.ts", ["--root", root, "--rules", join(root, "rules.json")]);
    expect({ code, trace: err.includes("    at ") }).toEqual({ code: 2, trace: false });
  });

  test("a file that cannot be read is an input error with its path", () => {
    const root = folder({ "a.ts": "export {};\n" });
    symlinkSync(join(root, "nowhere"), join(root, "b.ts"));
    const { code, err } = run("log-scan.ts", ["--root", root]);
    expect(code).toBe(2);
    expect(err).toMatch(/^log-scan: cannot read .*b\.ts/);
  });
});

const same = { level: "info", event: "http.request", service: "api", release: "1" };
const request = { requestId: "r1", route: "/a/:id", outcome: "ok", status: 200 };
const goodLine = { ...same, ...request, time: "2026-01-01T00:00:00.000Z" };
const failed = { outcome: "failed", status: 500 };
const deep = Array.from({ length: 200 }).reduce<unknown>((inner) => [inner], 1);

function check(line: Readonly<Record<string, unknown>>, ...args: readonly string[]) {
  const file = join(folder({ "app.log": `${JSON.stringify(line)}\n` }), "app.log");
  return run("log-lines-check.ts", [file, "--json", ...args]);
}

describe("log-lines-check", () => {
  test.each<[string, Readonly<Record<string, unknown>>]>([
    ["secret-text", { m: ["postgres://u:p4ss@h/db"] }],
    ["secret-text", { a: [["no user ann@example.com"]] }],
    ["secret-text", { m: "postgres://u:p4/s@s@h/db" }],
    ["secret-text", { m: "-----BEGIN PGP PRIVATE KEY BLOCK-----" }],
    ["secret-text", { m: "sent Bearer abcdefghijk1 to it" }],
    ["secret-key", { otp: "123456" }],
    ["secret-key", { credentials: { a: ["[redacted]", "x1"] } }],
    ["raw-path", { route: "/a/507f1f77bcf86cd799439011" }],
    ["raw-path", { route: "/a/01ARZ3NDEKTSV4RRFFQ69G5FAV/b" }],
    ["raw-path", { route: "/a/V1StGXR8_Z5jdHi6B-myT" }],
    ["raw-path", { route: "/a/123.json" }],
    ["failure-without-error", { ...failed, errorCode: "" }],
    ["failure-without-error", { ...failed, errorCode: null }],
    ["missing-field", { time: "user 5" }],
    ["missing-field", { time: "12/21/2026" }],
    ["missing-field", { service: "  " }],
    ["too-deep", { deep }],
  ])("%s: %j", (rule, change) => {
    const { code, out } = check({ ...goodLine, ...change });
    const rules = findingsOf(out).map((item) => item["rule"]);
    expect({ code, rules }).toEqual({ code: 1, rules: [rule] });
  });

  test.each<[Readonly<Record<string, unknown>>]>([
    [{ password: "[REDACTED]", token: "***", secret: "", email: null }],
    [{ cookies: [], tokens: ["[redacted]"], credentials: { a: "[redacted]" } }],
    [{ err: { stack: "render@main.min.js:1:20" }, m: "/img/logo@2x.png" }],
    [{ m: "git@github.com:org/repo.git", n: "http://localhost:3000/@ann" }],
    [{ m: "the bearer authentication failed", n: "basic settings are missing" }],
    [{ route: "/a/:lang?/b/:id?", time: "2026-01-01T00:00:00+02:00" }],
    [{ route: "/a/annual-report-of-2024/:id{[0-9]+}" }],
  ])("%j is good", (change) => {
    expect(check({ ...goodLine, ...change })).toMatchObject({ code: 0 });
  });

  test("a run without a request event says so", () => {
    const { code, out } = check({ ...goodLine, event: "x.y" });
    expect([code, JSON.parse(out)]).toMatchObject([0, { requestEvents: 0 }]);
    expect(check(goodLine, "--event", "typo")).toMatchObject({ code: 2 });
  });
});

describe("symbolicate", () => {
  const map = { version: 3, sources: ["src/a.ts"], mappings: "AAAA,C" };
  const index = { version: 3, sections: [{ offset: { line: 1, column: 4 }, map }] };
  test.each<[string, unknown, string, number, string]>([
    ["a.js", map, "at f (https://x.io/a.js:1:1)", 0, "at src/a.ts:1:1 "],
    ["a.js", map, "at f (https://x.io/a.js:1:5)", 1, "at f (https://x.io/a.js:1:5)"],
    ["a.js", { ...map, sources: [null] }, "at f (a.js:1:1)", 1, "at f (a.js:1:1)"],
    ["a.js", { ...map, sourceRoot: "lib" }, "f@https://x.io/a.js:1:1", 0, "at lib/src/a.ts:1:1 "],
    ["a.js", index, "at f (https://x.io/a.js:2:5)", 0, "at src/a.ts:1:1 "],
    ["(shop)/a.js", map, "at f (https://x.io/(shop)/a.js:1:1)", 0, "at src/a.ts:1:1 "],
    ["[id]/a.js", map, "at f (https://x.io/%5Bid%5D/a.js:1:1)", 0, "at src/a.ts:1:1 "],
  ])("%s with %j: %s", (file, content, frame, code, shown) => {
    const root = folder({ [`${file}.map`]: JSON.stringify(content), "stack.txt": `${frame}\n` });
    const result = run("symbolicate.ts", ["--maps", root, join(root, "stack.txt")]);
    expect(result.out).toContain(shown);
    expect(result.code).toBe(code);
  });

  test("a map for another folder is named, and a folder as input is an input error", () => {
    const frame = "f@https://cdn.io/lib/a.js:1:1";
    const root = folder({ "a.js.map": JSON.stringify(map), "stack.txt": frame });
    const { err } = run("symbolicate.ts", ["--maps", root, join(root, "stack.txt")]);
    expect(err).toContain("lib/a.js was read with a.js.map");
    expect(run("symbolicate.ts", ["--maps", root, root]).code).toBe(2);
  });
});
