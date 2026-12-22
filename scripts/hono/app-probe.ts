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
 * The probe never sends GET to a route of the app, so streams and
 * WebSocket routes are never opened. It only reads `app.routes`.
 * It changes nothing.
 *
 * A check counts as passed only by the answer it asks about. A 401 to
 * malformed JSON is a skipped check: the body was not read.
 *
 * Exit codes:
 *   0  every check passed or was skipped
 *   1  at least one check failed
 *   2  input error (bad argument, module not found, no app exported)
 *
 * Needs: Bun, and the dependencies of the app installed in its project.
 */

import { existsSync } from "node:fs";
import { resolve } from "node:path";

interface ProbeApp {
  request(input: string, init?: RequestInit): Response | Promise<Response>;
  readonly routes: ReadonlyArray<{ readonly method: string; readonly path: string }>;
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
  --path <path>       a route path to probe (default: the first POST route without parameters)
  --origin <url>      an origin the API allows; enables the CORS checks
  --max-body <bytes>  the largest body the path must refuse with 413 (default: 10485760, 10 MiB)
  --json              print the checks as JSON
  --help              print this text

Exit codes: 0 every check passed or was skipped, 1 a check failed,
2 input error.`;

const FOREIGN_ORIGIN = "https://probe-foreign-origin.invalid";
const SECURE_HEADERS = [
  "x-content-type-options",
  "strict-transport-security",
  "x-frame-options",
  "referrer-policy",
];
/** Refusals that come before the body is parsed. They say nothing about malformed JSON. */
const NOT_REACHED: ReadonlySet<number> = new Set([401, 403, 404, 429]);
const PROBE_METHODS = ["PUT", "PATCH", "DELETE", "POST"];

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

function isRoute(value: unknown): value is ProbeApp["routes"][number] {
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

async function probe(app: ProbeApp, options: ReturnType<typeof parseArgs>): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (id: string, verdict: Verdict, detail: string) =>
    checks.push({ id, verdict, detail });
  const routes = app.routes.filter((route) => route.method !== "ALL");
  const send = async (path: string, init?: RequestInit): Promise<Response> =>
    app.request(path, init);

  // 1. Unknown path.
  const unknown = await send(`/__probe-${crypto.randomUUID()}`);
  const unknownShape = await errorShapeProblem(unknown.clone());
  if (unknown.status !== 404)
    add("not-found", "FAIL", `an unknown path answered ${unknown.status}, not 404`);
  else if (unknownShape !== undefined)
    add("not-found", "FAIL", `404 is not in the error shape: ${unknownShape}`);
  else add("not-found", "PASS", "404 in the error shape");

  // 2. Security headers, on the error response.
  const missing = SECURE_HEADERS.filter((name) => !unknown.headers.has(name));
  add(
    "secure-headers",
    missing.length === 0 ? "PASS" : "FAIL",
    missing.length === 0 ? "present on a 404" : `missing on a 404: ${missing.join(", ")}`,
  );
  if (unknown.headers.has("x-powered-by"))
    add("powered-by", "FAIL", "X-Powered-By names the server");

  // 3. Wrong method on a known path.
  const methodsByPath = new Map<string, Set<string>>();
  for (const route of routes.filter((candidate) => isStatic(candidate.path))) {
    const methods = methodsByPath.get(route.path) ?? new Set<string>();
    methods.add(route.method.toUpperCase());
    methodsByPath.set(route.path, methods);
  }
  const target = [...methodsByPath].find(([, methods]) =>
    PROBE_METHODS.some((method) => !methods.has(method)),
  );
  if (target === undefined) add("method-not-allowed", "SKIP", "no route path without parameters");
  else {
    const [path, methods] = target;
    const wrong = PROBE_METHODS.find((method) => !methods.has(method)) ?? "PUT";
    const res = await send(path, { method: wrong });
    const shape = await errorShapeProblem(res.clone());
    if (res.status !== 405)
      add("method-not-allowed", "FAIL", `${wrong} ${path} answered ${res.status}, not 405`);
    else if (!res.headers.has("allow"))
      add("method-not-allowed", "FAIL", `${wrong} ${path}: 405 without an Allow header`);
    else if (shape !== undefined)
      add("method-not-allowed", "FAIL", `${wrong} ${path}: 405 not in the error shape: ${shape}`);
    else
      add(
        "method-not-allowed",
        "PASS",
        `${wrong} ${path}: 405, Allow: ${res.headers.get("allow")}`,
      );
  }

  // The path for body and CORS checks.
  const bodyPath =
    options.path !== ""
      ? options.path
      : routes.find((route) => route.method.toUpperCase() === "POST" && isStatic(route.path))?.path;
  if (bodyPath === undefined) {
    for (const id of ["malformed-json", "body-limit"])
      add(id, "SKIP", "no POST route without parameters; pass --path");
  } else {
    // 4. Malformed JSON: a 4xx in the error shape, never a 500.
    const malformed = await send(bodyPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not json",
    });
    const shape = await errorShapeProblem(malformed.clone());
    if (malformed.status >= 500 || malformed.status < 400)
      add(
        "malformed-json",
        "FAIL",
        `POST ${bodyPath} with malformed JSON answered ${malformed.status}`,
      );
    else if (NOT_REACHED.has(malformed.status))
      add(
        "malformed-json",
        "SKIP",
        `POST ${bodyPath} answered ${malformed.status} before it read the body; pass --path with a route that needs no sign-in`,
      );
    else if (shape !== undefined)
      add(
        "malformed-json",
        "FAIL",
        `POST ${bodyPath}: ${malformed.status} not in the error shape: ${shape}`,
      );
    else add("malformed-json", "PASS", `POST ${bodyPath}: ${malformed.status} in the error shape`);

    // 5. A body over the limit.
    const big = await send(bodyPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: `{"data":"${"x".repeat(options.maxBody)}"}`,
    });
    const bigShape = await errorShapeProblem(big.clone());
    if (big.status !== 413)
      add(
        "body-limit",
        "FAIL",
        `POST ${bodyPath} with more than ${options.maxBody} bytes answered ${big.status}, not 413`,
      );
    else if (bigShape !== undefined)
      add("body-limit", "FAIL", `413 not in the error shape: ${bigShape}`);
    else add("body-limit", "PASS", `more than ${options.maxBody} bytes refused with 413`);
  }

  // 6. CORS, through preflights only, so no handler runs.
  const corsPath = bodyPath ?? [...methodsByPath.keys()][0];
  if (corsPath === undefined) add("cors", "SKIP", "no route path without parameters");
  else {
    const preflight = (origin: string) =>
      send(corsPath, {
        method: "OPTIONS",
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "content-type,authorization",
        },
      });
    const foreign = await preflight(FOREIGN_ORIGIN);
    const foreignAllowed = foreign.headers.get("access-control-allow-origin");
    const credentials = foreign.headers.get("access-control-allow-credentials") === "true";
    if (foreign.status >= 500)
      add("cors-foreign", "FAIL", `the preflight answered ${foreign.status}`);
    else if (foreignAllowed === "*" && credentials)
      add("cors-foreign", "FAIL", "Allow-Origin * together with Allow-Credentials true");
    else if (foreignAllowed === FOREIGN_ORIGIN)
      add("cors-foreign", "FAIL", `a foreign origin is allowed on ${corsPath}`);
    else if (foreignAllowed === "*")
      add("cors-foreign", "FAIL", `every origin is allowed on ${corsPath}; pass the origin list`);
    else add("cors-foreign", "PASS", "a foreign origin gets no Access-Control-Allow-Origin");

    if (options.origin === "")
      add("cors-allowed", "SKIP", "pass --origin to check an allowed origin");
    else {
      const allowed = await preflight(options.origin);
      const echoed = allowed.headers.get("access-control-allow-origin");
      const headers = (allowed.headers.get("access-control-allow-headers") ?? "").toLowerCase();
      if (allowed.status !== 204 && allowed.status !== 200)
        add(
          "cors-allowed",
          "FAIL",
          `the preflight answered ${allowed.status}; is auth registered before cors()?`,
        );
      else if (echoed !== options.origin)
        add(
          "cors-allowed",
          "FAIL",
          `the allowed origin got Allow-Origin ${JSON.stringify(echoed)}`,
        );
      else if (!headers.includes("content-type"))
        add("cors-allowed", "FAIL", "Content-Type is not in Access-Control-Allow-Headers");
      else add("cors-allowed", "PASS", `preflight ${allowed.status}, Allow-Headers: ${headers}`);
    }
  }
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
  let loaded: unknown;
  try {
    loaded = await import(file);
  } catch (error) {
    console.error(`app-probe: cannot import ${file}: ${String(error)}`);
    return 2;
  }
  if (!isRecord(loaded)) {
    console.error(`app-probe: ${file} did not load as a module`);
    return 2;
  }
  const app = loaded[options.exportName];
  if (!isApp(app)) {
    console.error(
      `app-probe: the export "${options.exportName}" of ${file} is not a Hono app (exports: ${Object.keys(loaded).join(", ") || "none"})`,
    );
    return 2;
  }

  // The app may log expected errors; keep them out of the report.
  const original = console.error;
  console.error = () => {};
  let checks: Check[];
  try {
    checks = await probe(app, options);
  } finally {
    console.error = original;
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
