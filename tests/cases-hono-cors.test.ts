/**
 * Laws of the rule cors-reflects-origin of scripts/hono/hono-audit.ts, as tables
 * of origin functions.
 *
 * Statements:
 *   C1  A function that compares the origin with nothing and returns it is an
 *       error, however it is written and wherever it is declared.
 *   C2  It is a warning when only one way through it has no comparison.
 *   C3  A comparison on every way that returns the origin is no finding, and
 *       neither is a call without credentials.
 *
 * Needs only Bun: SKILL_ROOT=<skill> bun test tests/cases-hono-cors.test.ts
 */
import { afterAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const HOME = mkdtempSync(join(tmpdir(), "cases-hono-cors-"));
afterAll(() => {
  rmSync(HOME, { recursive: true, force: true });
});

/** The severity of the finding in each file, or "none". */
function severities(sources: readonly string[]): Record<string, string> {
  const root = mkdtempSync(join(HOME, "p-"));
  for (const [index, text] of sources.entries())
    writeFileSync(join(root, `a${index}.ts`), `import { cors } from "hono/cors";\n${text}\n`);
  const audit = join(SKILL, "scripts/hono/hono-audit.ts");
  const { stdout } = spawnSync(process.execPath, [audit, "--root", root], { encoding: "utf8" });
  return Object.fromEntries(
    sources.map((text, index) => [
      text,
      new RegExp(`^a${index}\\.ts:\\d+  (\\w+)  cors-reflects-origin`, "m").exec(stdout)?.[1] ??
        "none",
    ]),
  );
}
const all = (sources: readonly string[], severity: string) =>
  Object.fromEntries(sources.map((text) => [text, severity]));
const cors = (origin: string) => `app.use(cors({ origin: ${origin}, credentials: true }));`;

test("C1 nothing compares the origin", () => {
  const sources = [
    ...[
      "(origin) => origin",
      "origin => origin",
      "async (origin: string, c) => origin",
      "(o) => o || null",
      '(o) => o ?? "*"',
      "(o) => (o ? o : null)",
      "(o) => (isDev ? o : null)",
      "(o) => isDev && o",
      "(o) => String(o)",
      "(o) => { if (!o) return null; return o; }",
      '(o) => { if (typeof o === "string" && o !== "") { return o } return null }',
      "(o) => { console.log(o); return o as string; }",
      "(o) => { const allowed = o || null; return allowed; }",
      "function (o) { return o; }",
      '(o) => (o.endsWith("shop.example") ? o : null)',
    ].map(cors),
    "cors({ credentials: true, origin(o) { return o; } });",
    "const same = (o: string) => o;\ncors({ origin: same, credentials: true });",
    "function same(o: string): string { return o; }\ncors({ origin: same, credentials: true });",
    "const origin = (o) => o;\ncors({ origin, credentials: true });",
    "const options = { origin: (o) => o, credentials: true };\ncors(options);",
  ];
  expect(severities(sources)).toEqual(all(sources, "error"));
});

test("C2 one way has no comparison", () => {
  const sources = [
    "(o) => { if (!list) { return isDev ? o || '*' : null; } if (!o) return null; return list.includes(o) ? o : null; }",
    "(o) => { if (!list || list.length === 0) { return o || null; } if (o && list.includes(o)) { return o; } return null; }",
    "(o) => (!list || list.includes(o) ? o : null)",
    "(o) => { if (list && !list.includes(o)) return null; return o; }",
    "(o) => { if (list.includes(o)) return o; return isDev ? o : null; }",
    "(o) => { if (isDev) return o; else if (list.has(o)) return o; else return null; }",
  ].map(cors);
  expect(severities(sources)).toEqual(all(sources, "warning"));
});

test("C3 a comparison on every way, or no credentials", () => {
  const sources = [
    ...[
      '"https://shop.example"',
      "config.CORS_ORIGINS",
      "(o) => (list.includes(o) ? o : null)",
      "(o) => (origins().includes(o) ? o : null)",
      '(o) => (o === "https://shop.example" ? o : null)',
      '(o) => (o.endsWith(".shop.example") ? o : null)',
      "(o) => (o.endsWith(`.${ROOT}`) ? o : null)",
      '(o) => (o.endsWith("https://shop.example") ? o : null)',
      "(o) => (/^https:\\/\\/\\w+\\.shop\\.example$/.test(o) ? o : null)",
      "(o) => (o && list.has(o) ? o : null)",
      "(o) => list.find((it) => it === o)",
      "(o) => (o in known ? o : null)",
      "(o) => (known[o] ? o : null)",
      "async (o) => ((await isAllowed(o)) ? o : null)",
      "(o) => { if (!o || !list.includes(o)) return null; return o; }",
      "(o) => { if (o && !list.includes(o)) return null; return o; }",
      "(o) => { if (o !== HOME) { throw new Error('no') } return o; }",
      "(o) => { if (isBlocked(o)) return null; return o; }",
      "(o) => { const ok = list.includes(o); return ok ? o : HOME; }",
      "(o) => { const { host } = new URL(o)\n const is = host === HOST\n if (is) return o\n return null }",
      "(o) => { const url = new URL(o); if (url.hostname === HOST) return o; return null; }",
      "(o) => { for (const it of list) if (it === o) return o; return null; }",
      "(o) => { try { if (list.has(new URL(o).host)) return o; } catch { return null; } return null; }",
      "(o) => { switch (o) { case HOME: return o; default: return null; } }",
    ].map(cors),
    "cors({ origin: (o) => o });",
    "cors({ origin: (o) => o, credentials: false });",
    "function safe(o: string) { return list.has(o) ? o : null; }\ncors({ origin: safe, credentials: true });",
  ];
  expect(severities(sources)).toEqual(all(sources, "none"));
});
