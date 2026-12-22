#!/usr/bin/env bun
/**
 * Imports a Hono app that signs users in with Better Auth and asks it what a
 * stranger, another site and a thief would ask. No server is started: the
 * requests go through `app.request()`, so every middleware runs.
 *
 *   bun auth-probe.ts <module> --origin <url> [--public "<METHOD> <path>"]...
 *                     [--user <email>:<password>] [--auth-path <path>]
 *                     [--export <name>] [--json]
 *
 * The module exports the app on a throwaway database, for example
 * templates/auth/server/src/test/probe-app.ts. NEVER an app on real data: a
 * route without protection is found by its handler running.
 *
 * Statements (the contract):
 *   1. Every route outside the auth path answers 401 without a session,
 *      unless it is named with --public. A new route without a check is a
 *      failure, not an omission.
 *   2. With --user: the session cookie has HttpOnly, SameSite, Path=/ and
 *      no Domain, and on https also Secure and a prefix; a second
 *      successful sign-in gives another session value; and a cookie that
 *      finds a session before the sign-out gets 200 and no session after it.
 *   3. With --user: every route that changes something, and sign-out,
 *      refuse a request of a foreign origin with 403.
 *   4. With --user: sign-in and password reset answer the same for a known
 *      and an unknown address; a redirect to a foreign site is refused.
 *   5. With --user: repeated wrong passwords end in 429, also when each
 *      request claims another X-Forwarded-For.
 *   6. A run that established nothing is an input error, never a pass: an
 *      app without a route, or one whose every route is named with --public
 *      when there is no --user. An answer 429 that comes before a statement
 *      could be checked is one too.
 *
 * Exit codes:
 *   0  every check passed or was skipped
 *   1  at least one check failed
 *   2  input error (bad argument, module not found, no app exported, no
 *      route to check, a --public that names no route, --user cannot sign
 *      in, the limit answered before a check)
 *
 * What it cannot see: a 403 for a foreign origin may have another cause than
 * the origin check, for example a missing right.
 *
 * Needs: Bun, and the dependencies of the app installed in its project.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

interface Route {
  readonly method: string;
  readonly path: string;
}

interface ProbeApp {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
  readonly routes: readonly Route[];
}

type Verdict = "PASS" | "FAIL" | "SKIP";

interface Check {
  readonly id: string;
  readonly verdict: Verdict;
  readonly detail: string;
}

class InputError extends Error {}

const USAGE = `Usage: bun auth-probe.ts <module> --origin <url> [options]

Asks a Hono app with Better Auth what a stranger, another site and a thief
would ask. Use an app on a throwaway database.

  <module>                 a file that exports the app instance
  --origin <url>           the origin of the front end, as the app is configured
  --public "<METHOD> <path>"  a route that needs no session; repeat it
  --user <email>:<password>   an account to sign in with; enables most checks
  --auth-path <path>       where Better Auth is mounted (default: /api/auth)
  --export <name>          the export that holds the app (default: default)
  --json                   print the checks as JSON
  --help                   print this text

Exit codes: 0 every check passed or was skipped, 1 a check failed,
2 input error.`;

const FOREIGN_ORIGIN = "https://probe-foreign-origin.invalid";
const UNKNOWN_ADDRESS = "probe-nobody@probe.invalid";
const WRONG_PASSWORD = "probe wrong password 0123456789";
const SOME_ID = "00000000-0000-7000-8000-000000000000";
const METHODS: ReadonlySet<string> = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
/** More wrong passwords in a row than any sensible limit allows. */
const GUESSES = 25;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function parseArgs(argv: readonly string[]) {
  const options = {
    module: "",
    origin: "",
    publicRoutes: new Set<string>(),
    user: undefined as { email: string; password: string } | undefined,
    authPath: "/api/auth",
    exportName: "default",
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--origin") options.origin = value();
    else if (arg === "--public") options.publicRoutes.add(value());
    else if (arg === "--user") {
      const [email = "", ...rest] = value().split(":");
      const password = rest.join(":");
      if (email === "" || password === "") throw new InputError("--user is <email>:<password>");
      options.user = { email, password };
    } else if (arg === "--auth-path") options.authPath = value().replace(/\/$/, "");
    else if (arg === "--export") options.exportName = value();
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else if (options.module === "") options.module = arg;
    else throw new InputError(`unexpected argument: ${arg}`);
  }
  if (options.help) return options;
  if (options.module === "") throw new InputError("the module is missing");
  if (!URL.canParse(options.origin))
    throw new InputError("--origin needs the URL of the front end");
  options.origin = new URL(options.origin).origin;
  return options;
}

