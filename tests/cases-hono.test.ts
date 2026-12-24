/**
 * Laws of the two scripts of the topic `hono`: a violation is found in each
 * way that projects write it, and the correct code next to it is not.
 *
 * Statements:
 *   H1  hono-audit reads code: comments, strings, regular expressions, type
 *       arguments and line breaks neither hide a call nor make one.
 *   H2  hono-audit goes by the function of Hono: its alias counts, a function
 *       of another package with the same name does not.
 *   H3  hono-audit takes an option in every way it can be written, and says
 *       with a warning that it cannot see one.
 *   H4  hono-audit judges a file by the version and the entry of its package.
 *   H5  hono-audit: what cannot be read is named, and the exit code is 2.
 *   H6  app-probe runs no handler that has no validator, and takes the method
 *       of the route.
 *   H7  app-probe: a refusal that comes first is a skipped check.
 *   H8  app-probe ends with one of its exit codes and prints only the report.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-hono-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

function project(files: Files): string {
  const root = mkdtempSync(join(scratch, "p-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function run(name: string, root: string, args: readonly string[]) {
  const { status, stdout, stderr } = spawnSync(
    process.execPath,
    [join(SKILL, "scripts/hono", name), ...args],
    { cwd: root, encoding: "utf8", timeout: 30_000 },
  );
  return { code: status, out: stdout, err: stderr };
}

const audit = (files: Files) => run("hono-audit.ts", project(files), ["--root", "."]);
const HONO = `import { Hono } from "hono";\n`;
const RPC = `import { hc } from "hono/client";\n`;
const NOT_FOUND = [
  `a.all("/a/*", (c) => c.notFound())`,
  `a.use((c, n) => x ? c.notFound() : n())`,
].map((text) => RPC + text);

/** One row: the rule, a text that breaks it, and correct texts that look like it. */
type Row = readonly [rule: string, violation: string, ...correct: string[]];

const reads: readonly Row[] = [
  ["cors-without-origin", `s.replace(/\\/*$/, "");\napp.use(cors());`, `// cors()\nf();`],
  ["cors-without-origin", `const r = /[/*]/;\napp.use(cors());`, `fail("cors() is open");`],
  ["cors-without-origin", "const t = `${`a`}`;\napp.use(cors());", "const t = `cors()`;"],
  ["validator-without-hook", `zValidator("param", z.string().regex(/^\\(/));`],
  ["validator-without-hook", `zValidator("json", s as S<A, B>);`],
  ["validator-without-hook", `zValidator<A, "json">("json", S);`, `const a = zValidator < max;`],
  ["cors-without-origin", `cors({ a: /\\)/ });`, `cors({ a: /\\)/, origin });`],
  ["idle-timeout-unset", `Bun.serve<D>({ port });`, `Bun.serve<D>({ idleTimeout: 30 });`],
  ["json-without-status", `${RPC}const h = (c) => c.json<Foo>({ a: 1 });`, `c.json<Foo>({}, 200);`],
  ["v4-app-mount", `app.mount(\n  "/legacy",\n  handler,\n);`, `createApp(App).mount("#root");`],
  ["head-handler", `app.on(\n  "HEAD",\n  "/x", h);`, `app.on(["GET"], "/x", h);`],
  ["raw-request-read", `const b = await c.req\n  .json();`, `c.req.valid("json");`],
  ["raw-request-read", `${HONO}app.get("/", (ctx) => ctx.req.query());`, `ctx.req.query();`],
  [
    "raw-request-read",
    `const b = await c.req.json();\nsave(b);\nSchema.parse(b);`,
    `const b = Schema.parse(await c.req.json());`,
    `const r = z.object({ a: z.string() }).safeParse(await c.req.json().catch(() => null));`,
    `const r = await Schema.safeParseAsync(\n  (await c.req.json()) as unknown,\n);`,
    `const r = Schema.parse({ id: c.req.param("id"), ...c.req.query() });`,
    `const r = v.parse(Schema, await c.req.json());\nconst q = safeParse(Schema, c.req.query());`,
    `const b: unknown = await c.req.json();\nconst r = Schema.safeParse(b);`,
    `let b;\ntry {\n  b = await c.req.json();\n} catch {\n  b = {};\n}\nSchema.parse(b);`,
  ],
  ["raw-request-read", `const f = JSON.parse(c.req.query("filter"));`],
  ["raw-request-read", `const f = parse(c.req.query("filter"));`],
  ["raw-request-read", `const r = Schema.parse(clean(await c.req.json()));`],
  ["raw-request-read", `const r = Schema.parse(a); save(await c.req.json());`],
  ["raw-request-read", `const b = await c.req.json();\nItem.parse(b.item);\nsave(b);`],
  ["raw-request-read", `const r = Schema.parse(a, () => c.req.param("id"));`],
  ["v4-adapter-import", `const a = await import("hono/bun");`, `import a from "@hono/bun";`],
  ["v4-adapter-import", `const a = require("hono/bun");`, `fail('from "hono/bun"');`],
  ["context-variable-map", `interface ContextVariableMap {}`, `fail("ContextVariableMap");`],
  ["not-found-in-handler", `${RPC}(c) => (x ? y : c.notFound())`, ...NOT_FOUND],
  ["get-response-in-on-error", `(e) => (x ? e.getResponse() : y)`, `copy(e.getResponse().headers)`],
  ["c-env-on-bun", `const { DATABASE_URL } = c.env;`, `const { DATABASE_URL } = config;`],
  ["v4-route-path", `const { routePath } = c.req;`, `import { routePath } from "hono/route";`],
  ["token-in-query", `const { token } = c.req.query();`, `const { token } = c.req.valid("json");`],
  ["process-env-in-app", `f(process.env.X);`, `spawn("x", { env: { ...process.env } });`],
  ["process-env-in-app", `import { env } from "bun";`, `import { argv } from "node:process";`],
];

