/**
 * Template: the order of the middleware, and one route that is seen from
 * outside: a database call, an outgoing call and facts on the event.
 *
 * Merge it into the `createApp` of the project. The order carries the meaning:
 * 1. `requestId()`: the id exists before anything can fail.
 * 2. `traceRequests()`: the span is active when the event is written.
 * 3. `requestEvent()`: sees every answer of what follows, a refusal too.
 * 4. Everything else: `methodNotAllowed()`, security headers, limits, routes.
 *
 * SUBJECT: the routes and their dependencies.
 * Reading: references/observability/request-event.md
 */
import { type Context, Hono } from "hono";
import { methodNotAllowed } from "hono/method-not-allowed";
import { requestId } from "hono/request-id";
import * as z from "zod";

import { clientReportRoutes } from "./client-report-routes.ts";
import { errorBody } from "./error-body.ts";
import type { ErrorReporter } from "./error-reporter.ts";
import { ApiError, notFound, notFoundError, onError, validate } from "./errors.ts";
import { HEALTH_ROUTES, healthRoutes, type ReadinessCheck } from "./health.ts";
import type { Log } from "./logger.ts";
import { requestEvent, type RequestEventEnv } from "./request-event.ts";
import { tracedFetch, tracedQuery, traceRequests } from "./tracing.ts";

export interface Note {
  readonly id: string;
  readonly text: string;
}

const NoteParam = z.object({ id: z.string().min(1).max(64) });

export interface ObservedAppDeps {
  readonly log: Log;
  readonly reporter: ErrorReporter;
  readonly checks: Readonly<Record<string, ReadinessCheck>>;
  readonly clientOf: (c: Context) => string;
  readonly shutdown?: AbortSignal;
  // SUBJECT: what the routes need
  readonly findNote: (id: string) => Promise<Note | undefined>;
  readonly translatorUrl: string;
}

/** SUBJECT: how long the other system may take. Below the idle time of the server, which cuts the client. */
const TRANSLATOR_MS = 5_000;

/** Its reports are lines of their own. The event of the request would only repeat that they came. */
const REPORTS = "/api/client-reports";

export function createObservedApp(deps: ObservedAppDeps) {
  const { log, reporter, checks, clientOf, shutdown, findNote, translatorUrl } = deps;
  const base = new Hono<RequestEventEnv>();
  const app = base
    .use(requestId())
    .use(traceRequests())
    .use(requestEvent({ log, reporter, quietRoutes: [...HEALTH_ROUTES, REPORTS] }))
    .use(
      methodNotAllowed({
        app: base,
        onMethodNotAllowed: (c, methods) =>
          c.json(errorBody("method_not_allowed", `Use ${methods.join(", ")}`), 405, {
            Allow: methods.join(", "),
          }),
      }),
    )
    .route("/", healthRoutes({ log, checks, ...(shutdown === undefined ? {} : { shutdown }) }))
    .route(REPORTS, clientReportRoutes({ clientOf }))
    // SUBJECT: the routes ------------------------------------------------------
    .get("/api/notes/:id/translation", validate("param", NoteParam), async (c) => {
      const { facts } = c.var;
      const { id: noteId } = c.req.valid("param");
      facts.add({ noteId });
      const note = await facts.measure("db", () =>
        tracedQuery({ system: "sqlite", operation: "SELECT", table: "notes" }, () =>
          findNote(noteId),
        ),
      );
      if (note === undefined) throw notFoundError("Note");
      const budget = AbortSignal.timeout(TRANSLATOR_MS);
      const answer = await facts
        .measure("http", () =>
          tracedFetch(translatorUrl, {
            method: "POST",
            body: note.text,
            signal: AbortSignal.any([c.req.raw.signal, budget]),
          }),
        )
        .catch((error: unknown) => {
          // A used-up budget is an outcome, not a defect: 504 without a report.
          if (budget.aborted) throw new ApiError(504, "timeout", "The translator was too slow");
          throw error;
        });
      if (!answer.ok) throw new Error(`the translator answered ${answer.status}`);
      return c.json({ id: note.id, text: await answer.text() }, 200);
    });
  // ----------------------------------------------------------------------------
  app.onError(onError);
  app.notFound(notFound);
  return app;
}