type Options = ReturnType<typeof parseArgs>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRoute(value: unknown): value is Route {
  return (
    isRecord(value) && typeof value["method"] === "string" && typeof value["path"] === "string"
  );
}

function isApp(value: unknown): value is ProbeApp {
  if (!isRecord(value)) return false;
  const routes = value["routes"];
  return typeof value["request"] === "function" && Array.isArray(routes) && routes.every(isRoute);
}

/** The routes outside the auth path, each once, as "GET /api/x/:id". */
function routesToCheck(app: ProbeApp, options: Options): Route[] {
  const names = new Set<string>();
  const all = app.routes.filter(({ method, path }) => {
    const name = `${method} ${path}`;
    const wanted =
      METHODS.has(method) && !path.startsWith(`${options.authPath}/`) && !names.has(name);
    if (wanted) names.add(name);
    return wanted;
  });
  for (const name of options.publicRoutes)
    if (!names.has(name))
      throw new InputError(`--public "${name}" names no route (routes: ${[...names].join(", ")})`);
  if (all.length === 0) throw new InputError(`the app has no route outside ${options.authPath}`);
  const checked = all.filter(({ method, path }) => !options.publicRoutes.has(`${method} ${path}`));
  if (checked.length === 0 && options.user === undefined)
    throw new InputError(
      "every route is named with --public and there is no --user: nothing to check",
    );
  return checked;
}

/** Fills parameters: "/a/:id{[0-9]+}/*" becomes an address that can be sent. */
const addressOf = (path: string): string =>
  path.replaceAll(/:\w+(?:\{[^}]*\})?\??/g, SOME_ID).replaceAll("*", "probe");

const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0] ?? "")
    .join("; ");

/** The cookie that carries the session, as the server set it. A deletion is no session. */
function sessionCookieOf(response: Response): string | undefined {
  const named = response.headers.getSetCookie().filter((cookie) => {
    const [name = "", value = ""] = (cookie.split(";", 1)[0] ?? "").split("=");
    return /session/i.test(name) && value !== "";
  });
  // Better Auth can set a second one with a cached copy of the session.
  return named.find((cookie) => /^[^=]*session_token=/.test(cookie)) ?? named[0];
}

/** "name=value" of a cookie, without its attributes. */
const pairOf = (cookie: string): string => cookie.split(";", 1)[0] ?? "";

const answer = async (response: Response): Promise<string> =>
  `${response.status} ${await response.text()}`;

function cookieProblems(cookie: string, https: boolean): string[] {
  const [pair = "", ...attributes] = cookie.split(/;\s*/);
  const has = (pattern: RegExp) => attributes.some((attribute) => pattern.test(attribute));
  const problems: string[] = [];
  if (!has(/^httponly$/i)) problems.push("no HttpOnly");
  if (!has(/^samesite=(?:lax|strict)$/i)) problems.push("SameSite is not Lax or Strict");
  if (!has(/^path=\/$/i)) problems.push("no Path=/");
  if (has(/^domain=/i)) problems.push("a Domain sends it to every subdomain");
  if (https && !has(/^secure$/i)) problems.push("no Secure");
  if (https && !/^__(?:Host|Secure)-/.test(pair))
    problems.push("no __Host- or __Secure- in the name");
  return problems;
}

