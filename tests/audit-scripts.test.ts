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
