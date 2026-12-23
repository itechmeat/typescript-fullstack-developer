/**
 * Template: the route that takes reports from the browser and writes them to
 * the log of the server.
 *
 * The route is public, so it is a way for a stranger to fill the log. The
 * walls: a body limit, a strict schema, a limit per client and a limit for
 * everybody. The last one holds when the addresses change. The check of
 * `Sec-Fetch-Site` keeps other sites out; a program can leave the header away.
 * A refused report still leaves the short event of its request: a flood of
 * requests is stopped in front of the app.
 *
 * - An error is `warn`, not `error`: the browser of a visitor has extensions
 *   and old versions, and one report proves no defect of ours. Alert on a
 *   rise of the number.
 * - The answer is 204 without a body. The page does nothing with it.
 *
 * The limits live in the memory of one process, which is enough here: with
 * three processes three times as many reports pass.
 *
 * How to adapt: pass `clientOf`. Behind a proxy the address of the connection
 * is the proxy, and all visitors share one limit.
 * Reading: references/observability/browser.md
 */
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";

import { ClientReport, type ClientReportItem } from "./client-report.ts";
import { ApiError, validate } from "./errors.ts";
import type { LogFields } from "./logger.ts";
import type { RequestEventEnv } from "./request-event.ts";

const BODY_LIMIT = 64 * 1024;
const WINDOW_MS = 60_000;
const MAX_CLIENTS = 10_000;

export interface ClientReportDeps {
  /** The address of the visitor. */
  readonly clientOf: (c: Context) => string;
  /** Reports per minute. */
  readonly perClient?: number;
  readonly inTotal?: number;
  readonly now?: () => number;
}

/**
 * Counts per key in windows of a minute. Forgets everything when the window ends, so it cannot grow.
 * What is above the limit of one client does not count for everybody: one client cannot shut out the others.
 */
function windowCounter(now: () => number, perClient: number) {
  let windowStart = now();
  let total = 0;
  const counts = new Map<string, number>();
  return (key: string): { readonly client: number; readonly total: number } => {
    if (now() - windowStart >= WINDOW_MS) {
      windowStart = now();
      total = 0;
      counts.clear();
    }
    const client = (counts.get(key) ?? 0) + 1;
    if (client <= perClient) total += 1;
    if (counts.size < MAX_CLIENTS || counts.has(key)) counts.set(key, client);
    return { client, total };
  };
}

function eventOf(item: ClientReportItem): readonly ["browser.error" | "browser.vital", LogFields] {
  if (item.kind === "vital") {
    const { name, value, rating, page } = item;
    return ["browser.vital", { name, value, rating, page }];
  }
  const { source, name, message, stack, page } = item;
  // `errorType`, not `err`: that field is for failures of this process.
  return ["browser.error", { source, errorType: name, message, stack, page }];
}

export function clientReportRoutes(deps: ClientReportDeps) {
  const { clientOf, perClient = 30, inTotal = 600, now = () => performance.now() } = deps;
  const count = windowCounter(now, perClient);
  return new Hono<RequestEventEnv>().post(
    "/",
    async (c, next) => {
      const site = c.req.header("sec-fetch-site");
      if (site !== undefined && site !== "same-origin") {
        throw new ApiError(403, "forbidden", "Reports come from the pages of this site");
      }
      const seen = count(clientOf(c));
      const refused = seen.client > perClient;
      if (!refused && seen.total === inTotal + 1) {
        c.var.log.warn("browser.reports_limited", { inTotal });
      }
      if (refused || seen.total > inTotal) {
        throw new ApiError(429, "too_many_requests", "Too many reports");
      }
      await next();
    },
    bodyLimit({ maxSize: BODY_LIMIT }),
    validate("json", ClientReport),
    (c) => {
      const { release, load, items } = c.req.valid("json");
      const userAgent = c.req.header("user-agent")?.slice(0, 200);
      for (const item of items) {
        const [event, fields] = eventOf(item);
        const line = { ...fields, clientRelease: release, load, userAgent };
        if (item.kind === "error") c.var.log.warn(event, line);
        else c.var.log.info(event, line);
      }
      return c.body(null, 204);
    },
  );
}
