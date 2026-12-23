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
 *   1. Every route outside the auth path answers 401 without a session, and
 *      with --user also to a made-up session cookie, unless it is named with
 *      --public. A new route without a check is a failure, not an omission.
 *      A route for every method is asked with GET and POST and is named as
 *      "ALL <path>"; so is a middleware that answers by itself.
 *   2. With --user: the session cookie has HttpOnly, SameSite=Lax or Strict,
 *      Path=/ and no Domain, and on https also Secure and a prefix; a second
 *      successful sign-in gives another session value; and a cookie that
 *      finds a session before the sign-out finds none after it, in no route.
 *   3. With --user: every route that changes something, and sign-out,
 *      refuse a request with the cookie from another site, from a host that
 *      ends in ours, and without an Origin: 403, or 401 from a route that
 *      does not read the cookie. A route named with --public is a SKIP.
 *   4. With --user: sign-in and password reset answer the same for a known
 *      and an unknown address; a redirect to a foreign site is refused.
 *      Without a reset by mail that part is a SKIP.
 *   5. With --user: repeated wrong passwords end in 429, also when each
 *      request claims another X-Forwarded-For.
 *   6. A run that established nothing is an input error, never a pass: an
 *      app without a route, or one whose every route is named with --public
 *      when there is no --user. An answer 429 that comes before a statement
 *      could be checked is one too, after one wait of at most a minute when
 *      the answer names the time. A route whose address cannot be made up
 *      is printed as UNCHECKED. A request without an answer is a failure.
 *
 * Exit codes:
 *   0  every check passed or was skipped
 *   1  at least one check failed
 *   2  input error (bad argument, module not found, no app exported, no
 *      route to check, a --public that names no route, --user cannot sign
 *      in, the limit answered before a check), or a route is UNCHECKED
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
  readonly handler?: unknown;
}

interface ProbeApp {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
  readonly routes: readonly Route[];
}

