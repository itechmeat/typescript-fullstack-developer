# Errors, not found and 405

Read this when adding error handling, when an error response has an
unexpected shape or status, when a 404 or 405 is wrong, or when an error
is lost. Facts checked on Hono 5.0.5. Error types and messages in general
are the topic `typescript`.

## Contents

- One error shape, and the codes a client acts on
- How an error travels
- `onError`
- `HTTPException`
- Not found
- 405 Method Not Allowed
- Errors that never reach `onError`
- Logging
- Errors and fixes

## One error shape

Every non-2xx response of the API has one body:

```json
{ "error": { "code": "invalid_input", "message": "Invalid request body",
  "details": [{ "path": "/items/0/qty", "code": "too_small", "message": "Too small: expected number to be >=1" }] } }
```

`code` is a stable machine word the client branches on, `message` is for
a person, `details` is optional: the problems of a refused input. Reason: a
client with one error parser works for every route; a client facing three
shapes branches on guesses. The RPC client learns it through
`ApplyGlobalResponse` ([rpc.md](rpc.md)).

This topic owns the shape for every server and client of the project, with
Hono or without. `templates/hono/error-body.ts` holds it as code: the types,
`errorBody()` and `invalidInput()`, the only mapping from the issues of a
schema. It imports nothing, so any server can use it.

1. **`path` is a JSON Pointer** (RFC 6901): `""` is the root, and a key
   with a dot or a slash stays unambiguous.
2. **`code` of a detail is the code of the issue.** The client branches on
   it, not on the text.
3. **An unknown key gives one detail per key**, at that key, so a client can
   mark the field.
4. **The list is capped** (50). A hostile array of 10,000 bad items must not
   produce a body of 10,000 entries. The message then says how many there
   are, so nobody takes the list for complete. A pointer is cut at 200
   characters, because it can hold the name of an unknown key.
5. **One status for every refused input: 400.** `invalid_input` when the
   schema failed, `bad_request` when the body is not JSON. A choice between
   400 and 422 gives clients a second branch without new information.
6. **No value of the input is in the body**, not even the rejected one.

### Codes a client acts on

A status is not enough where one status has two answers. These codes are fixed
for the whole project; add yours here before a client reads it.

| Status | Code | Means | The client |
| --- | --- | --- | --- |
| 401 | `unauthorized` | Nobody is signed in | Asks for a sign-in; a stored write waits |
| 403 | `forbidden` | The user has no right to this | Shows it, never repeats it |
| 403 | `invalid_origin` | The request does not come from a page of this site | Shows it, never repeats it |
| 403 | `other_user` | The session is not of the user the request names (`X-Expected-User`) | Keeps the write for its owner |
| 403 | `two_factor_required` | The right is there, the evidence of the session is not | Offers a new sign-in |
| 403 | `session_not_fresh` | The sign-in is too old for this step | Offers a new sign-in |
| 409 | `idempotency_key_in_progress` | The first request with this key is still running | Tries again later with the same key |
| 409 | `version_conflict` | The record has changed since it was read | Lets the person decide |

A 409 without a code the client knows is a conflict for the person: a retry
that repeats a real conflict never ends.

## How an error travels

1. A handler or middleware throws.
2. Hono catches it, calls `onError`, and puts the response on `c.res`.
3. Middleware that already ran continues after its `await next()` and can
   still add headers (checked: secure headers, CORS and the request id are
   on error responses).

`next()` never throws, so there is no `try/catch` in middleware. Since
Hono 5 a thrown non-`Error` (a string, a plain object) also reaches
`onError`, wrapped in an `Error` whose `cause` is the thrown value
(checked).

## `onError`

1. **Register it once, on the top-level app.** A sub-app's own `onError`
   wins over the parent's for the sub-app's routes (checked), so a module
   with its own handler silently answers in another shape.
2. **Map known errors, hide the rest.** The API's error class gives its
   status and code; `HTTPException` gives its status; anything else is a
   bug: log it with the method and the path and answer a generic 500.
   Never put `err.message` of an unknown error in the response: it may hold
   a query, a path or a secret.
3. **Build the response on `c`** (`c.json(body, status)`), not with
   `err.getResponse()`: that response has another shape and can lose headers
   already set on the context (checked: with `requestId()` alone the id is
   gone, after `cors()` it is kept).
4. Without `onError`, Hono answers an unknown error with a plain-text
   `Internal Server Error` 500 and prints the error to the console, and an
   `HTTPException` with its message as a plain-text body (checked).

## `HTTPException`

`new HTTPException(status, { message, res, cause })` from
`hono/http-exception`. Hono and its middleware throw it:

| Source | Status |
| --- | --- |
| JSON validator, malformed body or a `Content-Type` listing several types | 400 |
| `bearerAuth`, `jwt`, `jwk`, `basicAuth` | 401 (bearer: 400 for a malformed header) |
| `csrf`, `ipRestriction` | 403 |
| `bodyLimit` | 413 |
| `timeout` | 504 |

1. The response inside the exception (`res`) has headers of its own:
   `WWW-Authenticate` of the auth middleware, a `Retry-After`, an `Allow`.
   Copy them when you rebuild the response, all but the `Content-*` ones, as
   `templates/hono/errors.ts` does; without the first a client does not know
   the auth scheme.
2. Throw the API's own error class from application code, not
   `HTTPException`: it carries the `code` and `details` of the error shape.
   `HTTPException` stays for what Hono throws.
3. A 5xx `HTTPException` is a failure of the server like any other: log it
   and send the generic text. Its message can hold internal detail.
4. An API of a few routes needs the shape, `onError`, `notFound` and one
   validator hook. Take the codes that its routes use, not the whole table.

## Not found

1. **`app.notFound()` works only on the top-level app** (checked: a
   sub-app's handler is ignored). Register it next to `onError`.
2. Two different 404s exist: "no route" (`notFound`) and "no such record"
   (the handler throws `ApiError` 404). Both use the error shape.
3. **In an RPC app, never `return c.notFound()` in a handler:** the client
   then types the response body as `unknown` (checked). Throw the API's
   404 error, or return `c.json(body, 404)`.
4. For a record the caller may not see, answer 404, not 403, so ids do not
   reveal what exists.

## 405 Method Not Allowed

Hono answers a known path with a wrong method with 404 (checked). Register
`methodNotAllowed({ app })` from `hono/method-not-allowed` (in Hono 5 and the last 4.x releases; an older one has no such import) right after
`requestId()` ([context-and-middleware.md](context-and-middleware.md)), with
`onMethodNotAllowed` returning the error shape and the `Allow` header:

```ts
const base = new Hono();
const app = base.use(requestId()).use(
  methodNotAllowed({
    app: base,
    onMethodNotAllowed: (c, methods) =>
      c.json(errorBody("method_not_allowed", `Use ${methods.join(", ")}`), 405, {
        Allow: methods.join(", "),
      }),
  }),
);
```

It reads `app.routes` at the first 404, so routes added later count. `Allow`
lists `HEAD` for every `GET` route (checked: `GET, HEAD, POST`).

## Errors that never reach `onError`

1. **An error inside a streaming callback** (`stream`, `streamText`,
   `streamSSE`): the status line is already sent. In `streamSSE` catch inside
   the callback: its third argument sends `error.message` to the browser. In
   `stream` and `streamText` the third argument logs it. See
   [streaming-and-websockets.md](streaming-and-websockets.md).
2. **An error in a WebSocket event handler** goes to its `onError` event,
   or is thrown if there is none.
3. **A request Bun refuses before Hono runs** (body above
   `maxRequestBodySize`, a timed-out idle connection). See
   [serving-on-bun.md](serving-on-bun.md).
4. Work that continues after a `timeout()` answered: its later error goes
   nowhere. Use the deadline of `templates/hono/deadline.ts`.

## Logging

1. Log an error once. With the request event of the topic `observability`
   that place is the event: Hono keeps the thrown error in `c.error`, so
   delete `logUnexpected` from `errors.ts`. Without the event, log in
   `onError` only what is unexpected (the 500 branch), with the request id,
   method and path. Expected errors (400, 401, 404) are not bugs; count them
   instead of printing a stack per request.
2. An abort caused by the request signal (a time budget or a client that
   left) arrives as an error named `TimeoutError` or `AbortError`, from Node
   APIs not as a `DOMException` (checked). Answer it as 504 without logging it,
   but only when the signal has fired: any other abort is a bug.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Some errors are plain text | An `HTTPException` reached a missing or partial `onError` | Map `HTTPException` in `onError` |
| Errors of one module have another shape | That module registers its own `onError` | Remove it; one handler on the top-level app |
| The custom 404 never appears | `notFound` registered on a sub-app | Register on the top-level app |
| The request id is missing on errors | `onError` returns `err.getResponse()` | Build the response with `c.json()` |
| `timeout()` gives 500 instead of 504 | `onError` treats every non-API error as 500 | Map `HTTPException` by its status |
| The client types the 404 body as `unknown` | `c.notFound()` in a handler | Throw the API 404 or `c.json(body, 404)` |