async function probe(app: ProbeApp, options: Options): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (id: string, problem: string | undefined, passed: string) =>
    checks.push({
      id,
      verdict: problem === undefined ? "PASS" : "FAIL",
      detail: problem ?? passed,
    });
  const { origin, authPath, user } = options;

  const send = async (
    method: string,
    path: string,
    init: { readonly body?: unknown; readonly headers?: Readonly<Record<string, string>> } = {},
  ): Promise<Response> => {
    const headers: Record<string, string> = { Origin: origin, ...init.headers };
    const request: RequestInit = { method, headers };
    if (method !== "GET") {
      headers["Content-Type"] = "application/json";
      request.body = JSON.stringify(init.body ?? {});
    }
    return app.request(`${origin}${path}`, request);
  };
  /** An answer of the limit says nothing about the statement that was asked. */
  const beforeLimit = (id: string, response: Response): Response => {
    if (response.status !== 429) return response;
    throw new InputError(`${id}: the limit answered first (429); probe a fresh app`);
  };
  const post = (path: string, body: unknown, headers: Readonly<Record<string, string>> = {}) =>
    send("POST", `${authPath}${path}`, { body, headers });

  // 1. Every route without a session.
  const routes = routesToCheck(app, options);
  for (const { method, path } of routes) {
    const response = await send(method, addressOf(path));
    // Never read the body: an open stream would not end.
    await response.body?.cancel();
    const { status } = response;
    const problem =
      status === 401
        ? undefined
        : status === 400 || status === 422
          ? `answers ${status}: it looks at the input before the session`
          : `answers ${status}, not 401: no session check, or a public route that is not named`;
    add(`signed-out ${method} ${path}`, problem, "401");
  }

  if (user === undefined) {
    checks.push({
      id: "sign-in",
      verdict: "SKIP",
      detail: "pass --user to check the cookie, foreign origins, equal answers and the limit",
    });
    return checks;
  }

  // 2. The cookie.
  const signedIn = await post("/sign-in/email", user);
  const cookie = sessionCookieOf(signedIn);
  if (signedIn.status !== 200 || cookie === undefined)
    throw new InputError(`--user cannot sign in: ${signedIn.status} ${await signedIn.text()}`);
  const problems = cookieProblems(cookie, origin.startsWith("https:"));
  add(
    "cookie-flags",
    problems.length === 0 ? undefined : problems.join(", "),
    cookie.split(";").slice(1).join(";").trim(),
  );
  const mine = { Cookie: cookiesOf(signedIn) };
  const again = beforeLimit("sign-in-rotates", await post("/sign-in/email", user));
  const second = sessionCookieOf(again);
  add(
    "sign-in-rotates",
    again.status !== 200 || second === undefined
      ? `the second sign-in answers ${again.status} and ${second === undefined ? "no" : "a"} session cookie`
      : pairOf(second) === pairOf(cookie)
        ? "a second sign-in gives the same session"
        : undefined,
    "a second sign-in gives another session",
  );

  // 3. Another site, with the cookie the browser would add.
  const foreign = { ...mine, Origin: FOREIGN_ORIGIN };
  for (const { method, path } of routes.filter((route) => route.method !== "GET")) {
    const response = await send(method, addressOf(path), { headers: foreign });
    await response.body?.cancel();
    add(
      `foreign-origin ${method} ${path}`,
      response.status === 403 ? undefined : `answers ${response.status}, not 403`,
      "403",
    );
  }
  const forged = await post("/sign-out", {}, foreign);
  add(
    "foreign-origin sign-out",
    forged.status === 403 ? undefined : `answers ${forged.status}, not 403`,
    "403",
  );

  // 4. Equal answers, and redirects.
  /** Two equal errors of the server are equal answers too, and prove nothing. */
  const compare = async (
    id: string,
    path: string,
    expected: number,
    known: unknown,
    unknown: unknown,
  ) => {
    const ofKnown = beforeLimit(id, await post(path, known));
    const ofUnknown = beforeLimit(id, await post(path, unknown));
    const right = ofKnown.status === expected && ofUnknown.status === expected;
    const [first, other] = [await answer(ofKnown), await answer(ofUnknown)];
    add(
      id,
      right && first === other
        ? undefined
        : `expected ${expected} twice with one body; known address: ${first}; unknown address: ${other}`,
      "the same answer for a known and an unknown address",
    );
  };
  await compare(
    "sign-in-reveals",
    "/sign-in/email",
    401,
    { ...user, password: WRONG_PASSWORD },
    { email: UNKNOWN_ADDRESS, password: WRONG_PASSWORD },
  );
  await compare(
    "reset-reveals",
    "/request-password-reset",
    200,
    { email: user.email },
    { email: UNKNOWN_ADDRESS },
  );
  const redirect = beforeLimit(
    "foreign-redirect",
    await post("/request-password-reset", {
      email: UNKNOWN_ADDRESS,
      redirectTo: `${FOREIGN_ORIGIN}/reset`,
    }),
  );
  add(
    "foreign-redirect",
    redirect.status === 403 ? undefined : `redirectTo another site answers ${redirect.status}`,
    "403",
  );

  // 5. The old cookie after sign-out. Better Auth answers "nobody" with 200 and null.
  const NOBODY = "200 null";
  const ask = async () => answer(await send("GET", `${authPath}/get-session`, { headers: mine }));
  const before = await ask();
  const out = await post("/sign-out", {}, mine);
  const after = await ask();
  add(
    "sign-out-revokes",
    !before.startsWith("200 ") || before === NOBODY
      ? "the cookie found no session before the sign-out, so its end was not seen"
      : out.status !== 200
        ? `sign-out answers ${out.status}`
        : after === NOBODY
          ? undefined
          : `after the sign-out the old cookie gets ${after.slice(0, 3)}, not "nobody"`,
    "the old cookie found a session before and finds none after",
  );

  // 6. Guessing. Last, because it uses up the limit.
  let limitedAt = 0;
  for (let i = 1; i <= GUESSES && limitedAt === 0; i++) {
    const guess = await post(
      "/sign-in/email",
      { ...user, password: `${WRONG_PASSWORD}${i}` },
      { "X-Forwarded-For": `198.51.100.${i}` },
    );
    if (guess.status === 429) limitedAt = i;
  }
  add(
    "guessing-limited",
    limitedAt === 0
      ? `${GUESSES} wrong passwords from "different" X-Forwarded-For addresses, and no 429`
      : undefined,
    `429 after ${limitedAt - 1} more wrong passwords`,
  );
  return checks;
}

