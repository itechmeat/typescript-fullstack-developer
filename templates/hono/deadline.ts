/**
 * Template: a time budget per request that also cancels the work.
 *
 * The built-in `timeout()` of `hono/timeout` answers 504 when the time is
 * up, but the handler keeps running: its database query, its `fetch` and its
 * writes finish after the client got the error. This middleware puts one
 * `AbortSignal` on the context that fires when the client disconnects or the
 * budget runs out. Handlers pass `c.var.signal` to every call that accepts a
 * signal, so the work stops with the request.
 *
 * Do not use it on streaming routes (SSE, a long download): a stream ends
 * when the client leaves; give it its own limit inside the stream callback.
 *
 * How to adapt: nothing to edit; pass the budget in milliseconds.
 *
 * Needs Hono 5. On Hono 4 `createMiddleware` of `hono/factory` stands in for `defineMiddleware`.
 * Reading: references/hono/serving-on-bun.md
 */
import { defineMiddleware } from "hono/handler";
import { HTTPException } from "hono/http-exception";

export interface DeadlineEnv {
  Variables: { signal: AbortSignal };
}

export function deadline(budgetMs: number) {
  return defineMiddleware<DeadlineEnv>(async (c, next) => {
    const budget = AbortSignal.timeout(budgetMs);
    const signal = AbortSignal.any([c.req.raw.signal, budget]);
    c.set("signal", signal);

    // Only the budget ends the request here. A client that left gets no
    // response anyway; the signal still stops the work below.
    let onTimeout: (() => void) | undefined;
    const timedOut = new Promise<never>((_, reject) => {
      onTimeout = () =>
        reject(new HTTPException(504, { message: `No response within ${budgetMs} ms` }));
      budget.addEventListener("abort", onTimeout, { once: true });
    });
    try {
      await Promise.race([next(), timedOut]);
    } finally {
      if (onTimeout !== undefined) budget.removeEventListener("abort", onTimeout);
    }
  });
}
