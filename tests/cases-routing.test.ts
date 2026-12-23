/**
 * Laws for the scripts of the topic `routing`: violations the way projects
 * write them, next to correct code that looks alike.
 *
 * Statements:
 *   S1  route-audit: every violation of the tables is reported by its rule,
 *       and no look-alike is reported by any rule.
 *   S2  route-audit: linked folders are read, tests are not, and a broken
 *       pattern in a rule list is an input error.
 *   S3  route-tree-check: comments, aliases, lazy files and the place of the
 *       tree change nothing; a route that is not exported is reported.
 *   S4  fallback-check: headers are read as a browser reads them, and an
 *       argument that would ask another place is refused.
 *
 * Run from a scratch project, as routing-scripts.test.ts says.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (name: string) => join(SKILL, "scripts/routing", name);

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-routing-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;
function project(files: Files): string {
  const dir = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The entries of one list in the JSON output, each as the text of the keys asked for. */
function entries(out: string, list: string, keys: readonly string[]): string[] {
  const parsed: unknown = JSON.parse(out);
  const found = isRecord(parsed) ? parsed[list] : undefined;
  if (!Array.isArray(found)) throw new Error(`no ${list} in: ${out}`);
  return found.filter(isRecord).map((entry) => keys.map((key) => String(entry[key])).join(" "));
}

function run(name: string, ...args: readonly string[]) {
  return spawnSync("bun", [script(name), ...args], { encoding: "utf8" });
}
const audit = (root: string): string[] =>
  entries(run("route-audit.ts", "--root", root, "--json").stdout, "findings", ["file", "rule"]);

const ROUTER = "@tanstack/react-router";
const IMPORT = `import { x } from "${ROUTER}";\n`;
const FILE = 'export const Route = createFileRoute("/a")';

/**
 * One case per line below its rule. `⏎` is a line break, ROUTE a file route. A
 * case that starts with `import` stands alone, the others import the router.
 */