const names: readonly Row[] = [
  [
    "cors-without-origin",
    `import { cors as honoCors } from "hono/cors";\napp.use(honoCors());`,
    `import { cors } from "./cors.ts";\napp.use(cors());`,
    `export function cors(list: string[]) { return honoCors({ origin: list }); }\nuse(cors());`,
  ],
  [
    "stream-without-on-error",
    `import { streamText } from "hono/streaming";\nstreamText(c, run);`,
    `import { streamText } from "ai";\nstreamText({ model, prompt });`,
  ],
  [
    "jwt-without-claims",
    `import { jwt } from "hono/jwt";\napp.use(jwt({ secret, alg }));`,
    `import { jwt } from "better-auth/plugins";\nbetterAuth({ plugins: [jwt()] });`,
  ],
  [
    "deprecated-factory-helpers",
    `import { createMiddleware } from "hono/factory";\ncreateMiddleware(run);`,
    `import { createMiddleware } from "@tanstack/react-start";\ncreateMiddleware().server(f);`,
  ],
  ["v4-app-fire", `${HONO}app.fire();`, `confetti.fire();`],
  [
    "validator-without-hook",
    `import { validator } from "hono-openapi";\nvalidator("json", schema);`,
    `import { validator } from "hono/validator";\nvalidator("json", check);`,
  ],
  ["validator-without-hook", `effectValidator("json", schema);`],
  [
    "serve-and-default-export",
    `import { serve } from "bun";\nserve({ fetch: app.fetch });\nexport default app;`,
    `import { serve } from "other";\nserve({ fetch: app.fetch });\nexport default app;`,
  ],
  [
    "serve-and-default-export",
    `Bun.serve(a);\nexport { b as default };`,
    `Bun.serve(a);\nexport { b };`,
  ],
  ["unchained-routes", `${RPC}const a: Hono<E> = new Hono<E>();\na.get("/a", h);`],
  ["unchained-routes", `${RPC}const a = new Hono().basePath("/");\na.get("/a", h);`],
  [
    "unchained-routes",
    `${RPC}const a = f.createApp();\na.get("/a", h);`,
    `${RPC}const a = new Hono().get("/a", h);`,
  ],
];

