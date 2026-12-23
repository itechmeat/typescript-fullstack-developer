import { zValidator } from "@hono/zod-validator";
/**
 * Template: the error handlers of the API. Every non-2xx response has the
 * one shape of error-body.ts, `{ error: { code, message, details? } }`:
 * - a route throws `ApiError` for an expected failure (not found, conflict);
 * - `validate()` turns a failed schema into `ApiError` 400 with the details;
 * - Hono and its middleware throw `HTTPException` (malformed JSON, body
 *   limit, timeout, CSRF, JWT, bearer auth): `onError` maps the status and
 *   keeps the headers of the original response (`WWW-Authenticate`,
 *   `Retry-After`, `Allow`). A 5xx is logged and its message stays here;
 * - work that stops because the signal of the request fired (deadline.ts) is
 *   504 and is not logged; an abort for another reason is a bug like any other;
 * - anything else is a bug: it is logged and returned as a generic 500,
 *   never with its message. With the request event of the topic
 *   observability, delete `logUnexpected` and its calls: the event carries the error.
 *
 * Register both handlers on the top-level app only: `notFound` of a sub-app
 * is never called (references/hono/errors.md).
 *
 * How to adapt: edit the SUBJECT block (codes and the logger).
 *
 * Reading: references/hono/errors.md, references/hono/validation.md
 */
import type { Context, ErrorHandler, NotFoundHandler, ValidationTargets } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type * as z from "zod";

import { type ErrorDetail, errorBody, invalidInput } from "./error-body.ts";

export class ApiError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: string;
  readonly details: readonly ErrorDetail[] | undefined;

  constructor(
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: readonly ErrorDetail[],
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// SUBJECT: error codes and the logger -----------------------------------------

/** The code of an error that Hono or a middleware threw, by status. */
const CODE_BY_STATUS: Readonly<Partial<Record<number, string>>> = {
  400: "bad_request",
  401: "unauthorized",
  403: "forbidden",
  404: "not_found",
  405: "method_not_allowed",
  413: "payload_too_large",
  415: "unsupported_media_type",
  429: "too_many_requests",
  504: "timeout",
};

export const notFoundError = (what = "Resource"): ApiError =>
  new ApiError(404, "not_found", `${what} not found`);

/**
 * Prints the message of the error as it is. A database adapter has made its errors safe before
 * (`databaseErrors` of the topic database): the message of a query error holds every parameter.
 */
function logUnexpected(error: Error, c: Context): void {
  const requestId: unknown = c.get("requestId");
  const suffix = typeof requestId === "string" ? ` [${requestId}]` : "";
  console.error(`unhandled error on ${c.req.method} ${c.req.path}${suffix}`, error);
}

// ------------------------------------------------------------------------------

/** True when the client left or the budget of deadline.ts ran out, and `err` reports that. */
function isStopped(err: Error, c: Context): boolean {
  const signal: unknown = c.get("signal");
  const isFired = c.req.raw.signal.aborted || (signal instanceof AbortSignal && signal.aborted);
  // By name: Node APIs reject with an AbortError that is no DOMException.
  return isFired && (err.name === "TimeoutError" || err.name === "AbortError");
}

/** `app.onError(onError)`. Never puts the message of an unexpected error in the response. */
export const onError: ErrorHandler = (err, c) => {
  if (err instanceof ApiError) {
    return c.json(errorBody(err.code, err.message, err.details), err.status);
  }
  if (err instanceof HTTPException) {
    // `getResponse()` has a body of its own shape and can lose headers already
    // set on the context (the request id), so build the response on `c` and copy
    // the headers of the exception. The ones about its body do not fit the new body.
    for (const [name, value] of err.getResponse().headers) {
      if (!name.startsWith("content-")) c.header(name, value, { append: name === "set-cookie" });
    }
    const { status } = err;
    if (status >= 500 && status !== 504) {
      logUnexpected(err, c);
      return c.json(errorBody("internal", "Internal Server Error"), status);
    }
    const code = CODE_BY_STATUS[status] ?? "bad_request";
    return c.json(errorBody(code, err.message === "" ? code : err.message), status);
  }
  if (isStopped(err, c)) {
    return c.json(errorBody("timeout", "The request was cancelled"), 504);
  }
  logUnexpected(err, c);
  return c.json(errorBody("internal", "Internal Server Error"), 500);
};

/** `app.notFound(notFound)`. */
export const notFound: NotFoundHandler = (c) =>
  c.json(errorBody("not_found", `No route for ${c.req.method} ${c.req.path}`), 404);

/**
 * The validator of every input. Wraps `zValidator` so that a failed schema
 * throws `ApiError` 400 with the details (never the input) instead of the validator's own body.
 */
export function validate<Target extends keyof ValidationTargets, Schema extends z.ZodType>(
  target: Target,
  schema: Schema,
) {
  return zValidator(target, schema, (result) => {
    if (!result.success) {
      const { code, message, details } = invalidInput(target, result.error.issues);
      throw new ApiError(400, code, message, details);
    }
  });
}