const CASES = `
redirect-not-thrown
  bad !user && redirect({ to: "/x" });
  bad async () => { await redirect({ to: "/x" }); }
  bad redirect<any>({ to: "/x" });
  bad switch (a) { case 1: redirect({ to: "/x" }); }
  bad a ? b() : redirect({ to: "/x" });
  bad if (!u) redirect({ to: "/x" }) ⏎ if (!v) redirect({ to: "/y", throw: true })
  bad const a = 1 ⏎ !a && redirect({ to: "/x" })
  bad import { redirect as go } from "@tanstack/react-router"; ⏎ if (!u) go({ to: "/x" });
  bad import * as TSR from "@tanstack/react-router"; ⏎ if (!u) TSR.redirect({ to: "/x" });
  bad const A = () => <p>src/*</p>; ⏎ if (!u) redirect({ to: "/x" });
  bad const A = () => <p>see https://a.b</p>; redirect({ to: "/x" });
  bad type F = <T>(x: T) => T; ⏎ if (!u) redirect({ to: "/x" });
  bad const A = () => <p title="it's">don't</p>; notFound();
  ok  export const api = { redirect(url: string) { return url } };
  ok  redirect({ to: "/x", state: () => { f(); }, throw: true });
  ok  const A = () => <p>redirect (now)</p>;
  ok  import { redirect } from "./http.ts"; ⏎ import type { Link } from "@tanstack/react-router"; ⏎ redirect("/x");
  ok  const g = () => !u && redirect({ to: "/x" }); const all = [redirect({ to: "/x" })];
  ok  const o = { a: u ?? redirect({ to: "/x" }), b: redirect({ to: "/y" }) };
  ok  f(u && redirect({ to: "/x" }));
navigate-in-effect
  bad const go = useNavigate(); React.useEffect(() => { go({ to: "/x" }); }, []);
  bad const navigate = useNavigate(); useEffect(() => { const run = async () => { await f(); navigate({ to: "/x" }); }; void run(); }, []);
  bad const navigate = useNavigate(); useEffect(() => { void f().then(() => navigate({ to: "/x" })); }, []);
  ok  const navigate = useNavigate(); useEffect(() => { const h = () => navigate({ to: "/x" }); addEventListener("keydown", h); return () => removeEventListener("keydown", h); }, []);
  ok  const navigate = useNavigate(); useEffect(() => { function h() { navigate({ to: "/x" }); } el.addEventListener("keydown", h, true); }, []);
  ok  const navigate = useNavigate(); useEffect(() => { return bus.subscribe("end", () => navigate({ to: "/x" })); }, []);
  ok  const navigate = useNavigate(); useEffect(() => { map.navigate(3); }, []);
  ok  const navigate = useNavigate(); useEffect(() => { const s = new WebSocket(u); s.onclose = () => navigate({ to: "/x" }); }, []);
history-by-hand
  bad import a from "a"; ⏎ window.history?.replaceState({}, "", "/x");
  bad router.history ⏎   .push("/x");
  bad const r = useRouter(); r.history.replace("/x");
  bad import { useHistory } from "react-router-dom"; ⏎ const history = useHistory(); history.push("/x");
  ok  const history: string[] = []; history.push(m);
  ok  import a from "a"; ⏎ history.push(m);
  ok  class A { add() { this.history.push(m); } }
location-assign
  bad window.location = "/x";
  bad window.location["href"] = "/x";
  ok  if (window.location === x) f();
  ok  window.location.href = checkoutUrl;
  ok  window.location.assign("https://a.test/pay");
anchor-to-route
  bad const A = () => <a onClick={() => track()} href="/x">x</a>;
  bad const A = () => <a href="/download">x</a>;
  bad const A = () => <a href={ok ? "/x" : "/y"}>x</a>;
  ok  const A = () => <a href="/x" onClick={() => t()} target="_blank">x</a>;
  ok  const A = () => <a href="/terms.pdf">x</a>;
  ok  const A = () => <p title={"<a href='/x'>"} />;
cast-destination
  bad const A = () => <Link to="/x" params={{ id: v as any }}>x</Link>;
  bad const A = () => <Link to="/x" search={{ a: 1, b: 2 } as any}>x</Link>;
  bad const A = () => <Link to={\`/x/\${id}\` as any}>x</Link>;
  bad void navigate({ search: { a: 1 } as any });
  bad void navigate({ to: "/x", params: { id: v as never } });
  ok  ROUTE({ params: { parse: (p) => p as any } });
  ok  const f = (search: string) => g(search) as any;
  ok  void http.get(url, { params: { a: v as any } });
search-by-hand
  bad p = new URL(window.location.href).searchParams;
  bad const { search } = window.location; p = new URLSearchParams(search);
  ok  const { pathname, search } = window.location; const back = pathname + search;
whole-search-in-deps
  bad ROUTE({ loaderDeps: ({ search }) => { return search; } });
  bad ROUTE({ loaderDeps: ({ search: s }) => s });
  bad ROUTE({ loaderDeps: ({ search }) => ({ a: 1, ...search }) });
  bad ROUTE({ loaderDeps: (o) => ({ search: o.search }) });
  ok  ROUTE({ loaderDeps: ({ search }) => search["q"] });
  ok  ROUTE({ loaderDeps: ({ search }) => pick(search) });
  ok  ROUTE({ loaderDeps: ({ search }) => { const { q } = search; return { q }; } });
  ok  ROUTE({ loaderDeps: ({ search: { q } }) => ({ q }) });
whole-router-state
  bad import { useRouterState as useRS } from "@tanstack/react-router"; ⏎ useRS();
  ok  useRouterState(options);
old-param-options
  bad ROUTE({ parseParams(p) { return p; } });
  bad createRouter2({ routeTree, notFoundRoute });
  ok  const { parseParams } = old;
  ok  import { parseParams, x } from "./ids.ts";
exported-route-component
  bad ROUTE({ component: Page }); ⏎ function Page() {} ⏎ export default Page;
  bad ROUTE({ component: Page }); ⏎ function Page() {} ⏎ export { Page };
  bad ROUTE({ component: Page }); ⏎ const Page = memo(() => null); ⏎ export { Page as X };
  bad ROUTE({ component: Page }); ⏎ export const Page = ({ a }: { a: (b: string) => void }) => null;
  ok  ROUTE({}); ⏎ export const SubjectSearch = z.object({});
  ok  ROUTE({}); ⏎ export class ReportError extends Error {}
  ok  ROUTE({}); ⏎ export const Total = (1 + 2);
`;

/** The cases of the table as files: `bad3.tsx`, `ok4.tsx`. */
const RULES = CASES.trim()
  .split(/\n(?=\S)/)
  .map((part) => {
    const [rule = "", ...lines] = part.split("\n");
    const files = lines.map((line, n) => {
      const text = line.slice(6).replaceAll(" ⏎ ", "\n").replaceAll("ROUTE(", `${FILE}(`);
      const code = text.startsWith("import") ? text : `${IMPORT}${text}\n`;
      return [`${line.slice(2, 5).trim()}${n}.tsx`, code] as const;
    });
    return [rule, files] as const;
  });

