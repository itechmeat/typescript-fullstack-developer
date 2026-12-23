# Context, typed variables and middleware

Read this when a handler needs a value from a middleware, when writing a
middleware, when choosing the order of middleware, or when a middleware
does not run. Facts checked on Hono 5.0.5 with TypeScript 7.1.2.

## Contents

- The context
- Typed variables
- Bindings
- Writing a middleware
- What runs, and in which order
- The default order
- Built-in middleware
- Errors and fixes

## The context

`c` lives for one request. Use `c.req` for the request, `c.var` (or
`c.get()`) for variables, the response helpers `c.json()`, `c.text()`,
`c.body()`, `c.html()`, `c.redirect()` (302 by default), and `c.header()`,
`c.status()` to set response headers and the status before returning.

1. **Name the status in `c.json(value, status)`.** Without it the type
   allows every status, and the RPC client cannot tell success from failure.
2. **`c.json()` throws on a value that is not JSON** (new in 5):
   `undefined`, a function, a symbol. The client gets a 500. Return
   `c.body(null, 204)` for an empty answer.
3. `c.req.raw` is the Web `Request`. `c.req.raw.signal` fires when a client
   on a real server disconnects (checked on Bun); under `app.request()` only
   when the test passes a `signal`.

## Typed variables

1. **Declare variables in the `Env` of the middleware that sets them.**
   `defineMiddleware<{ Variables: { user: User } }>(...)` from
   `hono/handler`. When that middleware is passed to a route
   (`app.post("/", requireUser, handler)`) or chained with `.use()`, its
   variables are typed in the handlers after it (checked: two `.use()`
   calls give both variables).
2. **Never augment `ContextVariableMap`.** The augmentation types a
   variable in every handler of the program, also where the middleware
   that sets it never ran; the value is `undefined` at run time while the
   type says it is there.
3. **Variables live for one request.** They are not a cache. Shared state
   goes into the dependencies of `createApp()`.
4. A middleware that only some routes need goes in those routes, so the
   type of the others does not claim the variable.

## Bindings

`Bindings` is the type of `c.env`. On Cloudflare Workers it holds the
environment and the bindings. **On Bun, `c.env` is the Bun server object**
(checked: Bun passes the server as the second argument of `fetch`). Do not
declare settings as `Bindings` in a Bun app: parse them once at startup
(`templates/hono/config.ts`) and pass them into `createApp()`. Tests pass
`c.env` as the third argument of `app.request(path, init, env)` only for
code that really reads `c.env`.

## Writing a middleware

```ts
export const requireUser = (options: AuthOptions) =>
  defineMiddleware<AuthEnv>(async (c, next) => {
    const user = await authenticate(c.req.header("Authorization"), options);
    if (user === undefined) throw new ApiError(401, "unauthorized", "Authentication required");
    c.set("user", user);
    await next();
  });
```

1. **A middleware is a function that returns the middleware**, so its
   options are read once when the app is built, from the dependencies,
   not from `c.env` per request.
2. **`await next()` exactly once**, or return a response without calling
   it. Code after `await next()` runs after the handler and sees `c.res`.
3. **Stop a request by throwing the API's error,** not by returning a
   hand-made response: the error then takes the one error shape. Under
   `noImplicitReturns` an early `return c.json(...)` also forces a
   `return` on the other path (`return next()`), which is easy to miss.
4. **`next()` never throws.** An error in a later middleware or handler
   is passed to `onError`, its response is set on `c.res`, and `c.error`
   holds the error (checked). A `try/catch` around `next()` catches
   nothing; read `c.error` after it instead.
5. Headers set after `await next()` reach error responses too (checked):
   a header middleware does not need its own error path.
6. To replace the response after the handler, assign `c.res = new
   Response(...)`.

## What runs, and in which order

1. **Middleware runs in registration order,** before the handler on the
   way in and in reverse order after `await next()`.
