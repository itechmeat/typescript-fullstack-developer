/**
 * Laws for the scripts of the topic `auth`, one row per way in which real
 * projects write a fault, next to the correct code that looks like it.
 *
 * Statements:
 *   W1  auth-audit: a fault is found however it is written, and its correct
 *       look-alike is not reported.
 *   W2  auth-audit: a policy counts as tested only when a test imports a
 *       value from that very file.
 *   W3  auth-audit: what cannot be read is an input error or is named on
 *       stderr, never a finding and never silence.
 *   W6  auth-audit: a comment with a rule and a reason accepts one finding of
 *       one line. Without a reason, or with nothing to accept, it is an error.
 *   W4  auth-probe: a hole is found, and a correct app with the same shape
 *       passes. It runs on a small app with the members of a Hono app.
 *   W5  auth-probe: what it cannot ask is SKIP or UNCHECKED, and it always
 *       ends.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-auth.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const AUDIT = join(SKILL, "scripts/auth/auth-audit.ts");
const PROBE = join(SKILL, "scripts/auth/auth-probe.ts");

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-auth-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;

let counter = 0;
function project(files: Files): string {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

function run(script: string, args: readonly string[]) {
  const { status, stdout, stderr } = spawnSync("bun", [script, ...args], {
    encoding: "utf8",
    timeout: 30_000,
  });
  return { code: status, out: stdout, err: stderr };
}

// --- auth-audit -------------------------------------------------------------

const IMPORT = 'import { betterAuth } from "better-auth";\n';
const FLAGS = 'httpOnly: true, sameSite: "Lax"';
const SAFE = 'advanced: { disableOriginCheck: false, ipAddress: { trustedProxies: ["10.0.0.1"] } }';
const auth = (email: string): string => `a = betterAuth({ ${email}, ${SAFE} });`;
const VERIFIED = "requireEmailVerification: true";
const REVOKED = "revokeSessionsOnPasswordReset: true";

const PLUGINS = '"better-auth/plugins"';
const OFF = "o = { disableCSRFCheck: true };";

/** Rule, then a fault and correct code that looks like it, each behind the import of the library. */
const LINES: readonly (readonly [rule: string, bad: string, good: string])[] = [
  // The text of JSX is no code, and hides none.
  ["protection-disabled", `p = <p>image/* or it's \`</p>; ${OFF}`, ""],
  [
    "protection-disabled",
    `p = <a>https://a.b</a>; ${OFF}`,
    "p = <p>Not disableCSRFCheck: true</p>;",
  ],
  ["protection-disabled", "p = <A<B> x={{ disableCSRFCheck: true }}>{a}</A>;", ""],
  ["protection-disabled", `f = <T,>(x: T) => x; type F = <T>(x: T) => T; ${OFF}`, ""],
  // The name of an option in quotes.
  [
    "protection-disabled",
    'o = { "disableCSRFCheck": true };',
    'o = f ? "disableCSRFCheck" : true;',
  ],
  ["session-cookie-flags", `setCookie(c, "session", t, { ${FLAGS}, "secure": false });`, ""],
  ["session-cookie-flags", 'setCookie(c, "app_sid", id);', 'setCookie(c, "last_author", id);'],
  [
    "session-cookie-flags",
    'import { setCookie as put } from "hono/cookie"; put(c, "session", id);',
    `setCookie(c, "session", ":)", { "httpOnly": true, "sameSite": "Lax", secure });`,
  ],
  [
    "cookie-readable-by-script",
    "o = { cookie: { httpOnly: false } };",
    'setCookie(c, "theme", f(x), { httpOnly: false });',
  ],
  [
    "any-origin-trusted",
    'o = { trustedOrigins: ["**"] };',
    'o = { trustedOrigins: [a], x: ["*"] };',
  ],
  [
    "any-origin-trusted",
    'o = { trustedOrigins: dev ? [a] : ["*://*"] };',
    'o = { trustedOrigins: dev ? [a] : ["https://*.app.test"] };',
  ],
  [
    "secret-in-code",
    'o = { secret: process.env["AUTH_SECRET"] ?? "dev-secret-123456" };',
    'o = { secret: requireEnv("AUTH_SECRET") }; interface S { secret: string; mode: "production" }',
  ],
  [
    "secret-in-code",
    'o = { secrets: [{ version: 1, value: "abcdef1234567890" }] };',
    "o = { secrets: [{ version: 1, value: config.secret }] };",
  ],
  ["token-in-web-storage", "localStorage.token = t;", "if (localStorage.token === t) f();"],
  [
    "token-in-web-storage",
    'self.localStorage\n  ?.setItem("token", t);',
    'localStorage.setItem("theme", JSON.stringify(designTokens));',
  ],
  [
    "provider-trusted",
    "o = { accountLinking: { trustedProviders } };",
    "interface L { trustedProviders: string[] } type M = { trustedProviders: P; };",
  ],
  [
    "bearer-without-signature",
    'import { bearer } from "better-auth/plugins/bearer"; p = [bearer()];',
    'import { bearer } from "other"; function bearer(): void {} p = [bearer()];',
  ],
  ["bearer-without-signature", `import { bearer as b } from ${PLUGINS}; p = [b()];`, ""],
  ["bearer-without-signature", `import * as p from ${PLUGINS}; q = [p.bearer()];`, ""],
  ["bearer-without-signature", `const { bearer } = require(${PLUGINS}); q = [bearer()];`, ""],
  [
    "reset-keeps-sessions",
    auth(`emailAndPassword: { enabled: true, ${VERIFIED} }`),
    auth("emailAndPassword: { enabled: false }"),
  ],
  [
    "sign-up-reveals-accounts",
    auth(`emailAndPassword: { enabled: true, ${REVOKED} }`),
    auth(`emailAndPassword: { enabled: true, disableSignUp: true, ${REVOKED} }`),
  ],
  [
    "revoked-session-lives-on",
    "o = { cookieCache: { refreshCache: { updateAge: 60 }, enabled: true } };",
    "o = { cookieCache: { other: { enabled: true }, enabled: false } };",
  ],
  [
    "extended-cookie-dropped",
    's = await c.get("auth").api\n  .getSession({ headers });',
    "s = await createAuth(env).api.getSession({ headers, returnHeaders: true });",
  ],
  [
    "active-organization-as-right",
    "f(ctx.session.activeOrganizationId);",
    "index().on(table.activeOrganizationId); eq(schema.sessionTable.activeOrganizationId, id);",
  ],
  [
    "credential-in-log",
    "logger.fatal({ a: accessToken });",
    'logger?.info("token", { tokenCount });',
  ],
];

