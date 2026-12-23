/**
 * Laws and controls for the audits of `hono`, `auth`, `zod` and `vitest`:
 * correct code is not reported, and the fault next to it still is.
 *
 * Statements:
 *   A1  legacy-scan: `ctx.path` counts only inside the callback of a
 *       refinement or in a file that names RefinementCtx, whatever text
 *       with brackets stands in strings around it.
 *   A2  auth-audit: an empty `trustedProviders` is no finding; a filled one is.
 *   A3  auth-audit: `requireEmailVerification` is an error when it is absent
 *       or false, a warning when its value cannot be read, nothing when true.
 *   A4  hono-audit: a rule with `minMajor` is silent for an older hono, and
 *       the rules without it are not.
 *   A5  hono-audit: `streamSSE` without a catch is reported, with one it is not.
 *   A6  test-smells: `fit("name", ...)` is a focused test, a function of the
 *       project named `fit` is not.
 *   A7  escape-hatch-scan: a cast and a postfix `!` count wherever they stand;
 *       the `as` of imports, exports and mapped types does not.
 *   A8  layer-check: a `#` import that no alias covers is a finding, and one
 *       that an alias covers is an edge like a relative import.
 *   A9  bundle-leak-scan: a named variable that is not set is an input error, and
 *       a run that knew no secret says so.
 *   A10 auth-audit: options behind a spread or a variable give a warning, the
 *       same options written out without the flag an error.
 *   A11 hono-audit: exporting the running server is no second server.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/audit-scripts.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".audit-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Runs a script of the skill over the files and gives everything it printed. */
function run(script: string, files: Record<string, string>, args: readonly string[]): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  const result = spawnSync(process.execPath, [join(SKILL, "scripts", script), ...args], {
    cwd: root,
    encoding: "utf8",
  });
  expect(result.status === 0 || result.status === 1).toBe(true);
  return result.stdout;
}

const zod = (code: string) =>
  run("zod/legacy-scan.ts", { "a.ts": `import * as z from "zod";\n${code}\n` }, [".", "--json"]);
const auth = (options: string) =>
  run(
    "auth/auth-audit.ts",
    {
      "package.json": "{}",
      "a.ts": `import { betterAuth } from "better-auth";\nexport const auth = betterAuth({ ${options} });\n`,
    },
    ["--root", ".", "--json"],
  );
const hono = (version: string, code: string) =>
  run(
    "hono/hono-audit.ts",
    { "package.json": `{"dependencies":{"hono":"${version}"}}`, "a.ts": code },
    ["--root", ".", "--json"],
  );

test("A1: ctx.path is a finding only inside a refinement", async () => {
  const text = fc.stringMatching(/^[a-z() ]{0,8}$/);
  await fc.assert(
    fc.property(
      text,
      fc.constantFrom("superRefine", "refine", "check", "transform"),
      (noise, method) => {
        const lines = [
          `const s = z.string("${noise}").${method}((v, ctx) => {`,
          `  log("${noise}", ctx.path);`,
          "});",
          `log("${noise}"); hook(async (ctx) => { if (ctx.path !== "/a") return; });`,
        ];
        const lineOfFinding = /"line": (\d+),\s*"column": \d+,\s*"rule": "refinement-ctx-path"/g;
        const at = [...zod(lines.join("\n")).matchAll(lineOfFinding)].map((match) => match[1]);
        expect(at).toEqual(["3"]);
      },
    ),
    { numRuns: 25 },
  );
  expect(zod("const f = (v: string, ctx: z.RefinementCtx) => ctx.path;")).toContain(
    "refinement-ctx-path",
  );
});

test("A2: an empty list of trusted providers trusts nobody", () => {
  expect(auth("account: { accountLinking: { trustedProviders: [ ] } }")).not.toContain(
    "provider-trusted",
  );
  expect(auth('account: { accountLinking: { trustedProviders: ["x"] } }')).toContain(
    "provider-trusted",
  );
});