describe("route-audit", () => {
  test.each(RULES)("S1 %s", (rule, files) => {
    const found = new Set(audit(project({ "r.ts": IMPORT, ...Object.fromEntries(files) })));
    const bad = files.flatMap(([name]) => (name.startsWith("bad") ? [`${name} ${rule}`] : []));
    expect(bad).not.toEqual([]);
    expect([...found].toSorted()).toEqual(bad.toSorted());
  });

  const router = (options: string) => `${IMPORT}createRouter({ ${options} });\n`;
  const page = (options: string) => `${IMPORT}const P = () => <p />;\n${FILE}({ ${options} });`;
  const top = (options: string) => `${IMPORT}const Route = createRootRoute({ ${options} });\n`;
  const REGISTER = `declare module "${ROUTER}" { interface Register { router: R } }\n`;
  const GENERIC = router("").replace("r(", "r<T>(");
  const OTHER = 'declare module "q" { interface Register { defaultError: E } }\n';
  const CACHED = `import "@tanstack/react-query";\n${REGISTER}`;
  const HEAD = `${IMPORT}const A = () => <HeadContent />;\n`;
  const ALIAS = `import { HeadContent as H } from "${ROUTER}";\nconst A = () => <H />;`;
  const TITLE = "<head><title>App</title></head>";
  const SVG = "<head></head><body><svg><title>x</title></svg></body>";
  const NOT_FOUND = "notFoundComponent: () => <p />";
  const CHILD = `${IMPORT}export const Route = createFileRoute("/a/b")({});`;

  const PROJECTS: readonly (readonly [name: string, files: Files, rules: readonly string[]])[] = [
    ["Register of another library", { "r.ts": GENERIC + OTHER }, ["register-missing"]],
    ["Register in a declaration file", { "r.ts": router(""), "r.d.ts": REGISTER }, []],
    ["Register in the generated tree", { "r.ts": router(""), "t.gen.ts": REGISTER }, []],
    ["Start, no generated tree", { "r.ts": `import "@tanstack/react-start";\n${router("")}` }, []],
    ["a story", { "r.ts": IMPORT, "a.stories.tsx": `${IMPORT}redirect({ to: "/x" });` }, []],
    ["no preload", { "r.ts": CACHED + router("defaultPreload: false") }, []],
    ["a constant", { "r.ts": CACHED + router("defaultPreload, defaultPreloadStaleTime") }, []],
    ["shorthand", { "a.tsx": page("component: P, notFoundComponent") }, ["hidden-not-found"]],
    ["a route around others", { "a.tsx": page(NOT_FOUND), "a.b.tsx": CHILD }, []],
    ["not found of the root", { "root.tsx": top(`component: P, ${NOT_FOUND}`) }, []],
    ["a layout from another file", { "a.tsx": page(`component: Frame, ${NOT_FOUND}`) }, []],
    ["mode", { "a.tsx": page(NOT_FOUND), "r.ts": REGISTER + router("notFoundMode: MODE") }, []],
    ["head in shorthand", { "a.tsx": page("head") }, ["head-not-rendered"]],
    ["HeadContent under an alias", { "a.tsx": page("head"), "b.tsx": ALIAS }, []],
    ["a component of the root", { "root.tsx": `${top("")}export const Page = () => null;` }, []],
    ["a title in an svg", { "index.html": SVG, "b.tsx": HEAD }, []],
    ["no title", { "index.html": TITLE, "a.tsx": page("head: () => ({})"), "b.tsx": HEAD }, []],
    ["two titles", { "index.html": TITLE, "a.tsx": HEAD + page("head: t") }, ["static-title"]],
  ];

  test.each(PROJECTS)("S1 %s", (_, files, rules) => {
    expect(audit(project(files)).map((entry) => entry.split(" ")[1] ?? "")).toEqual([...rules]);
  });

  test("S2 a linked folder is read, a loop ends, tests are skipped", () => {
    const bad = `${IMPORT}redirect({ to: "/x" });\n`;
    const outside = project({ "x.ts": bad });
    const root = project({ "src/a.spec.tsx": bad, "src/__tests__/b.tsx": bad, "src/r.ts": IMPORT });
    symlinkSync(outside, join(root, "src/feature"));
    symlinkSync(root, join(root, "src/up"));
    expect(audit(root)).toEqual(["src/feature/x.ts redirect-not-thrown"]);
  });

  test("S2 a broken pattern in a rule list is an input error", () => {
    const texts = { message: "m", fix: "f", reference: "r" };
    const rule = { id: "x", severity: "error", kind: "text", pattern: "(", ...texts };
    const dir = project({ "a.ts": IMPORT, "rules.json": JSON.stringify({ rules: [rule] }) });
    const { status, stderr } = run("route-audit.ts", "--rules", join(dir, "rules.json"));
    expect(status).toBe(2);
    expect(stderr).toContain("rule x");
  });
});

