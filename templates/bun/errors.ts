/**
 * Template: HTTP errors and the `error` handler of Bun.serve.
 *
 * Route handlers throw `HttpError` for expected failures (bad input, not
 * found). Bun.serve passes every thrown error to `toErrorResponse`, which
 * answers JSON with the status of an HttpError and a generic 500 for
 * anything else. Without this handler a production server answers
 * "Something went wrong!" as plain text, and a server started with --hot
 * answers an HTML page with source code (references/bun/http-server.md).
 *
 * The body has the error shape of the API, which the topic `hono` owns
 * (references/hono/errors.md), so a client reads both kinds of server alike.
 *
 * How to adapt: edit the SUBJECT block (the logger).
 */

/** One problem of the input: where (a JSON Pointer), what, and a text. */
export interface ErrorDetail {
  readonly path: string;
  readonly code: string;
  readonly message: string;
}

interface ErrorBody {
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: readonly ErrorDetail[];
  };
}

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: readonly ErrorDetail[] | undefined;

  constructor(status: number, code: string, message: string, details?: readonly ErrorDetail[]) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** The body cannot be read at all: it is not JSON. */
export const badRequest = (message: string): HttpError =>
  new HttpError(400, "bad_request", message);

/** The body was read and breaks the rules of the input. */
export const invalidInput = (message: string, details: readonly ErrorDetail[]): HttpError =>
  new HttpError(400, "invalid_input", message, details);

export const notFound = (message = "Not found"): HttpError =>
  new HttpError(404, "not_found", message);

// SUBJECT: the logger ------------------------------------------------------------

function logUnexpected(error: unknown): void {
  console.error("unhandled error", error);
}

// -------------------------------------------------------------------------------

/** The `error` option of Bun.serve. Never leaks the message of an unexpected error. */
export function toErrorResponse(error: unknown): Response {
  if (error instanceof HttpError) {
    const body: ErrorBody = {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
      },
    };
    return Response.json(body, { status: error.status });
  }
  logUnexpected(error);
  const body: ErrorBody = { error: { code: "internal", message: "Internal server error" } };
  return Response.json(body, { status: 500 });
}

/** Reads a JSON body; a body that is not JSON becomes a 400, not a 500. */
export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch (error) {
    // A client that left counts as a bad request; anything else is a fault of the server.
    if (error instanceof SyntaxError || request.signal.aborted) {
      throw badRequest("The body must be JSON");
    }
    throw error;
  }
}
