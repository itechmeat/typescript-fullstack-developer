/**
 * Template: one event per request, written when the response is ready.
 *
 * The event answers "what happened to this request" without a second line:
 * the route, the outcome, the duration, the ids, the time spent in the
 * database, and for a failure the error with its causes. Handlers do not
 * print steps. They add facts: `c.var.facts.add({ noteId })`.
 *
 * Order in the app: `requestId()`, then `requestEvent()`, then everything
 * else, `methodNotAllowed()` included. A middleware registered before it can
 * answer without an event.
 *
 * - `onError` must not log. Hono keeps the thrown error in `c.error`, and this
 *   middleware writes it, once.
 * - The path is written only for a 404. The path of a known route can hold a
 *   token (`/reset/<token>`); its pattern cannot. A 404 can be a known address
 *   with a slash too many, so long parts with a digit are written as `*`.
 * - The duration ends when the handler returns. A stream runs on after that:
 *   log its end inside the stream callback.
 *
 * Needs Hono 5. On Hono 4 `createMiddleware` of `hono/factory` stands in for `defineMiddleware`.
 * SUBJECT: `RequestFacts`, the fields that this system wants to search by.
 * Reading: references/observability/request-event.md
 */
import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";
import type { RequestIdVariables } from "hono/request-id";
import { matchedRoutes } from "hono/route";

import { errorCodeOf, type ErrorReporter } from "./error-reporter.ts";
import type { Log } from "./logger.ts";

// SUBJECT: what a handler may add. Ids and counts, never names or content ------

export interface RequestFacts {
  readonly userId?: string;
  readonly noteId?: string;
  readonly itemCount?: number;
}

// ------------------------------------------------------------------------------

export type Outcome = "ok" | "refused" | "failed" | "aborted";

export class RequestFactsCollector {
  #facts: RequestFacts = {};
  readonly #timings = new Map<string, { ms: number; count: number }>();

  add(facts: RequestFacts): void {
    this.#facts = { ...this.#facts, ...facts };
  }

  /** Adds up the time and the number of calls of one kind of work: `dbMs`, `dbCount`. */
  async measure<T>(kind: "db" | "http", work: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await work();
    } finally {
      const { ms, count } = this.#timings.get(kind) ?? { ms: 0, count: 0 };
      this.#timings.set(kind, { ms: ms + performance.now() - start, count: count + 1 });
    }
  }

  collected(): Readonly<Record<string, string | number | undefined>> {
    const timings = [...this.#timings].flatMap(([kind, { ms, count }]): [string, number][] => [
      [`${kind}Ms`, roundMs(ms)],
      [`${kind}Count`, count],
    ]);
    return { ...this.#facts, ...Object.fromEntries(timings) };
  }
}

export interface RequestEventEnv {
  Variables: RequestIdVariables & {
    /** The log of this request: every line carries the request id. */
    log: Log;
    facts: RequestFactsCollector;
  };
}

export interface RequestEventOptions {
  readonly log: Log;
  readonly reporter: ErrorReporter;
  /** Routes that are called every few seconds. They are logged only when they fail. */
  readonly quietRoutes?: readonly string[];
}

const roundMs = (ms: number): number => Math.round(ms * 10) / 10;

/**
 * The pattern of the route that answered, or undefined when none matched.
 * `routePath(c)` of Hono returns the pattern of the middleware that asks, `/*`.
 * Middleware is registered for the method ALL, so a route of `app.all()` is
 * not seen here: name its methods with `app.on([...], path, handler)`. Register
 * middleware with `app.use()`: with `app.get()` it is taken for the route.
 */
export const routeOf = (c: Context): string | undefined =>
  matchedRoutes(c).find((route) => route.method !== "ALL")?.path;

// Enough to find a broken link, without the token: a long part with a digit becomes `*`.
const pathWithoutIds = (path: string): string =>
  path
    .split("/")
    .map((part) => (part.length >= 16 && /\d/.test(part) ? "*" : part))
    .join("/")
    .slice(0, 200);

/**
 * Work that the request itself stopped is an outcome, not a defect. `onError` answers 504 only
 * then; an abort for another reason is a 500 like any other defect.
 */
const isTimeout = (status: number): boolean => status === 504;

/** `aborted` is a client that left. A defect that shows up after that is still a defect. */
function outcomeOf(status: number, aborted: boolean, thrown: unknown): Outcome {
  const defect = status >= 500 && thrown !== undefined && !isTimeout(status);
  if (aborted && !defect) return "aborted";
  if (status >= 500) return "failed";
  return status >= 400 ? "refused" : "ok";
}

export function requestEvent({ log, reporter, quietRoutes = [] }: RequestEventOptions) {
  return defineMiddleware<RequestEventEnv>(async (c, next) => {
    const start = performance.now();
    const { requestId } = c.var;
    const facts = new RequestFactsCollector();
    c.set("log", log.child({ requestId }));
    c.set("facts", facts);

    await next();

    const { status } = c.res;
    const route = routeOf(c);
    const thrown: unknown = c.error;
    const outcome = outcomeOf(status, c.req.raw.signal.aborted, thrown);
    if (outcome === "ok" && route !== undefined && quietRoutes.includes(route)) return;

    const fields = {
      ...facts.collected(),
      requestId,
      method: c.req.method,
      route: route ?? "unmatched",
      ...(route === undefined && status === 404 ? { path: pathWithoutIds(c.req.path) } : {}),
      status,
      outcome,
      durationMs: roundMs(performance.now() - start),
      ...(thrown === undefined ? {} : { errorCode: errorCodeOf(thrown) }),
    };
    if (outcome !== "failed") {
      log.info("http.request", fields);
    } else if (thrown === undefined || isTimeout(status)) {
      log.error("http.request", fields);
    } else {
      log.error("http.request", fields, thrown);
      reporter.report(thrown, {
        source: "http.request",
        name: `${c.req.method} ${fields.route}`,
        requestId,
      });
    }
  });
}
