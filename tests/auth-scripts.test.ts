/**
 * Laws and controls for the scripts of the topic `auth`.
 *
 * Statements:
 *   A1  auth-audit: every rule reports its seeded violation, also with any
 *       comment, string or closing tag before it on the same line, and does
 *       not report the same text inside a comment.
 *   A2  auth-audit: the corrected form of each violation is not reported.
 *   A3  auth-audit: an option that is only named in a comment counts as
 *       missing, and one in the text of a string is not reported.
 *   P1  auth-probe: a right app passes; an app with one fault fails exactly
 *       the check of that fault.
 *   P2  auth-probe: a run that established nothing (no route to check, only
 *       public routes and no account, a limit that answers first), a
 *       --public that names no route and an account that cannot sign in are
 *       input errors.
 *   P3  auth-probe: an error of the server, an empty body or another cookie
 *       never stands for a right answer.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/auth-scripts.test.ts
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const AUDIT = join(SKILL, "scripts/auth/auth-audit.ts");
const PROBE = join(SKILL, "scripts/auth/auth-probe.ts");
const RULES = join(SKILL, "assets/auth/audit-rules.json");
/** Each run of a law starts scripts several times: well above the default 5 s. */
const LAW_MS = 60_000;

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".auth-scripts-"));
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

// --- auth-audit -------------------------------------------------------------

const IMPORT =
  'import { betterAuth } from "better-auth";\nimport { bearer } from "better-auth/plugins";\n';

const EMAIL = "requireEmailVerification: true, revokeSessionsOnPasswordReset: true";
const ORIGIN = "disableOriginCheck: false";
const ADDRESS = 'ipAddress: { ipAddressHeaders: ["x-client-ip"] }';
const authWith = (email: string, advanced: string): string =>
  `a = betterAuth({ emailAndPassword: { ${email} }, advanced: { ${advanced} } });`;
const GOOD_AUTH = authWith(EMAIL, `${ORIGIN}, ${ADDRESS}`);

/** Rules that one line of one file decides. */
const LINES = [
  {
    rule: "protection-disabled",
    bad: "o = { disableCSRFCheck: true };",
    good: "o = { disableCSRFCheck: false };",
  },
  {
    rule: "any-origin-trusted",
    bad: 'o = { trustedOrigins: ["https://a.test", "*"] };',
    good: 'o = { trustedOrigins: ["https://a.test"] };',
  },
  {
    rule: "cookie-readable-by-script",
    bad: "o = { httpOnly: false };",
    good: "o = { httpOnly: true };",
  },
  {
    rule: "session-cookie-flags",
    bad: 'setCookie(c, "session", id, { httpOnly: true, sameSite: "Lax" });',
    good: 'setCookie(c, "session", id, { httpOnly: true, sameSite: "Lax", secure: true });',
  },
  {
    rule: "token-in-web-storage",
    bad: 'localStorage.setItem("accessToken", value);',
    good: 'localStorage.setItem("theme", value);',
  },
  {
    rule: "provider-trusted",
    bad: 'o = { accountLinking: { trustedProviders: ["x"] } };',
    good: "o = { accountLinking: { enabled: true } };",
  },
  {
    rule: "bearer-without-signature",
    bad: "p = [bearer()];",
    good: "p = [bearer({ requireSignature: true })];",
  },
  { rule: "test-login-in-app", bad: "p = [testUtils()];", good: "p = [passkey()];" },
  {
    rule: "reset-keeps-sessions",
    bad: authWith("requireEmailVerification: true", `${ORIGIN}, ${ADDRESS}`),
    good: GOOD_AUTH,
  },
  {
    rule: "sign-up-reveals-accounts",
    bad: authWith("revokeSessionsOnPasswordReset: true", `${ORIGIN}, ${ADDRESS}`),
    good: GOOD_AUTH,
  },
  {
    rule: "sign-up-verification-unread",
    bad: GOOD_AUTH.replace(/requireEmailVerification: true/, "requireEmailVerification: verify"),
    good: GOOD_AUTH,
  },
  {
    rule: "secret-in-code",
    bad: 'o = { clientSecret: "0123456789abcdef" };',
    good: "o = { clientSecret: config.clientSecret };",
  },
  { rule: "checks-off-in-tests", bad: authWith(EMAIL, ADDRESS), good: GOOD_AUTH },
  { rule: "client-names-its-address", bad: authWith(EMAIL, ORIGIN), good: GOOD_AUTH },
  {
    rule: "revoked-session-lives-on",
    bad: "o = { session: { cookieCache: { enabled: true, maxAge: 300 } } };",
    good: "o = { session: { cookieCache: { enabled: false } } };",
  },
  {
    rule: "extended-cookie-dropped",
    bad: "s = await auth.api.getSession({ headers });",
    good: "s = await auth.api.getSession({ headers, returnHeaders: true });",
  },
  {
    rule: "active-organization-as-right",
    bad: "id = session.activeOrganizationId;",
    good: 'column = { activeOrganizationId: text("active_organization_id") };',
  },
  {
    rule: "credential-in-log",
    bad: 'logger.info("signed in", { token: session.token });',
    good: 'logger.info("signed in", { userId: user.id });',
  },
] as const;