/** The tree of generator 1.169 for /about and for /solo, which has only a lazy file. */
const TREE = `import { Route as AboutRouteImport } from "./routes/about"
const SoloLazyRouteImport = createFileRoute("/solo")()
const SoloLazyRoute = SoloLazyRouteImport.update({ id: "/solo" } as any)
  .lazy(() => import("./routes/solo.lazy").then((d) => d.Route))
interface FileRoutesByPath {
  "/about": { id: "/about"; path: "/about"; fullPath: "/about"; preLoaderRoute: typeof AboutRouteImport }
  "/solo": { id: "/solo"; path: "/solo"; fullPath: "/solo"; preLoaderRoute: typeof SoloLazyRouteImport }
}
`;
const SOLO = 'export const Route = createLazyFileRoute("/solo")({});';
const ABOUT = 'export const Route = createFileRoute("/about")({});';

describe("route-tree-check", () => {
  test.each<[name: string, about: string, kinds: string[]]>([
    ["a fresh tree with a lazy file alone", ABOUT, []],
    ["an old path in a comment", `// was createFileRoute("/info")\n${ABOUT}`, []],
    ["the right path in a comment", `// ${ABOUT}\n${ABOUT.replace("about", "abut")}`, ["moved"]],
    ["a route only in a comment", `// ${ABOUT}`, ["no-route"]],
    ["a route that is not exported", ABOUT.replace("export ", ""), ["no-route"]],
    ["an export list", `${ABOUT.replace("export ", "")}\nexport { x, Route };`, []],
    ["an alias", `import { createFileRoute as f } from "r";\n${ABOUT.replace(/cr\w+/, "f")}`, []],
  ])("S3 %s", (_, about, kinds) => {
    const root = project({
      "src/routes/routeTree.gen.ts": TREE.replaceAll("./routes/", "./"),
      "src/routes/about.tsx": about,
      "src/routes/solo.lazy.tsx": SOLO,
    });
    const tree = ["--tree", "src/routes/routeTree.gen.ts"];
    const { stdout } = run("route-tree-check.ts", "--root", root, ...tree, "--json");
    expect(entries(stdout, "findings", ["kind"])).toEqual(kinds);
  });
});

test("S3 routeFileIgnorePattern of the Vite config is followed", () => {
  const option = String.raw`routeFileIgnorePattern: "\\.test\\.tsx?$"`;
  const kinds = (config: string): string[] => {
    const root = project({
      "src/routeTree.gen.ts": TREE,
      "src/routes/about.tsx": ABOUT,
      "src/routes/about.test.tsx": "test();",
      "src/routes/solo.lazy.tsx": SOLO,
      "vite.config.ts": config,
    });
    const { stdout } = run("route-tree-check.ts", "--root", root, "--json");
    return entries(stdout, "findings", ["kind"]);
  };
  expect(kinds(`export default { plugins: [router({ ${option} })] };`)).toEqual([]);
  expect(kinds("export default {};")).toEqual(["no-route"]);
});

const HTML = "text/html; charset=utf-8";

describe("fallback-check", () => {
  test.each([
    ["a fallback for page loads only", HTML, "s-maxage=60", "/", [], [], 0],
    ["no API on this server", HTML, "", "/", ["--no-api"], [], 0],
    ["directives in upper case", HTML, "Public, Max-Age=60", "/", [], ["cache"], 1],
    ["a value in quotes", HTML, 'max-age="600"', "/", [], ["cache"], 1],
    ["a page sent as a file", "application/octet-stream", "", "/", [], ["index", "deep"], 1],
    ["a path in the origin", HTML, "", "/app/", [], [], 2],
    ["another host for the API", HTML, "", "/", ["--api", "https://api.test/v1"], [], 2],
  ])("S4 %s", async (_, type, cache, path, options, wrong, status) => {
    const noApi = options[0] === "--no-api";
    // The page for a page load, 404 for the rest; an API that is not here gets the page too.
    using server = Bun.serve({
      port: 0,
      fetch: ({ headers, url }) =>
        headers.get("accept") === "text/html" || (noApi && url.includes("/api"))
          ? new Response("<!doctype html>", {
              headers: { "content-type": type, "cache-control": cache },
            })
          : new Response("Not Found", { status: 404 }),
    });
    const args = [`${server.url.origin}${path}`, ...options, "--json"];
    // Not spawnSync: the server answers on this thread.
    const child = Bun.spawn(["bun", script("fallback-check.ts"), ...args], { stderr: "ignore" });
    const out = await new Response(child.stdout).text();
    expect(await child.exited).toBe(status);
    const checks = status === 2 ? [] : entries(out, "checks", ["name", "ok"]);
    expect(checks.filter((check) => check.endsWith("false"))).toEqual(
      wrong.map((name) => `${name} false`),
    );
  });
});