const options: readonly Row[] = [
  [
    "cors-without-origin",
    `app.use(cors({ credentials: true }));`,
    `app.use(cors({ origin }));`,
    `app.use(cors({ origin(o) { return known(o); } }));`,
    `app.use(cors({ "origin": list }));`,
    `const open = { origin: list };\napp.use(cors(open));`,
    `const open = { origin: list };\napp.use(cors({ ...open, maxAge: 1 }));`,
  ],
  ["cors-without-origin", `const open = { maxAge: 1 };\napp.use(cors(open));`],
  ["cookie-defaults", `setCookie(c, a, b);`, `setCookie(c, a, b, { httpOnly, secure, sameSite });`],
  [
    "fetch-wrapper",
    `Bun.serve({ fetch(req) { return app.fetch(req); } });`,
    `Bun.serve({ fetch: (req, server) => app.fetch(req, server) });`,
    `Bun.serve({ fetch: app.fetch });`,
  ],
  [
    "fetch-wrapper",
    `Bun.serve({ fetch(r) { return app.fetch(r); } });`,
    `Bun.serve({ fetch: () => x });`,
  ],
];

describe.each([
  ["H1: code is read as code", reads],
  ["H2: the function of Hono, whatever its name", names],
  ["H3: options in every form", options],
])("%s", (_law, rows) => {
  test.each(rows.map((row) => [row[0], row[1], row.slice(2)] as const))(
    "%s: %s",
    (rule, violation, correct) => {
      expect(audit({ "a.ts": violation }).out).toContain(rule);
      for (const code of correct) expect(audit({ "a.ts": code }).out).not.toContain(rule);
    },
  );
});

test("H3: options that the file does not show give a warning, not an error", () => {
  const ran = audit({ "a.ts": `import { open } from "./open.ts";\napp.use(cors(open));` });
  expect(ran.out).toContain("a.ts:2  warning  cors-without-origin");
  expect(ran.code).toBe(0);
});

const V4 = `import { serveStatic } from "hono/bun";`;
const ENV = `export const x = process.env.X;`;
const APP = `${HONO}export const app = new Hono().onError(h);`;
const uses = (range: string, more = "") => `{${more}"dependencies":{"hono":"${range}"}}`;
const catalog = (range: string) => uses("catalog:", `"catalog":{"hono":"${range}"},`);
const at = (path: string, text: string): Files => ({ [path]: text });
const pack = (folder: string, text = "{}") => at(`${folder}package.json`, text);
const FOUR = pack("node_modules/hono/", `{"version":"4.9.0"}`);

const WEB = at("web/a.ts", ENV);
const BINDING = `const h = (c) => c.env.DATABASE_URL;`;
const ANSWER = `${HONO}const app = new Hono().get("/", (c) => c.json({}));`;
const EXPORT = "export type App = typeof app;";
const TRPC =
  "const all = router({ a: b.get() });\nexport type AppRouter = typeof all;\n" +
  "const SCOPES = [1];\nexport type Scope = (typeof SCOPES)[number];";
const GONE = "v4-adapter-import";
const ERRORS = "several-on-error";

test.each<[string, string, boolean, readonly Files[]]>([
  [GONE, "5 under 4", true, [pack("", uses("^4.9")), pack("p/", uses("^5")), at("p/a.ts", V4)]],
  [GONE, "4 under none", false, [pack(""), pack("p/", uses("^4.9")), at("p/a.ts", V4)]],
  [GONE, "a catalog with 4", false, [pack("", catalog("^4.9")), at("a.ts", V4)]],
  ["hono-version", "a catalog with 5", false, [pack("", catalog("^5.0")), at("a.ts", HONO)]],
  ["hono-version", "latest", false, [pack("", uses("latest")), at("a.ts", HONO)]],
  ["hono-version", "4 or 5", true, [pack("", uses("^4 || ^5")), FOUR, at("a.ts", HONO)]],
  ["process-env-in-app", "an index of routes", true, [at("src/routes/index.ts", ENV)]],
  ["process-env-in-app", "a script", false, [at("scripts/a.ts", ENV)]],
  ["process-env-in-app", "beside hono", false, [pack("p/", uses("5.0.0")), at("p/a.ts", ""), WEB]],
  ["process-env-in-app", "with hono", true, [pack("p/", uses("5.0.0")), at("p/a.ts", ENV)]],
  ["c-env-on-bun", "a server", true, [pack(""), at("a.ts", BINDING)]],
  ["c-env-on-bun", "a worker", false, [pack(""), at("wrangler.jsonc", "{}"), at("a.ts", BINDING)]],
  ["json-without-status", "no client", false, [at("a.ts", ANSWER)]],
  ["json-without-status", "a client", true, [at("a.ts", ANSWER), at("web.ts", RPC)]],
  ["json-without-status", "an exported type", true, [at("a.ts", `${ANSWER}\n${EXPORT}`)]],
  ["json-without-status", "a type of tRPC", false, [at("a.ts", `${ANSWER}\n${TRPC}`)]],
  ["process-env-in-app", "the entry", false, [at("src/index.ts", ENV)]],
  ["process-env-in-app", "the entry of a package", false, [pack("p/"), at("p/src/index.ts", ENV)]],
  ["process-env-in-app", "a folder config", false, [at("src/config/db.ts", ENV)]],
  ["process-env-in-app", "the configuration of a tool", false, [at("drizzle.config.ts", ENV)]],
  [ERRORS, "one package", true, [at("a.ts", APP), at("b.ts", APP)]],
  [ERRORS, "two packages", false, [pack("a/"), at("a/a.ts", APP), pack("b/"), at("b/b.ts", APP)]],
  [ERRORS, "an emitter", false, [at("a.ts", APP), at("b.ts", "bus.onError(log);")]],
])("H4: %s, %s: %p", (rule, _name, isReported, files) => {
  expect(
    audit(Object.fromEntries(files.flatMap((file) => Object.entries(file)))).out.includes(rule),
  ).toBe(isReported);
});