function audit(root: string) {
  const { code, out, err } = run(AUDIT, ["--root", root]);
  const rules = [...out.matchAll(/ {2}(?:error|warning) {2}(\S+)$/gm)].map(([, rule]) => rule);
  return { code, err, rules };
}

const POLICY = "export const can = () => false;\n";
const manifest = (value: object): string => JSON.stringify(value);

describe("auth-audit", () => {
  test.each([...LINES])("W1 %s: %s", (rule, bad, good) => {
    expect(audit(project({ "a.tsx": `${IMPORT}${bad}\n` })).rules).toEqual([rule]);
    expect(audit(project({ "a.tsx": `${IMPORT}${good}\n` })).rules).toEqual([]);
  });

  test("W1 sessions that stay after a reset are an error where a reset can be sent", () => {
    const options = (more: string) =>
      auth(`emailAndPassword: { enabled: true, ${VERIFIED}${more} }`);
    const result = (more: string) => audit(project({ "a.ts": `${IMPORT}${options(more)}` }));
    expect(result("")).toMatchObject({ code: 0, rules: ["reset-keeps-sessions"] });
    expect(result(", sendResetPassword: send")).toMatchObject({ code: 1 });
  });

  const SECRET = 'const auth = f({ secret: "for-the-generator-only" });';
  const RULE = "auth-audit-ignore secret-in-code";
  const REASON = `${RULE}: only the schema generator loads this file`;
  const [FOUND, BARE, UNUSED] = ["secret-in-code", "ignore-without-reason", "ignore-unused"];
  test.each<readonly [name: string, text: string, ...rules: string[]]>([
    ["on the line above", `// ${REASON}\n${SECRET}`],
    ["on the line", `${SECRET} // ${REASON}`],
    ["in a block", `/*\n * ${REASON}\n */\n${SECRET}`],
    ["in JSX", `const p = <p>\n{/* ${REASON} */}\n{f({ secret: "for-the-generator" })}</p>;`],
    ["nowhere", SECRET, FOUND],
    ["for one of two", `// ${REASON}\n${SECRET}\nx = { secret: "a-real-one-1234" };`, FOUND],
    ["beside other code", `f(); // ${REASON}\n${SECRET}`, UNUSED, FOUND],
    ["after a brace of the code", `if (a) {\n} // ${REASON}\n${SECRET}`, UNUSED, FOUND],
    ["that is only the word", `// auth-audit-ignore\n${SECRET}`, BARE, FOUND],
    ["that a sentence names", `// \`auth-audit-ignore\`, the marker\n${SECRET}`, FOUND],
    ["too far", `// ${REASON}\n\n${SECRET}`, UNUSED, FOUND],
    ["for another rule", `// auth-audit-ignore old-cli: a reason\n${SECRET}`, UNUSED, FOUND],
    ["without a reason", `// ${RULE}\n${SECRET}`, BARE, FOUND],
    ["with an empty reason", `/* ${RULE}: */\n${SECRET}`, BARE, FOUND],
    ["without a rule", `// auth-audit-ignore: it is fine\n${SECRET}`, BARE, FOUND],
    ["for a fixed line", `// ${REASON}\nx = { secret: config.secret };`, UNUSED],
    ["in a string", `const s = "// ${REASON}";\n${SECRET}`, FOUND],
  ])("W6 a marker %s", (_, text, ...rules) => {
    const { code, rules: found } = audit(project({ "a.tsx": `${IMPORT}${text}\n` }));
    expect({ code, found }).toEqual({ code: rules.length > 0 ? 1 : 0, found: rules });
  });

  test("W2 a page is no policy, and what drives a browser is no page", () => {
    const seeds = 'import { chromium } from "playwright";\nlocalStorage.setItem("token", t);\n';
    const files = { "src/auth.ts": IMPORT, "src/rbac.tsx": POLICY, "docs/audit.ts": seeds };
    expect(audit(project(files)).rules).toEqual([]);
  });

  test("W1 options from a variable are a question, not an error", () => {
    const { code, rules } = audit(project({ "a.ts": `${IMPORT}${auth("emailAndPassword: m")}` }));
    expect([code, ...rules]).toEqual([0, "reset-keeps-sessions", "sign-up-reveals-accounts"]);
  });

  test.each<readonly [name: string, policy: string, spec: string, tested: boolean]>([
    ["the file itself", "src/policy.ts", 'import { can } from "./policy.js"', true],
    ["its folder", "src/policy/index.ts", 'import { can } from "./policy"', true],
    ["an alias", "src/policy.ts", 'import { can } from "#app/policy.ts"', true],
    ["a package of the workspace", "src/policy.ts", 'import { can } from "@own/policy"', true],
    ["nothing", "src/policy/index.ts", 'import { x } from "./x"', false],
    ["its types only", "src/policy.ts", 'import type { P } from "./policy"', false],
    ["a foreign package", "src/policy.ts", 'import { r } from "some-lib/policy"', false],
    ["another file of that name", "src/policy.ts", 'import { r } from "./other/policy"', false],
  ])("W2 the test imports %s", (_, policy, spec, tested) => {
    const dependencies = { "some-lib": "1.0.0", "@own/policy": "workspace:*" };
    const root = project({
      "package.json": manifest({ dependencies }),
      "src/auth.ts": IMPORT,
      [policy]: POLICY,
      "src/a.test.ts": `${spec};\n`,
    });
    expect(audit(root).rules).toEqual(tested ? [] : ["policy-without-test"]);
  });

  test("W2 the test reaches the policy through its fixture", () => {
    const load = 'export const load = () => import("./policy");\n';
    const files = { "src/auth.ts": IMPORT, "src/policy.ts": POLICY, "src/authFixture.ts": load };
    const used = { ...files, "src/a.test.ts": 'import { load } from "./authFixture";\n' };
    expect(audit(project(used)).rules).toEqual([]);
    expect(audit(project(files)).rules).toEqual(["policy-without-test"]);
  });

  test("W1 the old command in a script counts, its name in a comment does not", () => {
    const cli = "npx @better-auth/cli@latest generate";
    const rules = (json: object) =>
      audit(project({ "a.ts": IMPORT, "package.json": manifest(json) })).rules;
    expect(rules({ scripts: { gen: cli } })).toEqual(["old-cli"]);
    expect(rules({ "//": cli, scripts: { gen: "auth generate" } })).toEqual([]);
  });

  test("W3 a link that leads nowhere or outside is named, and the rest is read", () => {
    const outside = project({ "b.ts": 'localStorage.setItem("token", t);\n' });
    const root = project({ "a.ts": `${IMPORT}o = { disableCSRFCheck: true };\n` });
    symlinkSync(join(scratch, "nothing.ts"), join(root, "gone.ts"));
    symlinkSync(outside, join(root, "shared"));
    const { err, rules } = audit(root);
    expect(rules).toEqual(["protection-disabled"]);
    expect(err).toMatch(/not read: gone.ts[^]*not read: shared/);
  });

  test("W3 a rule with a broken pattern is an input error", () => {
    const rule = { id: "x", severity: "error", kind: "text", pattern: "(" };
    const list = { rules: [{ ...rule, message: "m", fix: "f", reference: "r" }] };
    const root = project({ "a.ts": IMPORT, "rules.json": manifest(list) });
    const { code, err } = run(AUDIT, ["--root", root, "--rules", join(root, "rules.json")]);
    expect(code).toBe(2);
    expect(err).toContain("rule x");
  });
});