type Verdict = "PASS" | "FAIL" | "SKIP" | "UNCHECKED";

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
2 input error, or a route is UNCHECKED.`;

const FOREIGN_ORIGIN = "https://probe-foreign-origin.invalid";
const UNKNOWN_ADDRESS = "probe-nobody@probe.invalid";
const WRONG_PASSWORD = "probe wrong password 0123456789";
const SOME_ID = "00000000-0000-7000-8000-000000000000";
/** A preflight has no cookie, and the last three cannot be sent. */
const NOT_ASKED: ReadonlySet<string> = new Set(["OPTIONS", "HEAD", "TRACE", "CONNECT"]);
/** Tried for a parameter with a pattern of its own. */
const VALUES = [SOME_ID, "1", "a", "abc", "a.png", "2026", "2026-01-01"];
const PARAMETER = /:\w+(?:\{((?:[^{}]|\{[^{}]*\})*)\})?\??/g;
const ANSWER_MS = 5000;
const IMPORT_MS = 60_000;
const LONGEST_WAIT_S = 60;
/** Stands for "no answer": no server sends it. */
const SILENCE = 599;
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

interface Routes {
  /** To be asked, each once. */
  readonly checked: readonly Route[];
  /** Entries for every method that may be a middleware: a finding only when one answers by itself. */
  readonly perhaps: readonly Route[];
  readonly named: readonly Route[];
}

const nameOf = ({ method, path }: Route): string => `${method} ${path}`;

/** A handler takes the context, a middleware also `next`. `route()` of Hono wraps both and keeps the original. */
function isHandler(handler: unknown): boolean {
  if (typeof handler !== "function") return false;
  const inner: unknown = Reflect.get(handler, "__COMPOSED_HANDLER");
  return typeof inner === "function" ? isHandler(inner) : handler.length < 2;
}

/** The routes outside the auth path. */
function routesToCheck(app: ProbeApp, options: Options): Routes {
  const routes = new Map<string, Route>();
  const middleware = new Map<string, Route>();
  for (const route of app.routes) {
    if (NOT_ASKED.has(route.method) || route.path.startsWith(`${options.authPath}/`)) continue;
    const asked = route.method !== "ALL" || isHandler(route.handler);
    if (asked) routes.set(nameOf(route), route);
    else if (typeof route.handler === "function") middleware.set(nameOf(route), route);
  }
  const all = [...routes.values()];
  const names = [...routes.keys(), ...middleware.keys()];
  for (const name of options.publicRoutes)
    if (!names.includes(name))
      throw new InputError(`--public "${name}" names no route (routes: ${names.join(", ")})`);
  if (all.length === 0) throw new InputError(`the app has no route outside ${options.authPath}`);
  const isPublic = (route: Route) => options.publicRoutes.has(nameOf(route));
  const checked = all.filter((route) => !isPublic(route));
  if (checked.length === 0 && options.user === undefined)
    throw new InputError(
      "every route is named with --public and there is no --user: nothing to check",
    );
  const methods = (route: Route) =>
    route.method === "ALL" ? ["GET", "POST"].map((method) => ({ ...route, method })) : [route];
  const unique = new Map(checked.flatMap(methods).map((route) => [nameOf(route), route]));
  return {
    checked: [...unique.values()],
    perhaps: [...middleware.values()].filter(
      (route) => !isPublic(route) && !routes.has(nameOf(route)),
    ),
    named: all.filter(isPublic).flatMap(methods),
  };
}

/** Fills parameters: "/a/:id{[0-9]+}/*" becomes an address that can be sent, or undefined. */
function addressOf(path: string): string | undefined {
  let known = true;
  const address = path.replaceAll(PARAMETER, (_, pattern: string | undefined) => {
    if (pattern === undefined) return SOME_ID;
    const value = [...VALUES, ...pattern.split(/[|()]/)].find((it) =>
      new RegExp(`^(?:${pattern})$`).test(it),
    );
    known &&= value !== undefined;
    return value ?? "";
  });
  return known ? address.replaceAll("*", "probe") : undefined;
}

/** Whether a route of the app, other than a middleware, can be the one that answers there. */
function isAnsweredBy(route: Route, method: string, address: string): boolean {
  if (route.method !== method && route.method !== "ALL") return false;
  const pattern = route.path
    .replaceAll(PARAMETER, "\0")
    .replaceAll(/[.+?^${}()|[\]\\]/g, "\\$&")
    .replace(/\/\*$/, "(?:/.*)?")
    .replaceAll(/(?<!\.)\*/g, ".*")
    .replaceAll("\0", "[^/]+");
  return new RegExp(`^${pattern}$`).test(address);
}

/** The result of the work, or undefined when it takes longer. */
async function within<Result>(ms: number, work: Promise<Result>): Promise<Result | undefined> {
  const { promise, resolve: stop } = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => stop(undefined), ms);
  try {
    return await Promise.race([work, promise]);
  } finally {
    clearTimeout(timer);
  }
}

const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0] ?? "")
    .join("; ");

/** The cookie that carries the session, as the server set it. A deletion is no session. */
async function sessionCookieOf(response: Response): Promise<string | undefined> {
  const cookies = response.headers.getSetCookie();
  // Better Auth returns the token in the body too. That finds a cookie with any name.
  const body: unknown = await response
    .clone()
    .json()
    .catch(() => null);
  const token = isRecord(body) ? body["token"] : undefined;
  if (typeof token === "string" && token !== "") {
    const holds = cookies.find((cookie) =>
      pairOf(cookie).includes(`=${encodeURIComponent(token)}`),
    );
    if (holds !== undefined) return holds;
  }
  const named = cookies.filter((cookie) => {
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

const said = ({ status }: Response): string =>
  status === SILENCE ? `gives no answer in ${ANSWER_MS / 1000} s` : `answers ${status}`;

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
    const headers = new Headers({ Origin: origin, ...init.headers });
    if (headers.get("Origin") === "") headers.delete("Origin");
    const request: RequestInit = { method, headers };
    if (method !== "GET") {
      headers.set("Content-Type", "application/json");
      request.body = JSON.stringify(init.body ?? {});
    }
    const asked = (async () => app.request(`${origin}${path}`, request))();
    const response = await within(
      ANSWER_MS,
      asked.catch(() => new Response(null, { status: 500 })),
    );
    return response ?? new Response(null, { status: SILENCE });
  };
  /** An answer of the limit says nothing about the statement that was asked: waits once for its end. */
  const beforeLimit = async (id: string, ask: () => Promise<Response>): Promise<Response> => {
    const first = await ask();
    if (first.status !== 429) return first;
    const wait = Number(first.headers.get("X-Retry-After") ?? first.headers.get("Retry-After"));
    if (wait > 0 && wait <= LONGEST_WAIT_S) {
      await Bun.sleep(wait * 1000);
      const second = await ask();
      if (second.status !== 429) return second;
    }
    throw new InputError(
      `${id}: the limit answered first (429); probe a fresh app, or raise the limit in the app of the probe`,
    );
  };
  const post = (path: string, body: unknown, headers: Readonly<Record<string, string>> = {}) =>
    send("POST", `${authPath}${path}`, { body, headers });
  /** Asks a route and never reads the body: an open stream would not end. */
  const statusOf = async (
    id: string,
    method: string,
    address: string,
    headers: Readonly<Record<string, string>> = {},
  ): Promise<Response> => {
    const response = await beforeLimit(id, () => send(method, address, { headers }));
    void response.body?.cancel().catch(() => {});
    return response;
  };

  const { checked, perhaps, named } = routesToCheck(app, options);
  const signIn = async (id: string) => beforeLimit(id, () => post("/sign-in/email", user));
  const signedIn = user === undefined ? undefined : await signIn("sign-in");
  const cookie = signedIn === undefined ? undefined : await sessionCookieOf(signedIn);
  if (signedIn !== undefined && signedIn.status !== 200)
    throw new InputError(`--user cannot sign in: ${signedIn.status} ${await signedIn.text()}`);
  if (signedIn !== undefined && cookie === undefined)
    throw new InputError(
      "--user cannot sign in: 200 without a session cookie, as for an account with a second factor",
    );

  // 1. Every route without a session, and with a cookie that is none.
  const routes: { readonly route: Route; readonly address: string }[] = [];
  for (const route of checked) {
    const address = addressOf(route.path);
    if (address !== undefined) routes.push({ route, address });
    else
      checks.push({
        id: `signed-out ${nameOf(route)}`,
        verdict: "UNCHECKED",
        detail: "no value is known that fits the pattern of its parameter",
      });
  }
  const guarded: typeof routes = [];
  const forgedCookie = { Cookie: `${cookie?.split("=", 1)[0]}=probe-made-up.value` };
  for (const { route, address } of routes) {
    const id = `signed-out ${nameOf(route)}`;
    const response = await statusOf(id, route.method, address);
    const { status } = response;
    let problem: string | undefined;
    if (status === 400 || status === 422)
      problem = `answers ${status}: it looks at the input before the session`;
    else if (status !== 401)
      problem = `${said(response)}, not 401: no session check, or a public route that is not named`;
    else if (cookie !== undefined) {
      const forged = await statusOf(id, route.method, address, forgedCookie);
      if (forged.status !== 401) problem = `${said(forged)}, not 401, to a made-up session cookie`;
    }
    if (problem === undefined) guarded.push({ route, address });
    add(id, problem, "401");
  }
  for (const route of perhaps) {
    const address = addressOf(route.path);
    const others = [...checked, ...named];
    for (const method of address === undefined ? [] : ["GET", "POST"]) {
      if (others.some((other) => isAnsweredBy(other, method, address ?? ""))) continue;
      const id = `signed-out ${nameOf(route)}`;
      const response = await statusOf(id, method, address ?? "");
      if (!response.ok) continue;
      add(
        id,
        `${said(response)} to ${method}: a middleware answers without a session; name it with --public when that is meant`,
        "",
      );
      break;
    }
  }

  if (user === undefined || signedIn === undefined || cookie === undefined) {
    checks.push({
      id: "sign-in",
      verdict: "SKIP",
      detail: "pass --user to check the cookie, foreign origins, equal answers and the limit",
    });
    return checks;
  }

  // 2. The cookie.
  const problems = cookieProblems(cookie, origin.startsWith("https:"));
  add(
    "cookie-flags",
    problems.length === 0 ? undefined : problems.join(", "),
    cookie.split(";").slice(1).join(";").trim(),
  );
  const mine = { Cookie: cookiesOf(signedIn) };
  const again = await signIn("sign-in-rotates");
  const second = await sessionCookieOf(again);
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
  const { protocol, host } = new URL(origin);
  const strangers = [
    { Origin: FOREIGN_ORIGIN },
    { Origin: `${protocol}//evil${host}` },
    { Origin: "" },
  ];
  const checkForeign = async (id: string, method: string, address: string, right: number[]) => {
    let problem: string | undefined;
    for (const { Origin } of strangers) {
      const response = await statusOf(id, method, address, { ...mine, Origin });
      if (right.includes(response.status)) continue;
      const from = Origin === "" ? "a request without Origin" : Origin;
      problem = `${said(response)}, not 403, to ${from}`;
      break;
    }
    add(id, problem, "refused");
  };
  // A route that answers 401 to the cookie of a signed-in user does not act for that user.
  for (const { route, address } of routes.filter((it) => it.route.method !== "GET"))
    await checkForeign(`foreign-origin ${nameOf(route)}`, route.method, address, [403, 401]);
  for (const route of named.filter(({ method }) => method !== "GET"))
    checks.push({
      id: `foreign-origin ${nameOf(route)}`,
      verdict: "SKIP",
      detail: "named with --public: check by hand that it does nothing for a signed-in user",
    });
  await checkForeign("foreign-origin sign-out", "POST", `${authPath}/sign-out`, [403]);

  // 4. Equal answers, and redirects.
  /** Two equal errors of the server are equal answers too, and prove nothing. */
  const compare = async (
    id: string,
    path: string,
    expected: number,
    known: unknown,
    unknown: unknown,
  ): Promise<boolean> => {
    const ofKnown = await beforeLimit(id, () => post(path, known));
    const ofUnknown = await beforeLimit(id, () => post(path, unknown));
    const right = ofKnown.status === expected && ofUnknown.status === expected;
    const [first, other] = [await answer(ofKnown), await answer(ofUnknown)];
    if (first === other && /^404 |^400 .*"RESET_PASSWORD_DISABLED"/s.test(first)) {
      checks.push({ id, verdict: "SKIP", detail: "the app does not offer it" });
      return false;
    }
    add(
      id,
      right && first === other
        ? undefined
        : `expected ${expected} twice with one body; known address: ${first}; unknown address: ${other}`,
      "the same answer for a known and an unknown address",
    );
    return true;
  };
  await compare(
    "sign-in-reveals",
    "/sign-in/email",
    401,
    { ...user, password: WRONG_PASSWORD },
    { email: UNKNOWN_ADDRESS, password: WRONG_PASSWORD },
  );
  const hasReset = await compare(
    "reset-reveals",
    "/request-password-reset",
    200,
    { email: user.email },
    { email: UNKNOWN_ADDRESS },
  );
  if (hasReset) {
    const redirect = await beforeLimit("foreign-redirect", () =>
      post("/request-password-reset", {
        email: UNKNOWN_ADDRESS,
        redirectTo: `${FOREIGN_ORIGIN}/reset`,
      }),
    );
    add(
      "foreign-redirect",
      redirect.status === 403 ? undefined : `redirectTo another site ${said(redirect)}`,
      "403",
    );
  }

  // 5. The old cookie after sign-out. Better Auth answers "nobody" with 200 and null.
  const NOBODY = "200 null";
  const ask = async () => answer(await send("GET", `${authPath}/get-session`, { headers: mine }));
  const before = await ask();
  const out = await post("/sign-out", {}, mine);
  const after = await ask();
  const open: string[] = [];
  for (const { route, address } of guarded) {
    const response = await statusOf("sign-out-revokes", route.method, address, mine);
    if (response.status !== 401) open.push(`${nameOf(route)} ${said(response)}`);
  }
  add(
    "sign-out-revokes",
    !before.startsWith("200 ") || before === NOBODY
      ? "the cookie found no session before the sign-out, so its end was not seen"
      : out.status !== 200
        ? `sign-out ${said(out)}`
        : after === NOBODY
          ? open.length === 0
            ? undefined
            : `after the sign-out the old cookie still counts: ${open.join(", ")}`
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
    loaded = await within(IMPORT_MS, import(file));
    if (loaded === undefined) throw new Error("it does not finish loading");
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

  const count = (verdict: Verdict) => checks.filter((check) => check.verdict === verdict).length;
  const failed = count("FAIL");
  const unchecked = count("UNCHECKED");
  if (options.json)
    console.log(JSON.stringify({ origin: options.origin, failed, unchecked, checks }, null, 2));
  else {
    for (const check of checks) console.log(`${check.verdict}  ${check.id}  ${check.detail}`);
    const open = unchecked > 0 ? `, ${unchecked} unchecked` : "";
    console.log(`${checks.length} checks, ${failed} failed${open}`);
  }
  return failed > 0 ? 1 : unchecked > 0 ? 2 : 0;
}

process.exit(await main());