interface ProjectCase {
  readonly rule: string;
  readonly bad: Readonly<Record<string, string>>;
  readonly good: Readonly<Record<string, string>>;
}

const SOURCE = { "src/auth.ts": IMPORT, "src/policy.ts": "export const can = () => false;\n" };

/** Rules that need several files. */
const PROJECTS: readonly ProjectCase[] = [
  {
    rule: "policy-without-test",
    bad: { ...SOURCE, "src/other.test.ts": 'import { x } from "./other.ts";\n' },
    good: { ...SOURCE, "src/policy.test.ts": 'import { can } from "./policy.ts";\n' },
  },
  {
    rule: "old-cli",
    bad: {
      "src/auth.ts": IMPORT,
      "package.json": '{ "devDependencies": { "@better-auth/cli": "1.4.21" } }\n',
    },
    good: {
      "src/auth.ts": IMPORT,
      "package.json": '{ "devDependencies": { "auth": "1.7.31" } }\n',
    },
  },
];

function reported(files: Readonly<Record<string, string>>): string[] {
  const result = spawnSync("bun", [AUDIT, "--root", project(files), "--json"], {
    encoding: "utf8",
  });
  if (result.status === 2) throw new Error(`auth-audit refused the input: ${result.stderr}`);
  return listOf(result.stdout, "findings").map(({ rule }) => String(rule));
}

/** What may stand before a violation on its line without hiding it. */
const before = fc.constantFrom(
  "",
  "/* note */ ",
  "s = 'it is'; ",
  "s = `a ${b} c`; ",
  "s = <p>text</p>; ",
  "s = <hr />; ",
  "s = /[/]'/; ",
  "s = a / b; ",
);