// --- auth-probe -------------------------------------------------------------

/** A small app: `session=t1` is one. A row of `routes` is method, path, handler and what it matches. */
const app = (routes: string): string => `
const live = new Set();
let count = 0;
const say = (status, body = null, headers = {}) => new Response(JSON.stringify(body), { status, headers });
const cookie = (r) => r.headers.get("cookie") ?? "";
const HOME = "http://app.test";
const guard = (r) => say(live.has(cookie(r)) ? 200 : 401);
const only = (text) => (r) => say(text.test(cookie(r)) ? 200 : 401);
const ours = (right) => (r) => (right(r.headers.get("origin")) ? guard(r) : say(403));
const at = (method, path, handler, match = RegExp("^" + path.replace("*", ".*") + "$")) => ({ method, path, handler, match });
const routes = [at("GET", "/me", (r) => guard(r)), ${routes}];
const library = {
  "sign-in/email": (r, body) => {
    count += 1;
    if (count === 2 && globalThis.limited) return say(429, null, { "X-Retry-After": "1" });
    if (body.password !== "right") return say(count > 9 ? 429 : 401);
    const pair = (globalThis.sid ? "sid=t" : "session=t") + count;
    live.add(pair);
    return say(200, { token: "t" + count }, { "set-cookie": pair + "; Path=/; HttpOnly; SameSite=Lax" });
  },
  "sign-out": (r) => say(r.headers.get("origin") !== HOME ? 403 : (live.delete(cookie(r)), 200)),
  "get-session": (r) => say(200, live.has(cookie(r)) ? {} : null),
  "request-password-reset": () => say(400, { code: "RESET_PASSWORD_DISABLED" }),
};
export default { routes, request: async (url, init) => {
  const r = new Request(url, init);
  const { pathname } = new URL(url);
  const own = library[pathname.replace("/api/auth/", "")];
  const found = routes.find((it) => [r.method, "ALL"].includes(it.method) && it.match.test(pathname));
  return own ? own(r, r.method === "GET" ? {} : await r.json()) : (found?.handler(r) ?? say(404));
} };
`;

