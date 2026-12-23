# App structure and routing

Read this when laying out a Hono app, adding a resource, moving handlers
between files, or when a route answers 404 although it is written.
Facts checked on Hono 5.0.5.

## Contents

- Default layout
- Route modules
- Mounting with `app.route`
- Handlers stay inline
- Factories: the `Env` written once
- Routing rules
- HEAD, QUERY and 405
- Moving from Hono 4 to Hono 5
- Errors and fixes

## Default layout

Follow the layout the project has. When it has none, use this one; the
templates of this topic assume it.

```
src/
  app.ts               createApp(deps): middleware, route modules, onError, notFound; AppType
  error-body.ts        the error shape, issues to details
  errors.ts            ApiError, onError, notFound, validate()
  config.ts            the settings, parsed once at startup
  auth.ts              authentication middleware
  deadline.ts          time budget and cancellation
  routes/<resource>.ts one route module per resource, with its test next to it
  server.ts            Bun.serve, shutdown
  client.ts            the typed client for the front end
```

The app is built by a function of its dependencies (`createApp(deps)`),
never at module load from globals. Tests then build it with fakes, and
nothing needs a server or the environment.

## Route modules

One resource is one function that returns a `Hono` instance with chained
routes:

```ts
export function noteRoutes(store: NoteStore, requireUser: MiddlewareHandler<AuthEnv>) {
  return new Hono()
    .get("/", validate("query", NoteListQuery), async (c) =>
      c.json({ notes: await store.list(c.req.valid("query")) }, 200),
    )
    .post("/", requireUser, validate("json", NewNote), async (c) =>
      c.json(await store.create(c.req.valid("json")), 201),
    );
}
```

1. **Chain the routes on one expression.** The type of the app grows with
   each `.get()`. `const app = new Hono(); app.get(...)` registers the
   same routes at run time but the type of `app` stays empty: the RPC
   client and `testClient` see no route (checked: a call on such a client
   is a type error).
2. **Take dependencies as arguments.** A store, a clock, the auth
   middleware come in; nothing is imported as a singleton. The test passes
   an in-memory store.
3. **Give the module no prefix of its own.** The prefix is chosen where it
   is mounted, so the same module can be mounted twice (for example under
   `/api/v1` and `/api/v2`).

Template: `templates/hono/subject-routes.ts`.

## Mounting with `app.route`

`app.route("/api/notes", noteRoutes(store, auth))` copies the routes that
the module has **at that moment** into the app.

1. **Register a sub-app's routes before mounting it.** A module mounted
   first and filled later is empty in the parent: the request is a 404
   with no error anywhere (checked). With route modules built by a
   function, this cannot happen.
2. **Middleware registered with `use()` on a module runs for every path
   under its mount prefix,** also for routes of other modules mounted later
   under that prefix (checked). Give the module a prefix of its own, or list
   the middleware in each route. Middleware for the whole API goes on the
   top-level app.
3. **Mount with a plain prefix.** Use `basePath("/api")` on an app for a
   prefix of all its routes. A `*` in the prefix of `app.route` matches a
   path segment and is easy to get wrong.
4. Chain the mounts too: `new Hono().route("/a", a).route("/b", b)`, so
   `AppType` holds every module.

## Handlers stay inline

1. **Write the handler inside the route call.** There it gets the path
   parameters, the validated input and the variables of its middleware as
   types. A "controller" method typed `(c: Context) => Response` has none
   of them, and `c.req.param("id")` becomes `string | undefined` or a cast.
2. **Keep handlers thin.** A handler reads validated input, calls a plain
   function and returns a response. The logic lives in functions that take
   typed values (`createNote(store, input, user)`), never `Context`, so it
   is tested without HTTP.
3. When a handler must live in another file, define it with
   `factory.defineHandler()` from a factory of the app's `Env` (next
   section). It types the variables; for the path parameters pass a schema,
   `factory.defineHandler({ param: Schema })((c, { param }) => ...)`, or the
   path, `factory.defineHandler<Env, "/:id">(...)`. It is experimental in 5.0.

## Factories: the `Env` written once

`createFactory<Env>()` from `hono/factory` carries one `Env` type into
`factory.createApp()`, `factory.defineMiddleware()` and
`factory.defineHandler()`. Its `initApp` option registers middleware on
every app the factory creates (checked).

