#!/usr/bin/env bun
/**
 * Imports a Hono app and sends it the requests every API must answer
 * well: an unknown path, a wrong method, malformed JSON, a body over the
 * limit, a CORS preflight from an allowed and from a foreign origin. It
 * checks the status, the one error shape `{ error: { code, message } }`
 * and the security headers. No server is started: requests go through
 * `app.request()`, so every middleware runs as in production.
 *
 *   bun app-probe.ts <module> [--export <name>] [--path <path>] [--origin <url>]
 *                    [--max-body <bytes>] [--json]
 *
 * The module must export the app instance (the default export, or the
 * export named with --export). An app built by a factory gets a small
 * file next to the tests: `export default createApp(testDeps)`.
 *
 * The probe sends no GET to a route of the app, so streams and WebSocket
 * routes are never opened. It does send malformed JSON and a large body to
 * one route: the one named with --path, else the first POST route with a
 * function before its handler (a validator). It cannot see what that function
 * does, and a route that ignores its body runs: build the app with test
 * dependencies, or name a route that validates its body.
 *
 * A check counts as passed only by the answer it asks about. A 401 to
 * malformed JSON is a skipped check: the body was not read.
 *
 * Exit codes:
 *   0  every check passed or was skipped
 *   1  at least one check failed
 *   2  input error (bad argument, module not found or ended the process, no
 *      app exported, no route for --path)
 *
 * Needs: Bun, and the dependencies of the app installed in its project.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

interface ProbeApp {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
  readonly routes: readonly Route[];
}

interface Route {
  readonly method: string;
  readonly path: string;
  /** Hono lists each function of a route, its middleware too, as an entry of its own. */
  readonly handler?: unknown;
}

type Verdict = "PASS" | "FAIL" | "SKIP";

interface Check {
  readonly id: string;
  readonly verdict: Verdict;
  readonly detail: string;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun app-probe.ts <module> [options]

Imports a Hono app and checks, without a server: the error shape on 404,
405 with Allow, malformed JSON, the body limit, security headers and CORS.

  <module>            a file that exports the app instance
  --export <name>     the export that holds the app (default: default)
  --path <path>       a route path to probe that takes JSON
                      (default: the first POST route with a validator and no parameters)
  --origin <url>      an origin the API allows; enables the CORS checks
  --max-body <bytes>  the largest body the path must refuse with 413 (default: 10485760, 10 MiB)
  --json              print the checks as JSON
  --help              print this text

Exit codes: 0 every check passed or was skipped, 1 a check failed,
2 input error.`;

const FOREIGN_ORIGIN = "https://probe-foreign-origin.invalid";
const SECURE_HEADERS = ["x-content-type-options", "x-frame-options", "referrer-policy"];
/** Refusals that come before the body is parsed. They say nothing about malformed JSON. */
const NOT_REACHED: ReadonlySet<number> = new Set([401, 403, 404, 405, 415, 429]);
const LOAD_LIMIT_MS = 30_000;
const ANSWER_LIMIT_MS = 10_000;
const PROBE_METHODS = ["PUT", "PATCH", "DELETE", "POST"];
const BODY_METHODS = ["POST", "PUT", "PATCH"];

function parseArgs(argv: readonly string[]) {
  const options = {
    module: "",
    exportName: "default",
    path: "",
    origin: "",
    maxBody: 10 * 1024 * 1024,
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
    if (arg === "--export") options.exportName = value();
    else if (arg === "--path") options.path = value();
    else if (arg === "--origin") options.origin = value();
    else if (arg === "--max-body") {
      const bytes = Number(value());
      if (!Number.isInteger(bytes) || bytes < 1)
        throw new InputError("--max-body needs a positive whole number of bytes");
      options.maxBody = bytes;
    } else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("--")) throw new InputError(`unknown argument: ${arg}`);
    else if (options.module === "") options.module = arg;
    else throw new InputError(`unexpected argument: ${arg}`);
  }
  if (!options.help && options.module === "") throw new InputError("the module is missing");
  if (options.path !== "" && !options.path.startsWith("/"))
    throw new InputError("--path must start with /");
  if (options.origin !== "" && !URL.canParse(options.origin))
    throw new InputError("--origin must be a URL");
  return options;
}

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

/** Reads `{ error: { code, message } }`; returns a reason when the body has another shape. */
async function errorShapeProblem(res: Response): Promise<string | undefined> {
  const type = res.headers.get("content-type") ?? "";
  if (!type.startsWith("application/json")) return `content-type is "${type}", not JSON`;
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    return "the body is not valid JSON";
  }
  const error = isRecord(body) ? body["error"] : undefined;
  if (!isRecord(error) || typeof error["code"] !== "string" || typeof error["message"] !== "string")
    return `the body is ${JSON.stringify(body).slice(0, 120)}`;
  return undefined;
}

const isStatic = (path: string) => !/[:*{]/.test(path);

/** Whether a route path of Hono matches a request path. */
function matches(route: string, path: string): boolean {
  if (route === path) return true;
  const source = route
    .replace(/^\//, "")
    .split("/")
    .map((segment, index, all) => {
      if (segment === "*") return index === all.length - 1 ? "(?:/.*)?" : "/[^/]+";
      const [, pattern, optional] = /^:\w+(?:\{(.+)\})?(\?)?$/.exec(segment) ?? [];
      if (!segment.startsWith(":")) return `/${segment.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
      return `(?:/(?:${pattern ?? "[^/]+"}))${optional ?? ""}`;
    });
  return new RegExp(`^${source.join("")}$`).test(path);
}

