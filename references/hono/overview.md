# Hono: overview and workflow

Read this file first for any work on an HTTP API built with Hono. It gives
the rules that always hold and says which other file of the folder a task
needs.

Every fact in this folder was checked against Hono 5.0.5 (the newest
release on 2026-12-21) on Bun 1.5.0 with TypeScript 7.1.2, `@hono/bun`
1.0.3, `@hono/zod-validator` 0.9.2, Zod 4.6.7, `hono-openapi` 1.7.0,
`@scalar/hono-api-reference` 0.12.34 and `@hono/cli` 1.0.1. Hono 5 changed
several defaults of version 4; a fact that is new in 5 says so. When the
project pins another version, check a fact before relying on it: read
`node_modules/hono/package.json` and the `.d.ts` of the function.

## Contents

- When this topic applies
- Rules that always apply
- The workflow
- Vocabulary
- Which file to read
- Tools of this topic
- Limits to state honestly

## When this topic applies

1. The project depends on `hono` or imports from `hono/*` or `@hono/*`.
2. The task adds or changes a route, a middleware, validation, error
   handling, authentication, a typed client, streaming, WebSockets,
   OpenAPI or the way the app is served.
3. The task moves an app from Hono 4 to Hono 5.

The runtime itself (`Bun.serve` options, `bun test`, `.env` files) is the
topic `bun`. Schemas are the topic `zod`. Types and compiler options are the
topic `typescript`. This folder covers what Hono adds on top of them.

## Rules that always apply

1. **Validate every input before a handler reads it.** Path parameters,
   query, headers, cookies and the body each pass a schema through the
   project's `validate()` helper; handlers read only `c.req.valid(...)`.
   Raw `c.req.json()` returns `unknown` in Hono 5 and `c.req.query()`
   returns `string | undefined` values: a cast there is a missing
   validator. See [validation.md](validation.md).
2. **One error shape for every non-2xx response.** Routes throw an error
   class, `app.onError` turns every error (Hono's own `HTTPException`
   included) into `{ error: { code, message, details? } }`, and an
   unexpected error never reaches the client with its message. See
   [errors.md](errors.md).
3. **`onError` and `notFound` belong to the top-level app.** Hono never
   calls the `notFound` of a sub-app, and a sub-app's `onError` silently
   wins over the parent's for its routes. See [errors.md](errors.md).
4. **Route modules are Hono instances with chained routes, mounted with
   `app.route()`.** No controller classes and no handler functions typed
   with a bare `Context`: both lose the path parameters, the validated
   input and the RPC types. See [app-structure.md](app-structure.md).
5. **Middleware order is behaviour.** Middleware runs in the order it is
   registered and only on routes registered after it. Security headers and
   CORS go before the routes, authentication sits next to the routes it
   protects. See [context-and-middleware.md](context-and-middleware.md).
6. **Configuration is parsed once at startup, never read from `c.env` on
   Bun.** On Bun `c.env` is the Bun server object. Parse the environment
   with a schema at startup and pass it into the app factory. See
   [serving-on-bun.md](serving-on-bun.md).
7. **A time budget must cancel the work, not only answer 504.** The
   built-in `timeout()` answers 504 and lets the handler run on. Pass an
   `AbortSignal` to every call that takes one, and keep the budget below
   Bun's `idleTimeout` (10 s by default), which otherwise cuts the
   connection first. See [serving-on-bun.md](serving-on-bun.md).
8. **Defaults of security middleware are not a policy.** `cors()` allows
   every origin, `setCookie()` sets only `Path=/`, `jwt()` accepts a token
   without `exp`. Pass the options every time. See
   [security.md](security.md).
9. **Test through the app, not around it.** `app.request()` and
   `testClient()` run the whole middleware chain without a server; a real
   server on port 0 is needed only for WebSockets and streams. See
   [testing.md](testing.md).
10. **Check an API before using it.** Hono 5 moved the runtime adapters
    to `@hono/<runtime>` packages and removed several v4 APIs. Run
    `scripts/hono/hono-audit.ts` on the project, and read the installed
    `.d.ts` when a call does not compile, instead of casting.

## The workflow

Copy this list into the working notes for a change to a Hono API.

```
- [ ] 1. Read the versions: hono and every @hono/* package in package.json
- [ ] 2. Run scripts/hono/hono-audit.ts and read every finding
- [ ] 3. Write the contract of the route: method, path, inputs with their schemas, statuses and bodies
- [ ] 4. Write the test first (templates/hono/subject-routes.test.ts): each rule with the request that must pass and the near miss that must fail
- [ ] 5. Write the route in its module (templates/hono/subject-routes.ts), validators before the handler
- [ ] 6. Type check with bun run typecheck (the script holds bun check) and run bun run test
- [ ] 7. Run scripts/hono/app-probe.ts against the app: error shape, 404, 405, headers
- [ ] 8. Report the versions, the commands and their results
```

## Vocabulary

Use these words with these meanings only.

- **App**: an instance of `Hono`. The **top-level app** is the one whose
  `fetch` the server calls.
