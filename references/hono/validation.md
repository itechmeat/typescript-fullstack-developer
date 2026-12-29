# Validation of every input

Read this when a route reads a path parameter, the query, a header, a
cookie or the body, when a validator answers 400 unexpectedly, or when
choosing between the validators Hono offers. Facts checked on Hono 5.0.6,
`@hono/zod-validator` 0.9.3, `@hono/standard-validator` 0.4.3 and Zod
4.6.7. How to write schemas is the topic `zod`; this file covers how Hono
feeds them.

## Contents

- The rule
- The default: one `validate()` helper
- Why not a validator's own 400
- Targets and what each one receives
- Query strings
- Bodies: JSON and forms
- Headers and cookies
- What the handler and the client see
- `defineHandler` (experimental)
- Errors and fixes

## The rule

Every value a handler reads from the request passes a schema first, and
the handler reads only `c.req.valid(target)`. One validator per target, in
front of the handler:

```ts
.post("/:id/comments", requireUser, validate("param", NoteParam), validate("json", NewComment), async (c) => {
  const { id } = c.req.valid("param");
  const comment = c.req.valid("json");
  // ...
})
```

Reason: in Hono 5 `c.req.json()` is `Promise<unknown>` and `c.req.query()`
values are `string | undefined`. A handler that reads them raw either
casts (and trusts the client) or repeats checks by hand. A cast on request
data is a missing validator.

## The default: one `validate()` helper

`templates/hono/errors.ts` exports `validate(target, schema)`: it wraps
`zValidator` from `@hono/zod-validator` with a hook that throws
`ApiError(400, "invalid_input", ..., details)`. `onError` turns that into
the one error shape ([errors.md](errors.md)):

```json
{ "error": { "code": "invalid_input", "message": "Invalid request body",
  "details": [{ "path": "/text", "code": "too_small", "message": "Too small: expected string to have >=1 characters" }] } }
```

1. **Use `validate()` everywhere, never a validator directly.** A route
   that calls `zValidator` without the hook answers in another shape.
2. **The details carry the path, the code and the message, never a value of the input.** A
   password or a token in a rejected body must not come back in the
   response or the log.
3. When the API publishes OpenAPI, the project uses
   `validateDocumented()` of `templates/hono/openapi.ts` instead, in every
   route; it validates the same way, but the keys of a `header` schema must be
   in lower case (checked). See [openapi.md](openapi.md).

## Why not a validator's own 400

Checked default failure bodies:

| Validator | Default 400 body | Problem |
| --- | --- | --- |
| `zValidator` (`@hono/zod-validator`) | `{ success: false, error: { name: "ZodError", message: "<the issues as a JSON string>" } }` | Issues are a string inside a string |
| `sValidator` (`@hono/standard-validator`), also inside `hono-openapi` | `{ data: <the input>, error: [issues], success: false }` | **Echoes the rejected input** back to the client |
| `defineHandler` | `{ error: "Validation failed", issues: [{ slot, issues }] }` | A third shape |
| `validator` of `hono/validator` | Whatever the callback returns | Hand-written per route |

Every one of them differs from the API's error shape, so the hook is not
optional.

## Targets and what each one receives

| Target | Receives |
| --- | --- |
| `param` | The path parameters, all strings |
| `query` | One key once: a string; the same key twice: an array of strings |
| `header` | All request headers, keys in lower case |
| `cookie` | The cookies, by name |
| `json` | The parsed body, only when `Content-Type` is `application/json` or `application/*+json`; otherwise `{}` |
| `form` | The fields of a `multipart/form-data` or `application/x-www-form-urlencoded` body; otherwise `{}` |

## Query strings

1. **A key sent once is a string, sent twice an array** (checked: a schema
   `z.array(z.string())` refuses `?tag=a` with 400). Accept both and
   normalise: `z.union([z.string(), z.array(z.string())]).transform(...)`,
   as `oneOrMany` in `templates/hono/subject-routes.ts`.
2. **Numbers arrive as text.** `z.coerce.number()` turns an empty string into
   `0` (checked). Use it for a query value with a minimum of 1 or more, which
   refuses that `0`: the OpenAPI document then says `integer`. Where `0` is
   valid, match the text first (`intText` in
   `references/zod/coercion-and-defaults.md`).