async function within<T>(limitMs: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${limitMs / 1000} s`)), limitMs);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

interface Target {
  readonly path: string;
  readonly method: string;
  /** Named with --path, so its answer to a body is a statement about the app. */
  readonly isNamed: boolean;
}

/** The route for the checks with a body, and for the preflight. */
function targetOf(app: ProbeApp, path: string): Target | undefined {
  if (path !== "") {
    const [bare = path] = path.split("?");
    const own = app.routes.filter((route) =>
      route.method === "ALL" ? route.path === bare : matches(route.path, bare),
    );
    if (own.length === 0) throw new InputError(`no route matches --path ${path}`);
    const methods = own.map((route) => (route.method === "ALL" ? "POST" : route.method));
    const method = BODY_METHODS.find((name) => methods.includes(name)) ?? methods[0] ?? "POST";
    return { path, method, isNamed: true };
  }
  const posts = app.routes.filter((route) => route.method === "POST" && isStatic(route.path));
  // A route of one function has no validator: the probe would run its handler.
  const found = posts.find(
    (route) =>
      route.handler === undefined || posts.filter(({ path: at }) => at === route.path).length > 1,
  );
  return found === undefined ? undefined : { path: found.path, method: "POST", isNamed: false };
}

type Result = readonly [verdict: Verdict, detail: string];

async function probe(app: ProbeApp, options: ReturnType<typeof parseArgs>): Promise<Check[]> {
  const checks: Check[] = [];
  const check = async (id: string, work: () => Promise<Result>): Promise<void> => {
    let result: Result;
    try {
      result = await work();
    } catch (error) {
      result = ["FAIL", messageOf(error)];
    }
    checks.push({ id, verdict: result[0], detail: result[1] });
  };
  const send = (path: string, init: RequestInit = {}): Promise<Response> =>
    within(ANSWER_LIMIT_MS, Promise.resolve(app.request(path, init)));
  // The origin of the request itself, so that a CSRF check lets the probe through.
  const own = { Origin: "http://localhost" };
  const routes = app.routes.filter((route) => route.method !== "ALL");
  const target = targetOf(app, options.path);

  // 1. Unknown path. A catch-all GET is a route: then another method asks for the headers only.
  const nowhere = `/__probe-${crypto.randomUUID()}`;
  const method = ["GET", ...PROBE_METHODS].find(
    (name) => !routes.some((route) => route.method === name && matches(route.path, nowhere)),
  );
  let unknown: Response | undefined;
  await check("not-found", async () => {
    if (method === undefined) return ["SKIP", "a catch-all route answers every path"];
    unknown = await send(nowhere, method === "GET" ? {} : { method, headers: own });
    if (method !== "GET") return ["SKIP", "a catch-all GET route answers every path"];
    const { status } = unknown;
    if (status === 401 || status === 403)
      return ["SKIP", `an unknown path answered ${status}: auth covers every path`];
    if (status !== 404) return ["FAIL", `an unknown path answered ${status}, not 404`];
    const problem = await errorShapeProblem(unknown.clone());
    if (problem !== undefined) return ["FAIL", `404 is not in the error shape: ${problem}`];
    return ["PASS", "404 in the error shape"];
  });

  // 2. Security headers, on the error response.
  await check("secure-headers", async () => {
    const seen = unknown;
    if (seen === undefined) return ["SKIP", "no answer to an unknown path to read"];
    const missing = SECURE_HEADERS.filter((name) => !seen.headers.has(name));
    if (missing.length > 0) return ["FAIL", `missing on a ${seen.status}: ${missing.join(", ")}`];
    return ["PASS", `present on a ${seen.status}`];
  });
  if (unknown !== undefined && !unknown.headers.has("strict-transport-security"))
    await check("hsts", async () => [
      "SKIP",
      "no Strict-Transport-Security: set it here or at the proxy that ends TLS",
    ]);
  if (unknown?.headers.has("x-powered-by") === true)
    await check("powered-by", async () => ["FAIL", "X-Powered-By names the server"]);

  // 3. Wrong method on a known path.
  await check("method-not-allowed", async () => {
    const wrongFor = (path: string) =>
      PROBE_METHODS.find(
        (name) => !routes.some((route) => route.method === name && matches(route.path, path)),
      );
    const path = routes.map((route) => route.path).find((at) => isStatic(at) && wrongFor(at));
    const wrong = path === undefined ? undefined : wrongFor(path);
    if (path === undefined || wrong === undefined)
      return ["SKIP", "no route path without parameters"];
    const res = await send(path, { method: wrong, headers: own });
    if (res.status === 401 || res.status === 403)
      return ["SKIP", `${wrong} ${path} answered ${res.status} before the method was looked at`];
    if (res.status !== 405) return ["FAIL", `${wrong} ${path} answered ${res.status}, not 405`];
    if (!res.headers.has("allow")) return ["FAIL", `${wrong} ${path}: 405 without an Allow header`];
    const problem = await errorShapeProblem(res.clone());
    if (problem !== undefined)
      return ["FAIL", `${wrong} ${path}: 405 not in the error shape: ${problem}`];
    return ["PASS", `${wrong} ${path}: 405, Allow: ${res.headers.get("allow")}`];
  });

  // 4. Malformed JSON: a 4xx in the error shape, never a 500.
  const name = `${target?.method} ${target?.path}`;
  const sendBody = (to: Target, body: string) =>
    send(to.path, {
      method: to.method,
      headers: { ...own, "Content-Type": "application/json" },
      body,
    });
  const noBody =
    target === undefined
      ? "no POST route with a validator and without parameters; pass --path"
      : BODY_METHODS.includes(target.method)
        ? undefined
        : `${name} takes no body; pass --path with a route that does`;
  let takesJson = true;
  await check("malformed-json", async () => {
    if (target === undefined || noBody !== undefined) return ["SKIP", noBody ?? ""];
    const res = await sendBody(target, "{not json");
    if (res.ok && !target.isNamed) {
      takesJson = false;
      return ["SKIP", `${name} answered ${res.status} and reads no JSON; pass --path`];
    }
    if (res.status >= 500 || res.status < 400)
      return ["FAIL", `${name} with malformed JSON answered ${res.status}`];
    if (NOT_REACHED.has(res.status))
      return [
        "SKIP",
        `${name} answered ${res.status} before it read the body; pass --path with a route that takes JSON and needs no sign-in`,
      ];
    const problem = await errorShapeProblem(res.clone());
    if (problem !== undefined)
      return ["FAIL", `${name}: ${res.status} not in the error shape: ${problem}`];
    return ["PASS", `${name}: ${res.status} in the error shape`];
  });

  // 5. A body over the limit.
  await check("body-limit", async () => {
    if (target === undefined || noBody !== undefined) return ["SKIP", noBody ?? ""];
    if (!takesJson) return ["SKIP", `${name} reads no JSON; pass --path`];
    const res = await sendBody(target, `{"data":"${"x".repeat(options.maxBody)}"}`);
    if (res.status === 401 || res.status === 403)
      return ["SKIP", `${name} answered ${res.status} before it read the body`];
    if (res.status !== 413)
      return [
        "FAIL",
        `${name} with more than ${options.maxBody} bytes answered ${res.status}, not 413`,
      ];
    const problem = await errorShapeProblem(res.clone());
    if (problem !== undefined) return ["FAIL", `413 not in the error shape: ${problem}`];
    return ["PASS", `more than ${options.maxBody} bytes refused with 413`];
  });

  // 6. CORS, through preflights only, so no handler runs.
  const asked = target ?? routes.find((route) => isStatic(route.path));
  if (asked === undefined) {
    await check("cors", async () => ["SKIP", "no route path without parameters"]);
    return checks;
  }
  const preflight = (origin: string) =>
    send(asked.path, {
      method: "OPTIONS",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": asked.method,
        "Access-Control-Request-Headers": "content-type,authorization",
      },
    });
  await check("cors-foreign", async () => {
    // Origins that a prefix, a suffix or a careless "null" test takes for the allowed one.
    const { protocol, hostname } = new URL(options.origin === "" ? FOREIGN_ORIGIN : options.origin);
    const lookalikes = [
      `${protocol}//evil-${hostname}`,
      `${protocol}//${hostname}.probe-foreign-origin.invalid`,
      "null",
    ];
    for (const origin of [FOREIGN_ORIGIN, ...lookalikes]) {
      const res = await preflight(origin);
      const allowed = res.headers.get("access-control-allow-origin");
      if (res.status >= 500) return ["FAIL", `the preflight answered ${res.status}`];
      if (allowed === "*" && res.headers.get("access-control-allow-credentials") === "true")
        return ["FAIL", "Allow-Origin * together with Allow-Credentials true"];
      if (allowed === "*")
        return ["FAIL", `every origin is allowed on ${asked.path}; pass the origin list`];
      if (allowed === origin)
        return ["FAIL", `the foreign origin ${origin} is allowed on ${asked.path}`];
    }
    return ["PASS", "a foreign origin gets no Access-Control-Allow-Origin"];
  });
  await check("cors-allowed", async () => {
    if (options.origin === "") return ["SKIP", "pass --origin to check an allowed origin"];
    const res = await preflight(options.origin);
    const list = (header: string) => (res.headers.get(header) ?? "").toLowerCase();
    const echoed = res.headers.get("access-control-allow-origin");
    const headers = list("access-control-allow-headers");
    const methods = list("access-control-allow-methods");
    if (res.status !== 204 && res.status !== 200)
      return ["FAIL", `the preflight answered ${res.status}; is auth registered before cors()?`];
    if (echoed !== options.origin)
      return ["FAIL", `the allowed origin got Allow-Origin ${JSON.stringify(echoed)}`];
    if (!headers.includes("content-type"))
      return ["FAIL", "Content-Type is not in Access-Control-Allow-Headers"];
    // A browser sends these three without asking for the method.
    if (
      !["GET", "HEAD", "POST"].includes(asked.method) &&
      !methods.split(/\s*,\s*/).includes(asked.method.toLowerCase())
    )
      return ["FAIL", `${asked.method} is not in Access-Control-Allow-Methods`];
    return ["PASS", `preflight ${res.status}, Allow-Headers: ${headers}`];
  });
  return checks;
}

