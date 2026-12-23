/**
 * Template: an OpenAPI document generated from the same schemas that
 * validate the requests, and a reference page that renders it.
 *
 * - `validateDocumented()` replaces `validate()` of errors.ts in every route
 *   of an API that publishes OpenAPI. It validates like `validate()` (a
 *   failure throws `ApiError` 400 with the details) and also records the
 *   schema and the 400 response in the document. One difference: the keys of a
 *   schema for the target `header` must be written in lower case.
 * - `describeRoute()` adds what a schema cannot say: summary, tags, the
 *   success responses. Responses use `resolver(schema)`.
 * - `.meta({ ref: "Name" })` on a Zod schema makes it a named component.
 * - Register `documentationRoutes(app)` after the routes it documents.
 *
 * How to adapt: edit the SUBJECT block (title, version, servers).
 *
 * Reading: references/hono/openapi.md
 */
import { Scalar } from "@scalar/hono-api-reference";
import { type Env, Hono, type Schema, type ValidationTargets } from "hono";
import { openAPIRouteHandler, resolver, validator } from "hono-openapi";
import * as z from "zod";

import { invalidInput } from "./error-body.ts";
import { ApiError } from "./errors.ts";

/** The shape of error-body.ts as a schema, for the document and for tests. */
export const ErrorBodySchema = z
  .object({
    error: z.object({
      code: z.string(),
      message: z.string(),
      details: z
        .array(z.object({ path: z.string(), code: z.string(), message: z.string() }))
        .exactOptional(),
    }),
  })
  .meta({ ref: "Error" });

/** A response of the error shape, for `describeRoute({ responses })`. */
export const errorResponse = (description: string) => ({
  description,
  content: { "application/json": { schema: resolver(ErrorBodySchema) } },
});

/** `validate()` of errors.ts, plus the schema and the 400 response in the document. */
export function validateDocumented<Target extends keyof ValidationTargets, Input extends z.ZodType>(
  target: Target,
  schema: Input,
) {
  return validator(
    target,
    schema,
    (result) => {
      if (!result.success) {
        const { code, message, details } = invalidInput(target, result.error);
        throw new ApiError(400, code, message, details);
      }
    },
    { validationErrorResponse: errorResponse("The input does not match the schema") },
  );
}

// SUBJECT: the document ----------------------------------------------------------

const documentation = {
  info: { title: "Notes API", version: "1.0.0" },
};

// ----------------------------------------------------------------------------------

/**
 * `/openapi.json` and the reference page `/docs`. Pass the app whose routes
 * are documented: the `new Hono()` the routes are chained on (`base` in
 * app.ts). The document is read from its routes when it is requested, and
 * the value a chain returns is typed as the base class, which the linter
 * refuses here (`no-unsafe-class-instance-assignment`). The page asks for the
 * document next to itself, so both can be mounted under any prefix.
 */
export function documentationRoutes<E extends Env, S extends Schema, P extends string>(
  app: Hono<E, S, P>,
) {
  return new Hono()
    .get("/openapi.json", openAPIRouteHandler(app, { documentation }))
    .get("/docs", Scalar({ url: "openapi.json" }));
}