2. **A middleware runs only for routes registered after it** (checked: a
   route added before `app.use(mw)` does not get `mw`). Register global
   middleware first.
3. **`app.use("/api/*", mw)` also runs for `/api` itself**
   (run on late 4.x releases and 5.0.5).
4. `use()` of a route module covers its mount prefix, not only its own routes:
   see [app-structure.md](app-structure.md).
5. `except(path, mw)` from `hono/combine` skips a middleware for a path
   (checked: `except("/api/public/*", auth)`); `some()` runs the first
   middleware that passes, `every()` runs all of them.

## The default order

`templates/hono/app.ts` registers, in this order:

| Step | Middleware | Why here |
| --- | --- | --- |
| 1 | `requestId()` | Every later log line and error can name the request |
| 2 | `methodNotAllowed({ app })` | It turns the final 404 of everything below it into a 405 |
| 3 | `secureHeaders()` | Adds headers after the handler, to every response, errors included |
| 4 | `cors(...)` on `/api/*` | Answers preflight `OPTIONS` before auth refuses it (checked: auth before CORS turns the preflight into 401) |
| 5 | `deadline(...)` on `/api/*` | The time budget covers a slow body, auth, validation and the handler |
| 6 | `bodyLimit(...)` on `/api/*` | Refuses a large body before anything else reads it. It reads a chunked body to its end itself, so the budget starts above it (checked) |
| 7 | Route modules | Each route lists auth first, then validators, then the handler |

The request event of the topic `observability` goes between the first two:
`requestId()`, the event, `methodNotAllowed()`. A middleware sees the answer
as it is when `next()` returns, so an event below `methodNotAllowed()` logs
the 404 that the client never gets (checked).

Auth before validators: a request without a token gets 401, not a 400 that
describes the schema to an anonymous caller.

## Built-in middleware

Each is imported from its own subpath of `hono`.

| Import | Use |
| --- | --- |
| `hono/request-id` | `X-Request-Id`: reuses a valid incoming id, otherwise a UUID (checked: an id with spaces is replaced) |
| `hono/logger` | Two lines of text per request with the full path, for a terminal. In production use the request event of the topic `observability` |
| `hono/secure-headers`, `hono/cors`, `hono/csrf`, `hono/body-limit` | See [security.md](security.md) |
| `hono/jwt`, `hono/jwk`, `hono/bearer-auth`, `hono/basic-auth`, `hono/ip-restriction` | See [security.md](security.md) |
| `hono/timeout` | 504 after a time; does not stop the handler, see [serving-on-bun.md](serving-on-bun.md) |
| `hono/method-not-allowed` | 405 with `Allow`, see [errors.md](errors.md) |
| `hono/trailing-slash` | Redirects `/a/` to `/a` (or back) when the route is not found |
| `hono/etag`, `hono/compress`, `hono/cache` | Conditional responses, compression, responses stored in the Cache API (`hono/cache` does nothing on Bun, which has no `caches`: set `Cache-Control` with `c.header()`) |
| `hono/context-storage` | `getContext()` anywhere inside the request (AsyncLocalStorage; works on Bun, checked) |
| `hono/combine` | `some`, `every`, `except` |

Prefer passing values to functions over `getContext()`: a function that
reads the context from storage cannot be tested without a request.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `c.var.user` is `undefined` at run time but typed | `ContextVariableMap` augmentation, or the middleware is registered after the route | Type the variable on the middleware; register it first |
| A middleware does not run for one route | The route was registered before `app.use()` | Move `app.use()` above the routes |
| CORS preflight answers 401 | Auth is registered before `cors()` | Put `cors()` first |
| `TS7030: Not all code paths return a value` in a middleware | An early `return c.json()` with `noImplicitReturns` | Throw the API error instead, or `return next()` |
| A `try/catch` around `await next()` never catches | Hono hands errors to `onError` | Read `c.error` after `next()` |