```ts
const factory = createFactory<{ Variables: { db: Db } }>({
  initApp: (app) => app.use(async (c, next) => { c.set("db", db); await next(); }),
});
const app = factory.createApp(); // c.var.db is typed and set
```

Use a factory when several route modules share variables. In Hono 5
`createMiddleware()` and `factory.createHandlers()` are deprecated:
`defineMiddleware()` and `defineHandler()` from `hono/handler` replace them.

## Routing rules

1. **Registration order decides.** Handlers and middleware run in the
   order they were registered; the first handler that returns ends the
   request. A catch-all `app.get("*", ...)` registered first hides every
   route after it. Put fallbacks last.
2. **Strict mode is on.** `/hello` and `/hello/` are different routes;
   `GET /hello/` on a route `/hello` is 404 (checked). Pass
   `new Hono({ strict: false })` only when both spellings must work, or
   redirect with `trimTrailingSlash()` from `hono/trailing-slash`.
3. **Optional parameter:** `/files/:name?` matches `/files` and
   `/files/a`; the parameter is `undefined` in the first case.
4. **Pattern parameter:** `/post/:date{[0-9]+}` refuses `/post/abc` with
   404 (checked). A pattern narrows the route; it does not replace the
   validator, which still parses the value.
5. **Wildcards (changed in 5):** a `*` at the end of a segment matches
   anything, also nothing; a `*` in the middle of a segment (`/x*y`) is a
   literal (checked: `/xay` is 404). An optional parameter right after a
   wildcard (`/files/*/:name?`) is no longer supported.
6. The default `hono` preset (SmartRouter over RegExpRouter and
   TrieRouter) suits a long-running Bun server. `hono/quick` and
   `hono/tiny` are for runtimes that start the app per request.

## HEAD, QUERY and 405

1. **HEAD is answered by the GET route,** with the same headers and no
   body. There is no `app.head()`, and a handler registered with
   `app.on("HEAD", ...)` is never called (checked). The handler does run,
   so it must have no effect that a `GET` may not have. For a route that
   streams, use Hono 5.0.5 or newer: see
   [streaming-and-websockets.md](streaming-and-websockets.md).
2. **`app.query()` registers the HTTP QUERY method** (new in 5), and the
   default `allowMethods` of `cors()` includes `QUERY`.
3. **A known path with an unknown method is 404 by default** (checked).
   The `methodNotAllowed({ app })` middleware from
   `hono/method-not-allowed` turns it into 405 with an `Allow` header; see
   [errors.md](errors.md).

## Moving from Hono 4 to Hono 5

`scripts/hono/hono-audit.ts` finds most of these.

| Hono 4 | Hono 5 |
| --- | --- |
| `import { serveStatic } from "hono/bun"` | `@hono/bun` (the subpath is gone; the same for every runtime) |
| CommonJS build | ESM only; `moduleResolution` `bundler`, `node16` or `nodenext` |
| `app.mount(path, handler)` | `app.all("/path/*", mount(handler))` from `hono/mount` |
| `app.fire()` | `fire(app)` from `@hono/service-worker` |
| `c.req.routePath`, `c.req.matchedRoutes` | `routePath(c)`, `matchedRoutes(c)` from `hono/route` |
| `createMiddleware`, `factory.createHandlers` | `defineMiddleware`, `defineHandler` from `hono/handler` (old names deprecated) |
| `c.req.json()` is `any` | `unknown` |
| `c.req.query()` values are `string` | `string \| undefined` |
| `c.json(undefined)` returns an empty body | throws `TypeError` (a 500) |
| A thrown string escapes `app.fetch` | goes to `onError`, wrapped in an `Error` with the value as `cause` |
| Signed cookies signed the value | sign the name too: every v4 signed cookie fails to verify once |

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A route answers 404 although it exists | The sub-app was mounted before its routes were added, or a catch-all was registered first | Build modules with a function; put fallbacks last |
| The RPC client or `testClient` has no routes | Routes were added in separate statements | Chain them in one expression |
| `c.req.param("id")` is `string \| undefined` in a handler | The handler is typed with a bare `Context` | Write it inline, or use `factory.defineHandler()` with a `param` schema or the path as a type argument |
| `Cannot find package 'hono'` importing `hono/bun` | The adapter moved in Hono 5 | Install `@hono/bun` and import from it |
| `GET /path/` is 404 | Strict mode | Register the path without the slash and redirect, or `strict: false` |