test("A3: verification that is absent, false, unreadable and true", () => {
  const error = "sign-up-reveals-accounts";
  const warning = "sign-up-verification-unread";
  for (const [option, expected] of [
    ["", [error]],
    ["requireEmailVerification: false", [error]],
    ["requireEmailVerification: verify", [warning]],
    ["requireEmailVerification", [warning]],
    ["requireEmailVerification: true", []],
  ] as const) {
    const out = auth(`emailAndPassword: { ${option} }`);
    expect([error, warning].filter((id) => out.includes(id))).toEqual([...expected]);
  }
});

test("A4: rules for Hono 5 are silent in a project on Hono 4", () => {
  const code = `import { createMiddleware } from "hono/factory";
import { serveStatic } from "hono/bun";
export const m = createMiddleware(async (c, next) => { z.coerce.boolean(); await next(); });
`;
  const four = hono("4.13.13", code);
  const five = hono("^5.0.5", code);
  for (const id of ["deprecated-factory-helpers", "v4-adapter-import"]) {
    expect(four).not.toContain(id);
    expect(five).toContain(id);
  }
  expect(four).toContain("coerce-boolean");
  expect(four).toContain("hono-version");
});

test("A5: a stream without a catch is reported", () => {
  const route = (body: string) =>
    `import { streamSSE } from "hono/streaming";\napp.get("/s", (c) => streamSSE(c, async (s) => { ${body} }));\n`;
  expect(hono("5.0.5", route("await s.sleep(1);"))).toContain("sse-without-catch");
  expect(hono("5.0.5", route("try { await s.sleep(1); } catch { log(); }"))).not.toContain(
    "sse-without-catch",
  );
});

test("A6: a function named fit is no focused test", () => {
  const smells = (code: string) =>
    run(
      "vitest/test-smells.ts",
      { "a.test.ts": `import { expect, test } from "vitest";\n${code}\n` },
      [".", "--json"],
    );
  const own =
    'const fit = (x: number) => x * 2;\ntest("doubles", () => {\n  expect(fit(2)).toBe(4);\n  fit(3);\n});';
  expect(smells(own)).not.toContain("focused");
  expect(smells('fit("doubles", () => {\n  expect(1).toBe(1);\n});')).toContain("focused");
});

const escapes = (code: string) =>
  run("typescript/escape-hatch-scan.ts", { "src/a.ts": `${code}\n` }, ["src", "--json"]);
const count = (code: string, kind: string) =>
  Number(new RegExp(`"${kind}": (\\d+)`).exec(escapes(code))?.[1]);

test("A7: casts and postfix marks count wherever they stand", async () => {
  for (const line of [
    "return { id: raw as UserId };",
    "export function pick(raw: string, make = raw as UserId): UserId {",
    "export const a = b as C;",
    "  value as Name",
  ])
    expect([line, count(line, "cast")]).toEqual([line, 1]);
  for (const line of [
    "import { a as b } from './x';",
    "import {\n  a as b,\n  c as d,\n} from './x';",
    "import * as z from 'zod';",
    "import d, { type a as b } from './x';",
    "export { a as b };",
    "export * as ns from './x';",
    "type M = { [K in keyof T as Exclude<K, 'a'>]: T[K] };",
    "type M = { [K in T['a'] as `x${K}`]: 1 };",
  ])
    expect([line, count(line, "cast")]).toEqual([line, 0]);
  await fc.assert(
    fc.property(
      fc.constantFrom(
        "+ 1",
        "- 1",
        "* 2",
        "/ 2",
        "> 1",
        "< 1",
        "&& b",
        "|| b",
        "?? b",
        "as B",
        "in b",
        ";",
        ")",
        ".c",
      ),
      (after) => expect(count(`f(map.get("a")! ${after}`, "non-null")).toBe(1),
    ),
  );
  for (const line of ["if (a != b) {}", "if (a !== b) {}", "if (a) !b;", "const x = !a && !b;"])
    expect([line, count(line, "non-null")]).toEqual([line, 0]);
});