describe("auth-probe", () => {
  test.each<readonly [name: string, routes: string, code: number, line: string]>([
    ["a right app", 'at("ALL", "/a", ours((o) => o === HOME))', 0, "SKIP  reset-reveals"],
    ["a limit that ends", `...(globalThis.limited = [])`, 0, "PASS  sign-in-rotates"],
    ["a cookie with its own name", "...(globalThis.sid = [])", 0, "PASS  sign-in-rotates"],
    ["an open route for every method", 'at("ALL", "/a", (r) => say(200))', 1, "signed-out GET /a"],
    ["an open route of another method", 'at("PURGE", "/a", (r) => say(200))', 1, "PURGE /a"],
    ["a middleware that answers", 'at("ALL", "/f/*", (r, next) => say(200))', 1, "ALL /f/*"],
    ["one that does not", 'at("ALL", "/f/*", (r, next) => say(404))', 0, "PASS  sign-in-rotates"],
    ["any cookie", 'at("GET", "/a", only(/session=/))', 1, "to a made-up session cookie"],
    ["an ended session", 'at("GET", "/a", only(/session=t/))', 1, "FAIL  sign-out-revokes"],
    ["the end of an origin", 'at("POST", "/a", ours((o) => /app.test$/.test(o)))', 1, "//evilapp"],
    ["no origin", 'at("POST", "/a", ours((o) => !o || o === HOME))', 1, "without Origin"],
    ["a webhook", 'at("POST", "/a", (r) => say(401))', 0, "PASS  foreign-origin POST /a"],
    ["a public POST", 'at("POST", "/p", (r) => say(200))', 0, "SKIP  foreign-origin POST /p"],
    ["a pattern", 'at("GET", "/:n{[0-9]{4}}", guard, /^.[0-9]{4}$/)', 0, "0 failed"],
    ["a pattern nobody can guess", 'at("GET", "/:n{x[0-9]y}", guard)', 2, "UNCHECKED"],
    ["a limit on a route", 'at("GET", "/a", (r) => say(429))', 2, "the limit answered first"],
    ["silence", 'at("GET", "/a", (r) => new Promise(() => {}))', 1, "gives no answer"],
  ])(
    "W4, W5 %s",
    (name, routes, code, line) => {
      const module = join(project({ "app.js": app(routes) }), "app.js");
      const named = name === "a public POST" ? ["--public", "POST /p"] : [];
      const args = [module, "--origin", "http://app.test", "--user", "a@app.test:right", ...named];
      const result = run(PROBE, args);
      expect(result.out + result.err).toContain(line);
      expect(result.code).toBe(code);
    },
    30_000,
  );
});
