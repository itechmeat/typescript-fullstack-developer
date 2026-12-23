/**
 * Template: where authentication sits in the application.
 *
 * The order matters:
 * 1. security headers, before anything can answer;
 * 2. `/api/auth/*`, which has its own origin check;
 * 3. the origin check for every other route under /api. Callers that are no
 *    browser (webhooks, services with a token) send no Origin: mount their
 *    group before it, without the session cookie;
 * 4. the routes, each with `requireSession` next to its handler.
 *
 * There is no `cors()`: the front end and the API share one origin (the
 * front end is served by the same host, in development through the proxy of
 * Vite). For two origins add it before step 2, see
 * references/auth/csrf-and-cors.md.
 *
 * In a project that has an `app.ts` from the topic `hono`, move the marked
 * lines there and delete this file.
 *
 * SUBJECT: the routes. Reading: references/auth/server-setup.md
 */
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";

import { authHandler, type ClientIp, connectionIp, sessionRoute } from "./auth-routes.ts";
import type { Auth } from "./auth.ts";
import type { Db } from "./db/db.ts";
import { notFound, onError } from "./errors.ts";
import { requireSession, requireTrustedOrigin } from "./require-session.ts";
import { documentRoutes } from "./subject-document-routes.ts";
import { createDocumentStore } from "./subject-document-store.ts";

const BODY_LIMIT = 1024 * 1024;

export interface AuthAppDeps {
  readonly auth: Auth;
  readonly db: Db;
  readonly clientIp?: ClientIp;
}

export function createAuthApp({ auth, db, clientIp = connectionIp }: AuthAppDeps) {
  const session = requireSession(auth, db);
  // Read above bodyLimit(): it replaces the request of a chunked body, and Bun then knows no address.
  const addresses = new WeakMap<Context, string | undefined>();
  const app = new Hono()
    .use(secureHeaders())
    .use("/api/auth/*", async (c: Context, next) => {
      addresses.set(c, clientIp(c));
      await next();
    })
    .use("/api/*", bodyLimit({ maxSize: BODY_LIMIT }))
    // SUBJECT: move from here ---------------------------------------------------
    .route(
      "/api/auth",
      authHandler(auth, (c) => addresses.get(c)),
    )
    .use("/api/*", requireTrustedOrigin(auth))
    .route("/api/session", sessionRoute(auth, db))
    .route(
      "/api/organizations/:organizationId/documents",
      documentRoutes(createDocumentStore(db), session),
    );
  // to here ---------------------------------------------------------------------
  app.onError(onError);
  app.notFound(notFound);
  return app;
}

export type AuthAppType = ReturnType<typeof createAuthApp>;
