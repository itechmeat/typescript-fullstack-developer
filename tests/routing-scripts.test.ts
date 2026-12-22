/**
 * Laws and controls for the scripts of the topic `routing`.
 *
 * Statements:
 *   R1  route-audit: every rule reports its seeded violation, also with any
 *       comment, string or closing tag before it on the same line, and does
 *       not report the same text inside a comment.
 *   R2  route-audit: the corrected form of each violation is not reported.
 *   R3  route-tree-check: for every set of routes, the tree that the
 *       generator of the router writes matches the files, in both quote
 *       styles.
 *   R4  route-tree-check: after one route file is deleted, added or given
 *       another path, exactly that file is reported.
 *   R5  fallback-check: a right server passes; a server with one fault
 *       fails exactly the check of that fault. A server error is a fault,
 *       not a refusal.
 *
 * Run from a scratch project that has fast-check, @tanstack/react-router and
 * @tanstack/router-plugin installed (the plugin brings
 * @tanstack/router-generator):
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/routing-scripts.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import { Generator, getConfig } from "@tanstack/router-generator";
import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const AUDIT = join(SKILL, "scripts/routing/route-audit.ts");
const TREE = join(SKILL, "scripts/routing/route-tree-check.ts");
const FALLBACK = join(SKILL, "scripts/routing/fallback-check.ts");
const RULES = join(SKILL, "assets/routing/audit-rules.json");
/** Each run of a law starts scripts several times: well above the default 5 s. */
const LAW_MS = 60_000;

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".routing-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The objects of one list in the JSON output of a script. */
function listOf(out: string, key: string): Record<string, unknown>[] {
  const parsed: unknown = JSON.parse(out);
  const list = isRecord(parsed) ? parsed[key] : undefined;
  if (!Array.isArray(list)) throw new Error(`no ${key} in: ${out}`);
  return list.filter(isRecord);
}