test("A8: a # import is an edge or a finding, never skipped", () => {
  const layers = (aliases: string, specifier: string) =>
    run(
      "quality-gates/layer-check.ts",
      {
        "layers.json": `{"include":["src"],"layers":[{"name":"low","paths":["src/low"]},{"name":"high","paths":["src/high"]}],"aliases":${aliases}}`,
        "src/low/a.ts": `import { b } from "${specifier}";\nexport const a = b;\n`,
        "src/high/b.ts": "export const b = 1;\n",
      },
      ["--json"],
    );
  expect(layers("{}", "#app/high/b.ts")).toContain("covered by no alias");
  expect(layers('{"#app/":"src/"}', "#app/high/b.ts")).toContain('"upward"');
  expect(layers("{}", "some-package")).not.toContain('"kind"');
});

test("A9: no secret to look for is said, a missing named one is an error", () => {
  const root = mkdtempSync(join(scratch, "leak-"));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/a.js"), 'const k = "sk_live_abcdefgh123456";\n');
  const scan = (args: readonly string[], env: Record<string, string>) =>
    spawnSync(process.execPath, [join(SKILL, "scripts/vite/bundle-leak-scan.ts"), ...args], {
      cwd: root,
      encoding: "utf8",
      env: { PATH: process.env["PATH"] ?? "", ...env },
    });
  expect(scan(["--secret-name", "PAY_KEY"], {}).status).toBe(2);
  const found = scan(["--secret-name", "PAY_KEY"], { PAY_KEY: "sk_live_abcdefgh123456" });
  expect(found.status).toBe(1);
  expect(found.stdout).not.toContain("no-secret-checked");
  const none = scan([], {});
  expect([none.status, none.stdout.includes("no-secret-checked")]).toEqual([0, true]);
});

test("A10: what stands behind a spread or a variable is a warning", () => {
  /** The severities of one rule in the JSON that the audit printed. */
  const severity = (out: string, id: string) =>
    [...out.matchAll(/"rule": "([^"]+)",\s*"severity": "([^"]+)"/g)]
      .filter((match) => match[1] === id)
      .map((match) => match[2]);
  const cookie = (args: string) =>
    severity(
      run(
        "auth/auth-audit.ts",
        {
          "package.json": "{}",
          "a.ts": `import { setCookie } from "hono/cookie";\nsetCookie(${args});\n`,
        },
        ["--root", ".", "--json"],
      ),
      "session-cookie-flags",
    );
  expect(cookie('c, "session", token')).toEqual(["error"]);
  expect(cookie('c, "session", token, { maxAge: 60 }')).toEqual(["error"]);
  expect(cookie('c, "session", token, { ...flags, httpOnly: false }')).toEqual(["error"]);
  expect(cookie('c, "session", token, { ...flags, maxAge: 60 }')).toEqual(["warning"]);
  expect(cookie('c, "session", token, flags')).toEqual(["warning"]);
  const signUp = (options: string) => severity(auth(options), "sign-up-reveals-accounts");
  expect(signUp("emailAndPassword: { enabled: true }")).toEqual(["error"]);
  expect(signUp("...base, emailAndPassword: { ...base.emailAndPassword }")).toEqual(["warning"]);
  expect(signUp("emailAndPassword: passwords")).toEqual(["warning"]);
  expect(signUp("...base, emailAndPassword: { requireEmailVerification: false }")).toEqual([
    "error",
  ]);
});

test("A11: the running server may be exported, an app beside it may not", () => {
  const entry = (name: string) =>
    hono(
      "5.0.5",
      `import { Hono } from "hono";\nconst app = new Hono();\nconst server = Bun.serve({ fetch: app.fetch });\nexport default ${name};\n`,
    );
  expect(entry("server")).not.toContain("serve-and-default-export");
  expect(entry("app")).toContain("serve-and-default-export");
  expect(entry("{ fetch: app.fetch }")).toContain("serve-and-default-export");
});
