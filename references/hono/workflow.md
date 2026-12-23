# Hono: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. The project depends on `hono` or imports from `hono/*` or `@hono/*`.
2. The task adds or changes a route, a middleware, validation, error
   handling, authentication, a typed client, streaming, WebSockets,
   OpenAPI or the way the app is served.
3. The task moves an app from Hono 4 to Hono 5.

The runtime itself (`Bun.serve` options, `bun test`, `.env` files) is the
topic `bun`. Schemas are the topic `zod`. Types and compiler options are the
topic `typescript`. This folder covers what Hono adds on top of them.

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