async function loadApp(options: Options): Promise<ProbeApp> {
  const file = resolve(options.module);
  if (!existsSync(file)) throw new InputError(`no such file: ${file}`);
  let loaded: unknown;
  try {
    loaded = await import(file);
  } catch (error) {
    throw new InputError(`cannot import ${file}: ${messageOf(error)}`);
  }
  const app = isRecord(loaded) ? loaded[options.exportName] : undefined;
  if (!isApp(app))
    throw new InputError(`the export "${options.exportName}" of ${file} is not a Hono app`);
  return app;
}

/** The app logs the refusals the probe provokes. They are not part of the result. */
async function quietly<Result>(work: () => Promise<Result>): Promise<Result> {
  const names = ["log", "info", "warn", "error"] as const;
  const originals = names.map((name) => console[name]);
  for (const name of names) console[name] = () => {};
  try {
    return await work();
  } finally {
    names.forEach((name, index) => {
      console[name] = originals[index] ?? console[name];
    });
  }
}

async function main(): Promise<number> {
  let options: Options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`auth-probe: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  let checks: Check[];
  try {
    checks = await quietly(async () => probe(await loadApp(options), options));
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`auth-probe: ${error.message}`);
    return 2;
  }

  const failed = checks.filter((check) => check.verdict === "FAIL").length;
  if (options.json)
    console.log(JSON.stringify({ origin: options.origin, failed, checks }, null, 2));
  else {
    for (const check of checks) console.log(`${check.verdict}  ${check.id}  ${check.detail}`);
    console.log(`${checks.length} checks, ${failed} failed`);
  }
  return failed > 0 ? 1 : 0;
}

process.exit(await main());
