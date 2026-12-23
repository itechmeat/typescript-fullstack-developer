#!/usr/bin/env bun
/**
 * Asks a running server the questions a single-page application depends on.
 *
 * A static server without a fallback answers a reload of /subjects/1 with
 * 404. A fallback that is too wide answers a missing script or an unknown
 * API path with the HTML page and status 200: after a deploy the browser
 * reports a script with the wrong MIME type, and `fetch` a JSON error at
 * the first "<". Neither shows up in development, where Vite answers.
 *
 *   bun fallback-check.ts <origin> [--base <path>] [--api <path> | --no-api]
 *                         [--route <path>] [--json]
 *
 * What it asks, and what it accepts:
 *   index     GET <base>                  200, content type HTML
 *   deep      GET <base><route>           200, the same HTML as the index
 *   asset     GET <base>assets/<random>   404 or 410
 *   api       GET <api>/<random>          401, 403, 404 or 410, not HTML. A
 *                                         5xx is an API that is down: it says
 *                                         nothing about the fallback. Not
 *                                         asked with --no-api: the API has
 *                                         another origin
 *   cache     the index                   no max-age above 0: an old page asks
 *                                         for scripts the last deploy removed
 *
 * The first two are asked as a page load (Accept: text/html), the others as
 * a script and `fetch` ask (Accept: any). It sends at most four GET requests
 * to the origin given and to no other host, and changes nothing.
 *
 * Exit codes:
 *   0  every answer is right
 *   1  at least one is wrong
 *   2  input error (no origin, a path in the origin, bad argument, the server
 *      cannot be reached)
 *
 * Needs: Bun. No other dependency.
 */

interface Answer {
  readonly status: number;
  /** Sent as HTML. */
  readonly page: boolean;
  /** HTML by its type or by its text. */
  readonly html: boolean;
  readonly cache: string;
  readonly body: string;
}

interface Check {
  readonly name: string;
  readonly url: string;
  readonly ok: boolean;
  readonly detail: string;
}

class InputError extends Error {}

const USAGE = `Usage: bun fallback-check.ts <origin> [options]

Checks how a running server answers for a single-page application. Changes nothing.

  <origin>        for example http://127.0.0.1:3000
  --base <path>   where the app is served (default: /)
  --api <path>    the prefix of the API (default: /api)
  --no-api        the API is on another origin: do not ask for it
  --route <path>  an address inside the app (default: a random one)
  --json          print the checks as JSON
  --help          print this text

Exit codes: 0 every answer is right, 1 at least one is wrong, 2 input error.`;

const TIMEOUT_MS = 10_000;

function parseArgs(argv: readonly string[]) {
  const options = {
    origin: "",
    base: "/",
    api: "/api",
    noApi: false,
    route: "",
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      if (/^\w+:|^\/\//.test(next))
        throw new InputError(`${arg} takes a path on the server, not ${next}`);
      return next;
    };
    if (arg === "--base") options.base = value();
    else if (arg === "--api") options.api = value();
    else if (arg === "--no-api") options.noApi = true;
    else if (arg === "--route") options.route = value();
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-") || options.origin !== "")
      throw new InputError(`unknown argument: ${arg}`);
    else options.origin = arg;
  }
  if (options.help) return options;
  if (!URL.canParse(options.origin) || !/^https?:$/.test(new URL(options.origin).protocol))
    throw new InputError("give the origin of the server, for example http://127.0.0.1:3000");
  const { pathname, search, hash } = new URL(options.origin);
  if (pathname !== "/" || search !== "" || hash !== "")
    throw new InputError(
      `give the path of the app with --base, not in the origin: ${options.origin}`,
    );
  return options;
}

async function ask(url: string, accept: string): Promise<Answer> {
  let response: Response;
  let body: string;
  try {
    // A redirect is an answer too, and following it could leave the origin.
    response = await fetch(url, {
      redirect: "manual",
      headers: { accept },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.text();
  } catch (error) {
    throw new InputError(`cannot reach ${url}: ${String(error)}`);
  }
  const page = /^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(
    response.headers.get("content-type") ?? "",
  );
  return {
    status: response.status,
    page,
    html: page || /^\s*<!doctype html/i.test(body),
    cache: response.headers.get("cache-control") ?? "",
    body,
  };
}

/** The answers that a check accepts. An error of the server is none of them. */
const MISSING: ReadonlySet<number> = new Set([404, 410]);
const REFUSED: ReadonlySet<number> = new Set([401, 403]);

const said = ({ status, page, html }: Answer) =>
  `${status}, ${page ? "HTML" : html ? "HTML sent as another content type" : "not HTML"}`;

async function runChecks(options: ReturnType<typeof parseArgs>): Promise<Check[]> {
  const random = crypto.randomUUID();
  const base = `/${options.base}/`.replaceAll(/\/+/g, "/");
  const at = (path: string) =>
    new URL(`/${path}`.replaceAll(/\/+/g, "/"), new URL(options.origin).origin).href;
  const urls = {
    index: at(base),
    deep: at(`${base}${options.route === "" ? `page-${random}/deep` : options.route}`),
    asset: at(`${base}assets/${random}.js`),
    api: at(`${options.api}/${random}`),
  };
  const [index, deep, asset, api] = await Promise.all([
    ask(urls.index, "text/html"),
    ask(urls.deep, "text/html"),
    ask(urls.asset, "*/*"),
    options.noApi ? undefined : ask(urls.api, "*/*"),
  ]);
  // Directives ignore case, and a value may stand in quotes. `s-maxage` is not for browsers.
  const maxAge = Number(/(?<![\w-])max-age\s*=\s*"?(\d+)/i.exec(index.cache)?.[1] ?? "0");
  return [
    { name: "index", url: urls.index, ok: index.status === 200 && index.page, detail: said(index) },
    {
      name: "deep",
      url: urls.deep,
      ok: deep.status === 200 && deep.page && deep.body === index.body,
      detail: `${said(deep)}${deep.body === index.body ? "" : ", another body than the index"}`,
    },
    {
      name: "asset",
      url: urls.asset,
      ok: MISSING.has(asset.status),
      detail: `${said(asset)}${MISSING.has(asset.status) ? "" : ": a missing file must be a 404"}`,
    },
    ...(api === undefined
      ? []
      : [
          {
            name: "api",
            url: urls.api,
            ok: !api.html && (MISSING.has(api.status) || REFUSED.has(api.status)),
            detail: `${said(api)}${api.html ? ": the fallback swallows the API" : ""}`,
          },
        ]),
    {
      name: "cache",
      url: urls.index,
      ok: maxAge === 0 || /\bno-(?:cache|store)\b/i.test(index.cache),
      detail: index.cache === "" ? "no cache-control" : index.cache,
    },
  ];
}

async function main(): Promise<number> {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`fallback-check: ${error instanceof Error ? error.message : String(error)}`);
    console.error(`\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const checks = await runChecks(options);
    if (options.json) console.log(JSON.stringify({ checks }, null, 2));
    else
      for (const { name, url, ok, detail } of checks)
        console.log(`${ok ? "ok   " : "wrong"}  ${name}  ${url}  ${detail}`);
    return checks.every(({ ok }) => ok) ? 0 : 1;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`fallback-check: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(await main());
