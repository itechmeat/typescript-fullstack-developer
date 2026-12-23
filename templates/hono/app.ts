/**
 * Template: the application. Middleware order, route modules, error handlers.
 *
 * - `createApp` takes its dependencies, so tests build the app without a
 *   server and with fakes. Nothing reads `process.env` here.
 * - Middleware runs in the order it is registered. The order below is the
 *   default: request id, 405, security headers, CORS, then the limits of the API,
 *   then the routes. Auth is per route, next to the handler.
 * - Routes are chained so that `AppType` carries every path for the client.
 * - `onError` and `notFound` sit on this top-level app: Hono never calls the
 *   `notFound` of a sub-app.
 *
 * How to adapt: edit the SUBJECT block (route modules and their deps).
 *
 * Reading: references/hono/overview.md, references/hono/context-and-middleware.md,
 * references/hono/security.md
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { methodNotAllowed } from "hono/method-not-allowed";
import { type RequestIdVariables, requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import { requireUser } from "./auth.ts";
import type { Config } from "./config.ts";
import { deadline } from "./deadline.ts";
import { errorBody } from "./error-body.ts";
import { notFound, onError } from "./errors.ts";
import { realtimeRoutes } from "./realtime-routes.ts";
import { createMemoryNoteStore, type NoteStore, noteRoutes } from "./subject-routes.ts";

export interface AppDeps {
  readonly config: Pick<
    Config,
    | "CORS_ORIGINS"
    | "JWT_SECRET"
    | "JWT_ISSUER"
    | "JWT_AUDIENCE"
    | "BODY_LIMIT"
    | "REQUEST_TIMEOUT_MS"
  >;
  readonly notes?: NoteStore;
  /** Fires when the server begins to stop (server.ts). */
  readonly shutdown?: AbortSignal;
}

export function createApp(deps: AppDeps) {
  const { config } = deps;
  const auth = requireUser({
    secret: config.JWT_SECRET,
    issuer: config.JWT_ISSUER,
    audience: config.JWT_AUDIENCE,
  });

  const base = new Hono<{ Variables: RequestIdVariables }>();
  const app = base
    .use(requestId())
    // The request event of the topic observability goes here, above the 405.
    // 405 with an Allow header instead of 404 for a known path and a wrong method.
    .use(
      methodNotAllowed({
        app: base,
        onMethodNotAllowed: (c, methods) =>
          c.json(errorBody("method_not_allowed", `Use ${methods.join(", ")}`), 405, {
            Allow: methods.join(", "),
          }),
      }),
    )
    .use(secureHeaders())
    .use(
      "/api/*",
      cors({
        origin: [...config.CORS_ORIGINS],
        credentials: true,
        // With the outbox of the topic pwa also "X-Expected-User" and "Idempotency-Key".
        allowHeaders: ["Content-Type", "Authorization"],
        exposeHeaders: ["Location", "X-Request-Id"],
        maxAge: 600,
      }),
    )
    // A time budget that also cancels the work. Not on /live: streams end on their own.
    // Above bodyLimit(), which reads a chunked body to its end before it goes on.
    .use("/api/*", deadline(config.REQUEST_TIMEOUT_MS))
    .use("/api/*", bodyLimit({ maxSize: config.BODY_LIMIT }))
    .get("/health", (c) => c.json({ ok: true }, 200))
    // SUBJECT: the route modules ---------------------------------------------
    .route("/api/notes", noteRoutes(deps.notes ?? createMemoryNoteStore(), auth))
    .route("/live", realtimeRoutes(deps.shutdown === undefined ? {} : { shutdown: deps.shutdown }));
  // --------------------------------------------------------------------------

  app.onError(onError);
  app.notFound(notFound);
  return app;
}

/** The type the RPC client and `testClient` read. */
export type AppType = ReturnType<typeof createApp>;