/** What is true for Hono 5 only: the import of a subpath and the API that left or changed. */
const ONLY_FIVE: Files = {
  "tsconfig.json": `{"compilerOptions":{"moduleResolution":"node"}}`,
  "a.ts": `${V4}\napp.mount("/a", h);\nconst p = c.req.routePath;`,
  "b.ts": `${HONO}app.fire();`,
  "c.ts": `import { createMiddleware } from "hono/factory";\ncreateMiddleware(run);`,
  "d.ts": `const w = createBunWebSocket();`,
};
test("H4: what only Hono 5 makes wrong is no finding on Hono 4", () => {
  const rules = (files: Files) => {
    const { out } = run("hono-audit.ts", project({ ...ONLY_FIVE, ...files }), ["--json"]);
    return [...out.matchAll(/"rule": "([^"]+)"/g)].map(([, rule]) => String(rule)).toSorted();
  };
  const node10 = "module-resolution-node10";
  const inFour = { ...pack(""), ...pack("p/", uses("^4.9")), "p/a.ts": "" };
  expect(rules(pack("", uses("^4.9")))).toEqual(["hono-version", "no-secure-headers"]);
  expect(rules(inFour)).not.toContain(node10);
  const five = [GONE, "v4-app-mount", "v4-route-path", "v4-app-fire", node10];
  const old = ["deprecated-factory-helpers", "deprecated-bun-websocket", "no-secure-headers"];
  expect(rules(pack("", uses("^5.0")))).toEqual([...five, ...old].toSorted());
  expect(rules({ ...inFour, ...pack("q/", uses("^5")), "q/a.ts": "" })).toContain(node10);
});

test("H1: a rule is said once, with every line of each file", () => {
  const { out } = audit({
    "a.ts": `${RPC}const a = new Hono();\n\na.get("/a", h);`,
    "b.ts": "f(process.env.A);\nf(process.env.B);\nf(process.env.C);",
    "c.ts": "f(process.env.A);",
  });
  expect(out).toContain("a.ts:4  warning  unchained-routes");
  expect(out).toContain("b.ts:1  warning  process-env-in-app\n  and 2 more here: lines 2, 3\n");
  expect(out).toContain("c.ts:1  warning  process-env-in-app");
  expect(out.split("The environment is read outside")).toHaveLength(2);
});

test("H5: a linked folder is read, a dead link is named and ends with 2", () => {
  const root = project({ "a.ts": "export {};" });
  symlinkSync(project({ "x.ts": "app.use(cors());" }), join(root, "src"));
  symlinkSync(root, join(root, "again"));
  const linked = run("hono-audit.ts", root, ["--root", "."]);
  expect(linked.out).toContain("src/x.ts:1  error  cors-without-origin");
  expect(linked.code).toBe(1);
  symlinkSync(join(root, "nowhere"), join(root, "dead.ts"));
  const dead = run("hono-audit.ts", root, ["--root", "."]);
  expect(dead.out).toContain("cors-without-origin");
  expect(dead.err).toContain("cannot read dead.ts");
  expect(dead.code).toBe(2);
});