- **Route module**: a function that returns an app with chained routes for
  one resource, mounted with `app.route(prefix, module)`.
- **Handler**: the last function of a route; it returns a `Response`.
- **Middleware**: a function `(c, next)` that runs before and after the
  handlers registered after it.
- **Context** (`c`): the per-request object: `c.req`, `c.var`, `c.env`,
  the response helpers.
- **Variables**: typed per-request values set with `c.set()` and read
  with `c.var` or `c.get()`.
- **Bindings**: the type of `c.env`. On Bun it is the Bun server, not
  configuration.
- **Target**: what a validator reads: `param`, `query`, `header`,
  `cookie`, `json`, `form`.
- **Error shape**: the one body of every non-2xx response.
- **RPC client**: the typed client `hc<AppType>()` from `hono/client`.
- **Adapter**: the package of one runtime, `@hono/bun` for Bun.

## Which file to read

| Read | When |
| --- | --- |
| [app-structure.md](app-structure.md) | Laying out an app, route modules, `app.route`, `basePath`, factories, routing rules, Hono 5 routing changes |
| [context-and-middleware.md](context-and-middleware.md) | Typed variables, bindings, writing middleware, the order of middleware, built-in middleware |
| [validation.md](validation.md) | Validating param, query, header, cookie, JSON and form input; the `validate()` helper; `defineHandler` |
| [errors.md](errors.md) | `onError`, `HTTPException`, not found, 405, logging, errors in streams |
| [rpc.md](rpc.md) | The typed client, `AppType`, status codes in types, keeping inference fast |
| [testing.md](testing.md) | `app.request`, `testClient`, testing middleware and errors, real-server tests, the Hono CLI |
| [security.md](security.md) | Secure headers, CORS, CSRF, body limits, bearer and JWT auth, cookies, IP rules |
| [streaming-and-websockets.md](streaming-and-websockets.md) | `stream`, `streamSSE`, aborts, WebSockets on Bun |
| [openapi.md](openapi.md) | An OpenAPI document from the schemas, the reference page |
| [serving-on-bun.md](serving-on-bun.md) | `Bun.serve`, configuration, time budgets and cancellation, shutdown, client IP, other runtimes |
| [static-files.md](static-files.md) | Serving files or a built front end from the app |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). They are one
working API: they pass `bun run typecheck` (`bun check`) under the strict
application tsconfig of the topic `typescript` and `bun test` together,
with `hono`, `@hono/bun`, `@hono/zod-validator`, `zod`, `hono-openapi` and
`@scalar/hono-api-reference` installed.

| Template | For |
| --- | --- |
| `templates/hono/app.ts` | The app factory: middleware order, route modules, error handlers, `AppType` |
| `templates/hono/app.test.ts` | Error shape, 404, 405, secure headers, CORS, body limit, time budget, config |
| `templates/hono/error-body.ts`, `templates/hono/error-body.test.ts` | The error shape and the one mapping from schema issues to its details; without imports, for any server |
| `templates/hono/errors.ts` | `ApiError`, `onError`, `notFound`, the `validate()` helper |
| `templates/hono/subject-routes.ts`, `templates/hono/subject-routes.test.ts` | A route module with validation of every input, and its tests through `testClient` |
| `templates/hono/auth.ts` | Bearer JWT middleware that sets a typed user |
| `templates/hono/config.ts` | The settings, parsed once with a schema |
| `templates/hono/deadline.ts` | A time budget that also cancels the work |
| `templates/hono/realtime-routes.ts`, `templates/hono/realtime-routes.test.ts` | Server-sent events and a WebSocket, tested through a real server |
| `templates/hono/server.ts` | `Bun.serve` with the WebSocket handler and a graceful shutdown |
| `templates/hono/client.ts` | The typed RPC client with the error shape on every route |
| `templates/hono/openapi.ts`, `templates/hono/openapi.test.ts` | The OpenAPI document and reference page from the same schemas |

Scripts (run with `bun <skill>/scripts/hono/<name>.ts`; each prints its
usage with `--help`; exit 2 means an input error):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/hono/hono-audit.ts` | Scans the source for breaks of the rules of this topic and for Hono 4 APIs removed in 5 | 0 no error, 1 errors (or any finding with `--strict`) |
| `scripts/hono/app-probe.ts` | Imports the app and sends requests that check the error shape, 404, 405, secure headers, CORS and refusals of bad input | 0 all checks pass, 1 a check failed |

Asset: `assets/hono/audit-rules.json` is the rule list that
`hono-audit.ts` reads.

## Limits to state honestly

1. A fact here holds for the versions above on Linux. Other runtimes are
   described from the documentation and were not run, except where
   [serving-on-bun.md](serving-on-bun.md) says so.
2. `defineHandler()` and `composeHandlers()` are marked experimental in
   Hono 5.0; their API may change in a minor release.
3. The audit script reads text with patterns. It finds likely breaks, not
   all of them, and a finding is a question to answer, not a verdict.