3. **Booleans: never `z.coerce.boolean()`**, which turns `"false"` into
   `true` (checked). Use `z.stringbool()`.
4. Give limits a default and a maximum: `limit: z.coerce.number().int().min(1).max(100).default(20)`.

## Bodies: JSON and forms

1. **Without `Content-Type: application/json` the JSON target sees `{}`**
   (checked). The error then says every field is missing, which hides the
   real cause. Tests and clients must send the header.
2. **Malformed JSON is `HTTPException(400, "Malformed JSON in request
   body")`**, and a `Content-Type` that lists several types is
   `HTTPException(400, "Invalid Content-Type")` (checked). Both reach
   `onError`, so they take the error shape there.
3. **Unknown keys are dropped** by `z.object` (checked). The body of a new
   route is a `z.strictObject`, so a misspelled key is a 400 and not a lost
   value. A route in use keeps `z.object`, because clients that send an extra
   key pass today (`references/zod/borders.md`).
4. **Forms:** a repeated field becomes an array; a field named `tags[]`
   is always an array and keeps the `[]` in its key (checked: the schema
   key must be `"tags[]"`). A file is a `File`: `z.instanceof(File)`, and
   check `size` and `type` in the schema.
5. A body is limited before it is parsed: `bodyLimit()` in front of the
   validator ([security.md](security.md)).
6. The body is cached: after validation `c.req.json()` still works.
   `cloneRawRequest(c.req)` from `hono/request` gives a fresh `Request` for
   forwarding. Do not rely on `c.req.json()` returning the same object
   twice: the migration guide says it does in version 5, but in 5.0.6 two
   calls gave two objects (checked).

## Headers and cookies

1. **Write header keys in lower case** in the schema:
   `z.object({ "idempotency-key": z.string() })`. The plain `validator`
   gets lower-case keys only; `zValidator` also maps declared keys
   case-insensitively, but other validators do not, and before 0.9.3 it did
   not do so for a `z.union` of objects: the request ended with 400.
2. Never validate the `Authorization` header as input; that is the auth
   middleware's job ([security.md](security.md)).
3. Signed cookies are read with `getSignedCookie()`, not validated as
   plain cookies.

## What the handler and the client see

1. `c.req.valid(target)` is the schema's **output**: defaults filled,
   transforms applied, unknown keys gone.
2. The RPC client takes the schema's **input**. Query and path values are
   strings there, even for a field the schema coerces to a number
   (`query: { limit: "10" }`).
3. Several validators of one route each add their target to the type of
   `c.req.valid`.

## `defineHandler` (experimental)

Hono 5 adds `defineHandler({ param, query, json, ... })(handler)` from
`hono/handler`: it validates with any Standard Schema, passes the values
as the second argument and turns a returned object into JSON (`null` into
204). It is marked experimental in 5.0, and its 400 body is its own
shape, thrown as `HTTPException(400)` with the issues in `err.cause`.

The best-practices page of the documentation recommends
`defineHandler()` for every handler. This skill does not follow it yet:
in 5.0.6 the type definitions mark it `@experimental` ("The API might be
changed"), its 400 is a third error shape, and a status set with
`c.status()` is not in the RPC types. A `response` schema validates what
the handler returns and answers 500 on a mismatch.

Default: keep `validate()`. When a project already uses `defineHandler`,
map its 400 in `onError` (`err.status === 400 && err.cause`) to the error
shape, and name the status with `c.json(value, status)` where the client
must see it: a status set with `c.status()` is not in the types.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every JSON field "received undefined" | No `Content-Type: application/json` | Send the header; in tests too |
| `?tag=a` is 400, `?tag=a&tag=b` passes | One value is a string | Accept a string or an array and normalise |
| `?active=false` reads as `true` | `z.coerce.boolean()` | `z.stringbool()` |
| The 400 body contains the submitted password | `sValidator` default response | Use `validate()` with the hook |
| A header field is always missing | Upper-case key with the plain validator | Lower-case keys |
| A form array field is empty | The client sent `tags[]` | Name the schema key `"tags[]"` |
