/**
 * Template: the HTTP application: what holds for every route, once, and the
 * routes of each slice under the path that the contract names.
 *
 * It receives finished use cases. It creates no store, reads no environment
 * and opens no port, so a test builds it in one line.
 *
 * How to adapt: a new slice adds one field and one `.route`.
 * Reading: references/architecture/composition.md, references/hono/overview.md
 */
import { SUBJECTS_PATH } from "@app/contract";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { methodNotAllowed } from "hono/method-not-allowed";
import { requestId } from "hono/request-id";
import { secureHeaders } from "hono/secure-headers";

import { subjectRoutes, type SubjectUseCases } from "./features/subjects/index.ts";
import { deadline } from "./platform/deadline.ts";
import { errorBody } from "./platform/error-body.ts";
import { notFound, onError } from "./platform/errors.ts";

export interface AppDeps {
  readonly requestTimeoutMs: number;
  // SUBJECT: the use cases of each slice.
  readonly subjects: SubjectUseCases;
}

const MAX_BODY_BYTES = 1024 * 1024;

export function createApp({ requestTimeoutMs, subjects }: AppDeps) {
  const base = new Hono();
  const app = base
    .use(requestId())
    // The request event of the topic observability goes here, above the 405.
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
    // The budget is above bodyLimit(), which reads a chunked body to its end before it goes on.
    .use("/api/*", deadline(requestTimeoutMs))
    .use("/api/*", bodyLimit({ maxSize: MAX_BODY_BYTES }))
    .get("/health", (c) => c.json({ ok: true }, 200))
    // SUBJECT: the routes of each slice.
    .route(SUBJECTS_PATH, subjectRoutes(subjects));
  app.onError(onError);
  app.notFound(notFound);
  return app;
}