/** An app with the interface that the probe uses; `answer` is the body of its request(). */
const fake = (routes: string, answer: string, before = "") => `${before}
const SECURE = { "x-content-type-options": "nosniff", "x-frame-options": "DENY",
  "referrer-policy": "no-referrer", allow: "GET" };
const say = (status) =>
  Response.json({ error: { code: "x", message: "x" } }, { status, headers: SECURE });
export default {
  routes: [${routes}],
  request: (path, { method = "GET", body = "", headers = {} } = {}) => { ${answer} },
};`;
const route = (method: string, path: string, functions = 2) =>
  `{ method: "${method}", path: "${path}", handler() {} },`.repeat(functions);
const probe = (app: string, ...args: string[]) =>
  run("app-probe.ts", project({ "app.js": app }), ["app.js", "--max-body", "2000", ...args]);

const REFUSES = `if (method === "OPTIONS") return new Response(null, { status: 204 });
  if (path.startsWith("/__probe")) return say(404);
  return say(body === "" ? 405 : body.length > 1000 ? 413 : 400);`;
const cors = (allows: string) => `const o = headers.Origin;
  if (method === "OPTIONS" && ${allows}) return new Response(null, { status: 204, headers: {
    "access-control-allow-origin": o, "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET" } });
  ${REFUSES}`;
const LISTED = `o === "https://app.test"`;
const ORIGIN = ["--origin", "https://app.test"];
const SIGNS_OUT = `if (body.length > 1000) throw new Error("ran twice");
  if (body !== "") return new Response(null, { status: 204 }); ${REFUSES}`;
const POST = route("POST", "/x");
const MIME = `if (body.length === 9) return say(415); ${REFUSES}`;
const PAGE = `if (method === "GET") throw new Error("ran"); return say(405);`;

test.each<[string, string, string[], string, number]>([
  ["H6 no validator", fake(route("POST", "/x", 1), SIGNS_OUT), [], "SKIP  malformed-json", 0],
  ["H6 a body that nobody reads", fake(POST, SIGNS_OUT), [], "SKIP  body-limit", 0],
  ["H6 the same, named", fake(POST, SIGNS_OUT), ["--path", "/x"], "FAIL  malformed-json", 1],
  [
    "H6 a PUT route gets a PUT",
    fake(route("PUT", "/x/:id"), `if (method === "POST") return say(500); ${REFUSES}`),
    ["--path", "/x/1"],
    "PASS  malformed-json      PUT /x/1",
    0,
  ],
  [
    "H6 a preflight without PUT",
    fake(route("PUT", "/x"), cors(LISTED)),
    ["--path", "/x", ...ORIGIN],
    "FAIL  cors-allowed",
    1,
  ],
  ["H6 an exact origin", fake(POST, cors(LISTED)), ORIGIN, "PASS  cors-foreign", 0],
  ["H6 a suffix", fake(POST, cors(`o.endsWith("app.test")`)), ORIGIN, "FAIL  cors-foreign", 1],
  ["H6 a prefix", fake(POST, cors(`o.includes("//app.test")`)), ORIGIN, "FAIL  cors-foreign", 1],
  ["H6 a path without a route", fake(POST, REFUSES), ["--path", "/typo"], "", 2],
  ["H7 auth everywhere", fake(route("GET", "/x"), "return say(401);"), [], "SKIP  not-found", 0],
  ["H7 a catch-all page", fake(route("GET", "*"), PAGE), [], "SKIP  not-found", 0],
  ["H7 a 415", fake(POST, MIME), [], "SKIP  malformed-json", 0],
  ["H7 HSTS left to the proxy", fake(route("GET", "/x"), REFUSES), [], "SKIP  hsts", 0],
  ["H8 a module that exits with 0", "process.exit(0); export default {};", [], "", 2],
  ["H8 a module that exits with 1", "process.exit(1); export default {};", [], "", 2],
])("%s", (_name, app, args, says, code) => {
  const ran = probe(app, ...args);
  expect(ran.out).toContain(says);
  expect(ran.code).toBe(code);
});

test("H8 --json is JSON, whatever the app prints", () => {
  const app = fake(POST, `console.log("answer"); ${REFUSES}`, `console.log("up");`);
  const ran = probe(app, "--json");
  expect(JSON.parse(ran.out)).toMatchObject({ failed: 0 });
  expect(ran.err).toContain("up");
});