describe("auth-audit", () => {
  test("the cases cover every rule of the list", () => {
    const rules = listOf(readFileSync(RULES, "utf8"), "rules").map(({ id }) => String(id));
    const covered = [...LINES, ...PROJECTS].map(({ rule }) => rule);
    expect(covered.toSorted()).toEqual(rules.toSorted());
  });

  test(
    "A1 code before a violation never hides it, and a comment never holds one",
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

  test.each([...LINES])("A1, A2 %o", ({ rule, bad, good }) => {
    expect(reported({ "a.tsx": `${IMPORT}${bad}\n` })).toEqual([rule]);
    expect(reported({ "a.tsx": `${IMPORT}${good}\n` })).toEqual([]);
  });

  test.each([...PROJECTS])("A1, A2 %o", ({ rule, bad, good }) => {
    expect(reported(bad)).toEqual([rule]);
    expect(reported(good)).toEqual([]);
  });

  test("A3 the text of a string is no option", () => {
    const text = 's = "httpOnly: false, disableCSRFCheck: true";';
    expect(reported({ "a.ts": `${IMPORT}${text}\n` })).toEqual([]);
  });

  test("A3 an option in a comment is a missing option", () => {
    const hidden = authWith(EMAIL, `/* ${ORIGIN} */ ${ADDRESS}`);
    expect(reported({ "a.ts": `${IMPORT}${hidden}\n` })).toEqual(["checks-off-in-tests"]);
  });
});

// --- auth-probe -------------------------------------------------------------

/**
 * An application with at most one fault, as the source of a module. It has
 * the two members of a Hono app the probe uses, so the laws need no package.
 */
const app = (fault: string): string => `
const fault = ${JSON.stringify(fault)};
const HOME = "https://app.test";
let count = 0;
const guesses = new Map();
const live = new Set();
const answer = (status, body = null, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers });
const broken = () => new Response(null, { status: 500 });
function request(input, init = {}) {
  const { pathname } = new URL(input);
  const headers = new Headers(init.headers);
  const cookie = headers.get("cookie") ?? "";
  const foreign = headers.get("origin") !== HOME;
  const body = init.body === undefined ? {} : JSON.parse(init.body);
  if (pathname === "/api/auth/sign-in/email") {
    if (body.password !== "right") {
      // The fault believes the address that the client writes itself.
      const from = fault === "guessing-limited" ? (headers.get("x-forwarded-for") ?? "") : "";
      guesses.set(from, (guesses.get(from) ?? 0) + 1);
      if (guesses.get(from) > 5) return answer(429);
      if (fault === "wrong passwords break it") return broken();
      return answer(401, fault === "sign-in-reveals" ? body.email : "wrong");
    }
    count += 1;
    if (fault === "the second sign-in breaks" && count === 2) return broken();
    if (fault === "the limit comes first" && count === 2) return answer(429);
    const same = fault === "sign-in-rotates" || fault === "only another cookie is new";
    const id = "__Host-session=" + (same ? "same" : "s" + count);
    live.add(id);
    const flags = fault === "cookie-flags" ? "Path=/; Secure; SameSite=Lax" : "Path=/; HttpOnly; Secure; SameSite=Lax";
    const other = fault === "only another cookie is new" ? [["set-cookie", "seen=" + count]] : [];
    return answer(200, {}, [["set-cookie", id + "; " + flags], ...other]);
  }
  if (pathname === "/api/auth/sign-out") {
    if (foreign && fault !== "foreign-origin sign-out") return answer(403);
    if (!foreign && fault !== "sign-out-revokes") live.delete(cookie.split("; ")[0]);
    return answer(200, {});
  }
  if (pathname === "/api/auth/get-session") {
    const found = live.has(cookie.split("; ")[0]);
    if (fault === "nobody is ever signed in") return answer(200);
    if (fault === "the session store breaks" && !found) return broken();
    return answer(200, found ? {} : null);
  }
  if (pathname === "/api/auth/request-password-reset") {
    if (body.redirectTo !== undefined && fault !== "foreign-redirect") return answer(403);
    if (fault === "the reset breaks") return broken();
    return answer(200, fault === "reset-reveals" ? body.email : "sent");
  }
  if (pathname === "/api/session") return answer(200);
  const name = init.method === "GET" ? "GET /api/items" : "POST /api/items/:id";
  if (init.method !== "GET" && foreign && fault !== "foreign-origin " + name) return answer(403);
  if (live.has(cookie.split("; ")[0])) return answer(200);
  return answer(fault === "signed-out " + name ? 200 : 401);
}
const routes = [
  { method: "ALL", path: "/*" },
  { method: "POST", path: "/api/auth/*" },
  { method: "GET", path: "/api/session" },
  { method: "GET", path: "/api/items" },
  { method: "POST", path: "/api/items/:id" },
];
export default { routes, request };
export const empty = { routes: routes.slice(0, 2), request };
export const open = { routes: routes.slice(0, 3), request };
`;

const CHECKS = [
  "signed-out GET /api/items",
  "signed-out POST /api/items/:id",
  "cookie-flags",
  "sign-in-rotates",
  "foreign-origin POST /api/items/:id",
  "foreign-origin sign-out",
  "sign-in-reveals",
  "reset-reveals",
  "foreign-redirect",
  "sign-out-revokes",
  "guessing-limited",
] as const;

const USER = ["--user", "a@app.test:right"];
const PUBLIC = ["--public", "GET /api/session"];

function probe(fault: string, args: readonly string[]) {
  const module = join(project({ "app.js": app(fault) }), "app.js");
  const result = spawnSync("bun", [PROBE, module, "--origin", "https://app.test", ...args], {
    encoding: "utf8",
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

describe("auth-probe", () => {
  test("P1 a right app passes every check", () => {
    const { code, out } = probe("none", [...USER, ...PUBLIC, "--json"]);
    const checks = listOf(out, "checks");
    expect(checks.map(({ id }) => id)).toEqual([...CHECKS]);
    expect(checks.map(({ verdict }) => verdict)).toEqual(CHECKS.map(() => "PASS"));
    expect(code).toBe(0);
  });

  test.each([...CHECKS])("P1 the fault %s fails its own check and no other", (fault) => {
    const { code, out } = probe(fault, [...USER, ...PUBLIC, "--json"]);
    const failed = listOf(out, "checks").filter(({ verdict }) => verdict === "FAIL");
    expect(failed.map(({ id }) => id)).toEqual([fault]);
    expect(code).toBe(1);
  });

  test.each([
    ["the second sign-in breaks", "sign-in-rotates"],
    ["only another cookie is new", "sign-in-rotates"],
    ["wrong passwords break it", "sign-in-reveals"],
    ["the reset breaks", "reset-reveals"],
    ["the session store breaks", "sign-out-revokes"],
    ["nobody is ever signed in", "sign-out-revokes"],
  ])("P3 when %s, %s fails", (fault, id) => {
    const { code, out } = probe(fault, [...USER, ...PUBLIC, "--json"]);
    const failed = listOf(out, "checks").filter(({ verdict }) => verdict === "FAIL");
    expect(failed.map((check) => check["id"])).toEqual([id]);
    expect(code).toBe(1);
  });

  test("P2 a limit that answers first leaves the statement open", () => {
    const { code, out, err } = probe("the limit comes first", [...USER, ...PUBLIC]);
    expect({ code, out }).toEqual({ code: 2, out: "" });
    expect(err).toContain("the limit answered first");
  });

  test("P1 a public route that nobody named is a failure", () => {
    const { code, out } = probe("none", []);
    expect(out).toContain("FAIL  signed-out GET /api/session");
    expect(code).toBe(1);
  });

  test.each([
    { name: "no route to check", args: ["--export", "empty"], message: "no route outside" },
    {
      name: "a run with public routes only",
      args: ["--export", "open", ...PUBLIC],
      message: "nothing to check",
    },
    { name: "an unknown public route", args: ["--public", "GET /x"], message: "names no route" },
    { name: "a wrong password", args: [...PUBLIC, "--user", "a@app.test:no"], message: "sign in" },
  ])("P2 $name is an input error", ({ args, message }) => {
    const { code, out, err } = probe("none", args);
    expect({ code, out }).toEqual({ code: 2, out: "" });
    expect(err).toContain(message);
  });
});