let counter = 0;
function project(files: Readonly<Record<string, string>>): string {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

function run(script: string, args: readonly string[]): { code: number; out: string } {
  const result = spawnSync("bun", [script, ...args, "--json"], { encoding: "utf8" });
  if (result.status === 2) throw new Error(`${script} refused the input: ${result.stderr}`);
  return { code: result.status ?? -1, out: result.stdout };
}

// --- route-audit ------------------------------------------------------------

const IMPORT = 'import { x } from "@tanstack/react-router";\n';

/** Rules that one line of one file decides. */
const LINES = [
  {
    rule: "redirect-not-thrown",
    bad: 'if (user === null) redirect({ to: "/in" });',
    good: 'if (user === null) throw redirect({ to: "/in" });',
  },
  {
    rule: "navigate-in-effect",
    bad: 'useEffect(() => { if (!user) navigate({ to: "/in" }); }, [user]);',
    good: 'const leave = () => navigate({ to: "/in" });',
  },
  { rule: "navigate-component", bad: 'y = <Navigate to="/in" />;', good: "y = <Outlet />;" },
  { rule: "history-by-hand", bad: "router.history.push(target);", good: "router.history.back();" },
  { rule: "location-assign", bad: "window.location.href = target;", good: "f(location.href);" },
  {
    rule: "anchor-to-route",
    bad: 'y = <a className="b" href="/subjects">S</a>;',
    good: 'y = <a href="/api/export.csv" download>S</a>;',
  },
  {
    rule: "cast-destination",
    bad: "y = <Link to={path as any}>S</Link>;",
    good: 'y = <Link to="/subjects">S</Link>;',
  },
  {
    rule: "search-by-hand",
    bad: "q = new URLSearchParams(window.location.search);",
    good: "q = new URLSearchParams({ filter });",
  },
  {
    rule: "whole-search-in-deps",
    bad: "r = { loaderDeps: ({ search }) => search };",
    good: "r = { loaderDeps: ({ search }) => ({ page: search.page }) };",
  },
  {
    rule: "whole-router-state",
    bad: "s = useRouterState();",
    good: "s = useRouterState({ select: (state) => state.isLoading });",
  },
  {
    rule: "old-param-options",
    bad: "r = { parseParams: parse };",
    good: "r = { params: { parse } };",
  },
] as const;

const ROUTE = 'export const Route = createFileRoute("/a")({';
const REGISTER = 'declare module "r" { interface Register { router: R } }\n';
const QUERY = 'import { q } from "@tanstack/react-query";\n';
const HEAD_RENDERED = `${IMPORT}const y = <HeadContent />;\n`;

interface ProjectCase {
  readonly rule: string;
  readonly bad: Readonly<Record<string, string>>;
  readonly good: Readonly<Record<string, string>>;
}

/** Rules that need the shape of a route file, or several files. */
const PROJECTS: readonly ProjectCase[] = [
  {
    rule: "exported-route-component",
    bad: { "a.tsx": `${IMPORT}${ROUTE} component: A });\nexport function A() {}\n` },
    good: {
      "a.tsx": `${IMPORT}${ROUTE} component: A });\nfunction A() {}\nexport const MAX = 1;\n`,
    },
  },
  {
    rule: "hidden-not-found",
    bad: { "a.tsx": `${IMPORT}${ROUTE} notFoundComponent: A });\n` },
    good: {
      "a.tsx": `${IMPORT}${ROUTE} notFoundComponent: A });\n`,
      "router.tsx": `${IMPORT}${REGISTER}createRouter({ notFoundMode: "root" });\n`,
    },
  },
  {
    rule: "preload-hides-cache",
    bad: {
      "router.tsx": `${IMPORT}${QUERY}${REGISTER}createRouter({ defaultPreload: "intent" });\n`,
    },
    good: {
      "router.tsx": `${IMPORT}${QUERY}${REGISTER}createRouter({ defaultPreload: "intent", defaultPreloadStaleTime: 0 });\n`,
    },
  },
  {
    rule: "register-missing",
    bad: { "router.tsx": `${IMPORT}createRouter({ routeTree });\n` },
    good: { "router.tsx": `${IMPORT}${REGISTER}createRouter({ routeTree });\n` },
  },
  {
    rule: "head-not-rendered",
    bad: { "a.tsx": `${IMPORT}${ROUTE} head: () => ({}) });\n` },
    good: { "a.tsx": `${IMPORT}${ROUTE} head: () => ({}) });\n`, "root.tsx": HEAD_RENDERED },
  },
  {
    rule: "static-title",
    bad: { "index.html": "<title>x</title>", "root.tsx": HEAD_RENDERED },
    good: { "index.html": "<!-- <title> -->", "root.tsx": HEAD_RENDERED },
  },
];

const reported = (files: Readonly<Record<string, string>>): string[] =>
  listOf(run(AUDIT, ["--root", project(files)]).out, "findings").map(({ rule }) => String(rule));

/** What may stand before a violation on its line without hiding it. */
const before = fc.constantFrom(
  "",
  "/* note */ ",
  "s = 'it is'; ",
  "s = `a ${b} c`; ",
  "s = <p>text</p>; ",
  "s = <hr />; ",
  "s = <p b={c} />; ",
  "s = /[/]'/; ",
  "s = a / b; ",
);

describe("route-audit", () => {
  test("the cases cover every rule of the list", () => {
    const rules = listOf(readFileSync(RULES, "utf8"), "rules").map(({ id }) => String(id));
    const covered = [...LINES, ...PROJECTS].map(({ rule }) => rule);
    expect(covered.toSorted()).toEqual(rules.toSorted());
  });

  test(
    "R1 code before a violation never hides it, and a comment never holds one",
    async () => {
      await fc.assert(
        fc.property(fc.constantFrom(...LINES), before, ({ rule, bad }, prefix) => {
          expect(reported({ "a.tsx": `${IMPORT}${prefix}${bad}\n` })).toContain(rule);
          expect(reported({ "a.tsx": `${IMPORT}${prefix}// ${bad}\n/* ${bad} */\n` })).toEqual([]);
        }),
        { numRuns: 100 },
      );
    },
    LAW_MS,
  );

  test.each([...LINES])("R1, R2 %o", ({ rule, bad, good }) => {
    expect(reported({ "a.tsx": `${IMPORT}${bad}\n` })).toEqual([rule]);
    expect(reported({ "a.tsx": `${IMPORT}${good}\n` })).toEqual([]);
  });

  test.each([...PROJECTS])("R1, R2 %o", ({ rule, bad, good }) => {
    expect(reported(bad)).toEqual([rule]);
    expect(reported(good)).toEqual([]);
  });
});

// --- route-tree-check -------------------------------------------------------

/** Names with every convention of the file names that ends in an address. */
const names = fc
  .uniqueArray(
    fc.constantFrom(
      "index",
      "about",
      "$id",
      "files/$",
      "_auth/route",
      "_auth/list/index",
      "_auth/list/$listId",
      "posts.$postId.edit",
      "(group)/inside",
      "posts_.archive",
      "script[.]js",
      "opt/{-$lang}",
    ),
    { minLength: 1 },
  )
  // The generator refuses a layout without children: its address is the one of "index".
  .filter(
    (all) => !all.includes("_auth/route") || all.some((name) => name.startsWith("_auth/list")),
  );

type Quotes = "single" | "double";

async function generated(routes: readonly string[], quoteStyle: Quotes): Promise<string> {
  const root = project({
    "src/routes/__root.tsx":
      'import { createRootRoute } from "@tanstack/react-router";\nexport const Route = createRootRoute({});\n',
    // An empty file is filled by the generator with the right path.
    ...Object.fromEntries(routes.map((name) => [`src/routes/${name}.tsx`, ""])),
  });
  const config = getConfig(
    {
      quoteStyle,
      addExtensions: quoteStyle === "double",
      disableLogging: true,
      tmpDir: join(root, ".tmp"),
    },
    root,
  );
  await new Generator({ config, root }).run();
  return root;
}

const differences = (root: string): string[] =>
  listOf(run(TREE, ["--root", root]).out, "findings").map(
    ({ kind, file }) => `${String(kind)} ${String(file).replace(/\.tsx$/, "")}`,
  );

describe("route-tree-check", () => {
  test(
    "R3, R4 a fresh tree matches; one changed file is reported alone",
    async () => {
      await fc.assert(
        fc.property(
          names,
          fc.nat(),
          fc.constantFrom<Quotes[]>("single", "double"),
          async (routes, pick, quoteStyle) => {
            const root = await generated(routes, quoteStyle);
            expect(differences(root)).toEqual([]);

            const changed = `src/routes/${routes[pick % routes.length] ?? ""}`;
            const file = join(root, `${changed}.tsx`);
            const source = readFileSync(file, "utf8");
            writeFileSync(file, source.replace(/createFileRoute\((["'])/, "createFileRoute($1/zz"));
            expect(differences(root)).toEqual([`moved ${changed}`]);
            rmSync(file);
            expect(differences(root)).toEqual([`gone ${changed}`]);
            writeFileSync(file, source);
            writeFileSync(join(root, "src/routes/zz-new.tsx"), source);
            expect(differences(root)).toEqual(["missing src/routes/zz-new"]);
          },
        ),
        { numRuns: 25 },
      );
    },
    LAW_MS,
  );

  test("a file without a route is named, a file with a leading dash is not", async () => {
    const root = await generated(["about"], "double");
    writeFileSync(join(root, "src/routes/-table.tsx"), "export const x = 1;\n");
    expect(differences(root)).toEqual([]);
    writeFileSync(join(root, "src/routes/table.tsx"), "export const x = 1;\n");
    expect(differences(root)).toEqual(["no-route src/routes/table"]);
  });
});

// --- fallback-check ---------------------------------------------------------

const PAGE = "<!doctype html><title>app</title>";
const page = (status = 200, cache = "no-cache") =>
  new Response(PAGE, { status, headers: { "content-type": "text/html", "cache-control": cache } });
const missing = () => new Response("Not Found", { status: 404 });

const broken = () => new Response("Bad Gateway", { status: 502 });

const FAULTS = [
  "none",
  "index",
  "deep",
  "asset",
  "api",
  "cache",
  "asset-broken",
  "api-broken",
] as const;
type Fault = (typeof FAULTS)[number];

/** A server of an app under /app/ with at most one fault. */
function serve(fault: Fault, path: string): Response {
  if (path.startsWith("/api/"))
    return fault === "api" ? page() : fault === "api-broken" ? broken() : missing();
  if (path.startsWith("/app/assets/")) {
    if (fault === "asset-broken") return broken();
    return fault === "asset" ? page() : missing();
  }
  if (path !== "/app/") return fault === "deep" ? missing() : page();
  if (fault === "index") return page(500);
  return fault === "cache" ? page(200, "max-age=600") : page();
}

describe("fallback-check", () => {
  test.each([...FAULTS])("R5 the fault %s fails its own check and no other", async (fault) => {
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: (request) => serve(fault, new URL(request.url).pathname),
    });
    try {
      // Not spawnSync: the server answers on this thread.
      const child = spawn("bun", [FALLBACK, server.url.origin, "--base", "/app/", "--json"]);
      let out = "";
      child.stdout.on("data", (chunk: Buffer) => {
        out += chunk.toString();
      });
      const code = await new Promise<unknown>((done) => {
        child.on("close", done);
      });
      const wrong = listOf(out, "checks").flatMap(({ name, ok }) => (ok === true ? [] : [name]));
      expect(wrong).toEqual(fault === "none" ? [] : [fault.replace("-broken", "")]);
      expect(code).toBe(fault === "none" ? 0 : 1);
    } finally {
      await server.stop(true);
    }
  });
});
