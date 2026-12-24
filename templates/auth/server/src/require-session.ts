/**
 * Template: the middleware that lets a signed-in user pass, and the check of
 * the origin for our own routes.
 *
 * - Better Auth checks the origin only for requests it handles itself
 *   (`auth.handler`). `auth.api.*` checks nothing. A route of ours that is
 *   authenticated by a cookie and changes something needs this check, or a
 *   page on a sibling subdomain can call it: SameSite does not stop it.
 * - The session is read from the database each time, so a revoked session
 *   ends with the next request.
 * - Reading a session can extend it. The new cookie comes back in the
 *   headers and must be passed on, or the browser drops the cookie after
 *   seven days while the row lives on.
 * - A write that was stored in the browser and is sent later carries the id of
 *   the user it belongs to in `X-Expected-User`. The cookie decides who asks,
 *   and by then somebody else may be signed in. Nothing of the request is
 *   looked at when the two differ: 403 with a code of its own, so that the
 *   sender keeps the entry and does not take it for a refused right.
 * - The answer is personal: `no-store` keeps it out of every shared cache.
 *
 * Put it into the route, before the validators: a stranger learns nothing
 * about the shape of the input.
 *
 * Needs Hono 5. On Hono 4 `createMiddleware` of `hono/factory` stands in for `defineMiddleware`.
 * SUBJECT: nothing. Reading: references/auth/csrf-and-cors.md,
 * references/auth/server-setup.md
 */
import { defineMiddleware } from "hono/handler";

import { loadActor } from "./actor.ts";
import type { Auth, AuthSession } from "./auth.ts";
import type { Db } from "./db/db.ts";
import { ApiError } from "./errors.ts";
import type { Actor } from "./policy.ts";

/** Sent by the outbox of the topic pwa. */
export const EXPECTED_USER_HEADER = "X-Expected-User";

export interface SessionEnv {
  Variables: {
    readonly user: AuthSession["user"];
    readonly session: AuthSession["session"];
    readonly actor: Actor;
  };
}

const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

async function readSession(auth: Auth, headers: Headers) {
  const result = await auth.api.getSession({ headers, returnHeaders: true });
  return { session: result.response, cookies: result.headers.getSetCookie() };
}

/** Refuses an unsafe request that does not come from a page of ours. */
export function requireTrustedOrigin(auth: Auth) {
  return defineMiddleware(async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method)) {
      // A method of the context: taken out of it, it loses its list and throws.
      const context = await auth.$context;
      // Browsers send Origin with every unsafe request. No header is a refusal.
      if (!context.isTrustedOrigin(c.req.header("Origin") ?? ""))
        throw new ApiError(403, "invalid_origin", "The request does not come from this site");
    }
    await next();
  });
}

export function requireSession(auth: Auth, db: Db) {
  return defineMiddleware<SessionEnv>(async (c, next) => {
    const { session, cookies } = await readSession(auth, c.req.raw.headers);
    c.header("Cache-Control", "no-store");
    for (const cookie of cookies) c.header("Set-Cookie", cookie, { append: true });
    if (session === null) throw new ApiError(401, "unauthorized", "Sign in first");
    const expected = c.req.header(EXPECTED_USER_HEADER);
    if (expected !== undefined && expected !== session.user.id)
      throw new ApiError(403, "other_user", "This change belongs to another user");
    c.set("user", session.user);
    c.set("session", session.session);
    c.set("actor", loadActor(db, session.session));
    await next();
  });
}

/** Two servers never have exactly the same time. */
const CLOCK_SKEW_MS = 60_000;

/** For a step that must not be possible on a forgotten open browser. After `requireSession`. */
export function requireFreshSession(maxAgeMs: number) {
  return defineMiddleware<SessionEnv>(async (c, next) => {
    const age = Date.now() - c.var.session.createdAt.getTime();
    // Further ahead than two servers differ: the clock was wrong at the sign-in, so the age is not known.
    if (age < -CLOCK_SKEW_MS || age > maxAgeMs)
      throw new ApiError(403, "session_not_fresh", "Sign in again to do this");
    await next();
  });
}
