# OpenAPI from the schemas

Read this when an API publishes an OpenAPI document or a reference page,
when a client is generated from the document, or when the document and
the routes disagree. Facts checked on Hono 5.0.5, `hono-openapi` 1.7.0,
`@scalar/hono-api-reference` 0.12.34 and Zod 4.6.7. Template:
`templates/hono/openapi.ts` with its test `templates/hono/openapi.test.ts`.

## Contents

- The default and why
- How a route gets into the document
- Validation that documents itself
- Responses and the error shape
- Serving the document and the reference page
- What the document says about query values
- Keeping the document true
- Errors and fixes

## The default and why

Default: `hono-openapi` (`describeRoute`, `validator`, `resolver`,
`openAPIRouteHandler`, `generateSpecs`) with the reference page of
`@scalar/hono-api-reference` (`Scalar`).

```bash
bun add hono-openapi @scalar/hono-api-reference
```

Reason: it adds documentation to ordinary chained routes. The route
modules, `app.route()`, the validators and the types of the RPC client
stay as they are; the schemas that validate are the schemas that are
documented, so the two cannot drift.

`@hono/zod-openapi` is the other common choice. It needs its own app
class (`OpenAPIHono`) and route objects made with `createRoute`, so the
whole app is written in its style. Use it only in a project that already
does.

## How a route gets into the document

1. **A route is documented only when it has `describeRoute()` or a
   validator of `hono-openapi`** (checked: a plain route is missing from
   the document). A route that a client calls and that has neither is a
   gap; give it at least `describeRoute({ summary, responses })`.
2. The document is built from `app.routes` when it is requested (checked:
   a document route registered before the other routes lists them all).
   Pass the app whose routes are documented, usually the top-level app.
3. `describeRoute({ hide: true })` keeps a route out (checked); the
   `exclude`, `excludeMethods` and `excludeTags` options of the handler
   do the same by pattern.
4. `.meta({ ref: "Note" })` on a Zod schema makes it a named component in
   `components.schemas` (checked). Name the schemas a client will see;
   unnamed ones are inlined.
5. The output is OpenAPI 3.1.0 (checked).

## Validation that documents itself

The `validator` of `hono-openapi` validates and records the schema in the
document. **Its default 400 body echoes the rejected input** (checked:
`{ "data": <input>, "error": [...], "success": false }`), the same leak
as `sValidator` ([validation.md](validation.md)).

So an API that publishes OpenAPI uses `validateDocumented(target,
schema)` from `templates/hono/openapi.ts` in every route, in place of
`validate()`:

1. its hook throws `ApiError(400, "invalid_input", ..., details)`, so the
   response is the one error shape, without the input, the same body as
   `validate()` gives;
2. its `validationErrorResponse` option documents that 400 with the error
   schema, so the document says what the route really sends (the test
   compares them).

Mixing `validate()` and `validateDocumented()` in one API leaves the
routes with `validate()` undocumented. Pick one per API.

## Responses and the error shape

1. **List the success responses in `describeRoute({ responses })`**, each
   with `resolver(schema)` for the body. The handler's `c.json(body,
   status)` is not read by the generator; the RPC types and the document
   are two statements of the same contract, and the test of the route
   keeps them equal.
2. **List the errors a route can send** with `errorResponse(description)`
   from the template: 401 on protected routes, 404 on routes with an id,
   409 where a conflict is possible. 400 comes from the validator.
3. One schema, `ErrorBodySchema`, named `Error`, describes every error
   response, as the API sends one shape ([errors.md](errors.md)).

## Serving the document and the reference page

`documentationRoutes(app)` of the template serves `/openapi.json` and the
reference page `/docs`.

1. **Decide whether the document is public.** It lists every documented
   route, internal ones too. For an internal API, mount the documentation
   routes behind the same auth as the API, or only outside production,
   or publish the file built by `generateSpecs()` instead of a route.
2. **The Scalar page loads its script from a CDN** (checked: the HTML
   refers to `https://cdn.jsdelivr.net/npm/@scalar/api-reference/esm.js`).
   A Content-Security-Policy with `script-src 'self'` blocks it and the
   inline script of the page, so pass the `nonce` option with the nonce of
   `secureHeaders()` ([security.md](security.md)). `cdn` with a self-hosted
   copy makes the page work offline, but does not replace the nonce. The type
   of `nonce` notes that `style-src` still needs `'unsafe-inline'`.
3. `secureHeaders()` sends no CSP by default, so the page works as
   copied; the point above matters once a CSP is set.

## What the document says about query values

1. `z.coerce.number().int().min(1).max(100).default(20)` in a query schema
   is documented as `integer` with `minimum`, `maximum` and `default`
   (checked). The value still travels as a string.
2. `z.stringbool()` is documented as a plain `string` (checked); add
   `.meta({ description: "true or false" })` so a reader knows the values.
3. Path parameters are always strings in the document's sense of the
   URL; a pattern or a format (`z.uuid()`) carries the rule.

## Keeping the document true

1. **Test the document, do not snapshot it whole.** Assert what clients
   rely on: every operation is present, the request schema is there, the
   400 is the error shape the route really sends
   (`templates/hono/openapi.test.ts`).
2. To generate a client or diff the contract in CI, write the document to
   a file with `generateSpecs(app, { documentation })` and compare it with
   the committed one; a change of the contract then shows in review.
3. When the RPC client of this API is used by the front end, the document
   is for other consumers; do not generate a second TypeScript client from
   it for the same front end.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A route is missing from the document | No `describeRoute()` and no `hono-openapi` validator | Add `describeRoute()` |
| A 400 echoes the submitted password | `hono-openapi` validator without a hook | `validateDocumented()` |
| The document says 400 but not 401 or 404 | Errors other than validation are not inferred | `errorResponse()` in `describeRoute` |
| The reference page is blank | A CSP blocks its scripts | The `nonce` option, with or without `cdn` |
| Schemas repeat inline | No `.meta({ ref })` | Name the shared schemas |
| The document and the routes disagree | Responses written by hand drift | Test the document against real requests |
