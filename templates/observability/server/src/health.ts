/**
 * Template: the two questions a platform asks a process.
 *
 * - `GET /health`: does the process answer? It checks nothing else. When it
 *   fails, the platform restarts the process. A database that is down must
 *   not fail it: a restart does not repair the database.
 * - `GET /ready`: should this process get requests? It asks what every
 *   request needs, each check with a time limit. When it fails, the platform
 *   sends requests elsewhere. It also fails as soon as the process begins to
 *   stop, so that no new request arrives during the drain.
 *
 * The answer names the check and says ok or failed. The reason goes to the
 * log: this route is often public.
 *
 * How to adapt: pass the checks. Only what no request can do without.
 * Reading: references/observability/health.md
 */
import { Hono } from "hono";

import { errorCodeOf } from "./error-reporter.ts";
import type { Log } from "./logger.ts";

/** Resolves when the dependency answers. Rejects, or never settles, when it does not. */
export type ReadinessCheck = (signal: AbortSignal) => Promise<void>;

export interface HealthDeps {
  readonly log: Log;
  readonly checks: Readonly<Record<string, ReadinessCheck>>;
  /** Fires when the process begins to stop. */
  readonly shutdown?: AbortSignal;
  readonly timeoutMs?: number;
}

export const HEALTH_ROUTES = ["/health", "/ready"] as const;

async function passes(check: ReadinessCheck, timeoutMs: number): Promise<void> {
  const signal = AbortSignal.timeout(timeoutMs);
  const late = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error(`no answer in ${timeoutMs} ms`)), {
      once: true,
    });
  });
  // `Promise.try`: a check may throw before it returns a promise. `late` must have a handler then.
  await Promise.race([late, Promise.try(check, signal)]);
}

export function healthRoutes({ log, checks, shutdown, timeoutMs = 1_000 }: HealthDeps) {
  return new Hono()
    .get("/health", (c) => c.json({ ok: true }, 200))
    .get("/ready", async (c) => {
      if (shutdown?.aborted === true)
        return c.json({ ok: false, checks: { process: "stopping" } }, 503);
      const results = await Promise.all(
        Object.entries(checks).map(async ([name, check]): Promise<[string, "ok" | "failed"]> => {
          try {
            await passes(check, timeoutMs);
            return [name, "ok"];
          } catch (error) {
            log.warn("ready.check_failed", { check: name, errorCode: errorCodeOf(error) }, error);
            return [name, "failed"];
          }
        }),
      );
      const ok = results.every(([, result]) => result === "ok");
      return c.json({ ok, checks: Object.fromEntries(results) }, ok ? 200 : 503);
    });
}