async function main(): Promise<number> {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`app-probe: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const file = resolve(options.module);
  if (!existsSync(file)) {
    console.error(`app-probe: no such file: ${file}`);
    return 2;
  }
  // What the app prints goes to stderr: stdout holds the report only.
  const { log, error: printError } = console;
  const toStderr = (...args: unknown[]) => printError(...args);
  Object.assign(console, { log: toStderr, info: toStderr, debug: toStderr });
  // A module can end the process while it loads, and an endless await ends it too.
  let isLoaded = false;
  process.on("exit", () => {
    if (isLoaded) return;
    printError(`app-probe: ${file} ended the process while it was loading`);
    process.exitCode = 2;
  });

  let checks: Check[];
  try {
    const loaded: unknown = await within(LOAD_LIMIT_MS, import(file)).catch((error: unknown) => {
      throw new InputError(`cannot import ${file}: ${messageOf(error)}`);
    });
    isLoaded = true;
    if (!isRecord(loaded)) throw new InputError(`${file} did not load as a module`);
    const app = loaded[options.exportName];
    if (!isApp(app))
      throw new InputError(
        `the export "${options.exportName}" of ${file} is not a Hono app (exports: ${Object.keys(loaded).join(", ") || "none"})`,
      );
    // The app may log expected errors; keep them out of the report.
    console.error = () => {};
    checks = await probe(app, options);
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    isLoaded = true;
    printError(`app-probe: ${error.message}`);
    return 2;
  } finally {
    Object.assign(console, { log, error: printError });
  }

  const failed = checks.filter((check) => check.verdict === "FAIL").length;
  if (options.json) console.log(JSON.stringify({ module: file, failed, checks }, null, 2));
  else {
    for (const check of checks)
      console.log(`${check.verdict.padEnd(4)}  ${check.id.padEnd(18)}  ${check.detail}`);
    console.log(`${checks.length} checks, ${failed} failed`);
  }
  return failed > 0 ? 1 : 0;
}

process.exit(await main());
