# Serving on Bun: configuration, time budgets, shutdown, static files

Read this when starting the server, reading configuration, giving requests
a time budget, stopping the server, serving files, reading the client
address, or moving an app between runtimes. Facts checked on Hono 5.0.5,
`@hono/bun` 1.0.3 and Bun 1.5.0. `Bun.serve` itself is the topic `bun`;
this file covers how a Hono app meets it.

## Contents

- The entry point
- What `c.env` is on Bun
- Configuration
- Time budgets and cancellation
- Bun's own limits
- Graceful shutdown
- Static files
- Client address
- Differences between runtimes that bite
- Errors and fixes

## The entry point

`src/server.ts` builds the app and calls `Bun.serve`; nothing else does.
Template: `templates/hono/server.ts`.

```ts
const server = Bun.serve({
  port: config.PORT,
  hostname: config.HOST,
  fetch: app.fetch,
  websocket,                       // from @hono/bun, once any route upgrades
  idleTimeout: idleSecondsFor(config.REQUEST_TIMEOUT_MS),
  maxRequestBodySize: Math.max(128 * 1024 * 1024, config.BODY_LIMIT + 1),
});
```

1. **Pass `app.fetch` itself.** Bun calls it with the request and the
   server, and Hono puts the server on `c.env`. A wrapper such as
   `fetch: (req) => app.fetch(req)` drops the server, and then
   `getConnInfo`, `getBunServer` and `upgradeWebSocket` fail.
2. **An entry file either calls `Bun.serve` or default-exports, never
   both.** Bun serves a default export that has a `fetch` method on its
   own (on `PORT`, else 3000). With both, two servers start (checked).
   The documentation's `export default app` form is fine for a hello
   world; an API needs the explicit call for shutdown and limits.
3. **The app module does not start anything.** `createApp()` is imported
   by tests, the CLI and the server; only `server.ts` listens, guarded by
   `import.meta.main`.
4. Run in development with `bun --hot src/server.ts`; how Bun reloads is
   the topic `bun`.

## What `c.env` is on Bun

On Bun `c.env` is the `Bun.Server` object (checked: it has `upgrade`).
It is not the environment.

1. **Do not declare settings as `Bindings`.** The type would claim keys
   that are not there.
2. **Do not read settings with `env(c)` from `hono/adapter`.** On Bun it
   returns `process.env` (checked), untyped and unchecked, read on every
   request. A missing variable then fails the first request that needs
   it, not the start.
3. `getBunServer(c)` from `@hono/bun` returns the server with its type,
   for the rare call that needs it.

## Configuration

Parse the environment once, at startup, with a schema, and pass the typed
result into `createApp()`. Template: `templates/hono/config.ts`.

1. `readConfig(source)` takes the source as an argument, so tests pass
   their own values and never touch `process.env`.
2. A bad configuration fails the start with every bad variable named and
   no value printed (a secret in a log is a leak).
3. A secret has a minimum length in the schema (`JWT_SECRET:
   z.string().min(32)`), so a placeholder does not reach production.

How Bun loads `.env` files is the topic `bun`.

## Time budgets and cancellation

A budget has two jobs: answer the client in time, and stop the work.

1. **`timeout()` from `hono/timeout` does only the first.** It throws
   `HTTPException(504)` when the time is up; the handler keeps running,
   and its queries, calls and writes finish after the client got the
   error (checked: the handler completed 100 ms after the 504).
2. **Default: the `deadline()` middleware of
   `templates/hono/deadline.ts`.** It puts one `AbortSignal` on
   `c.var.signal` that fires when the budget runs out or the client
   disconnects, answers 504 through `onError`, and every handler passes
   `c.var.signal` to each call that accepts one (`fetch(url, { signal })`,
   a database query, a store method).
3. **`c.req.raw.signal` fires when the client disconnects** from a real
   server (checked on Bun 1.5.0), also for a non-streaming handler. Under
   `app.request()` it never fires; tests drive the budget instead.
4. **An abort is not a bug.** It arrives as a `DOMException` named
   `TimeoutError` or `AbortError`; `onError` answers 504 without logging a
   stack (`templates/hono/errors.ts`).
5. **Not on streams.** A stream ends when the client leaves or the server
   stops; give it its own limit inside the callback
   ([streaming-and-websockets.md](streaming-and-websockets.md)). The
   documentation of `timeout()` says the same.

## Bun's own limits

Bun applies two limits before or around Hono. Each one fails without the
error shape, so the app's own limit must act first.

| Bun option | Default | What happens | Rule |
| --- | --- | --- | --- |
| `idleTimeout` (seconds) | 10, maximum 255 | A connection with no bytes for that long is closed; a handler that works silently for longer ends in `ECONNRESET` at the client, not 504 (checked with a 12 s handler) | Set it a few seconds above the request budget |
| `maxRequestBodySize` (bytes) | 128 MiB | Bun answers 413 itself before the handler runs | Keep it above the app's `bodyLimit()` |

1. **The budget must be shorter than `idleTimeout`.** With the default
   10 s and a 10 s budget the two race and the client sees either a 504
   or a reset. `templates/hono/server.ts` derives `idleTimeout` from the
   budget.
2. For one long request, `getBunServer(c)?.timeout(c.req.raw, seconds)`
   changes the idle timeout of that request only; `0` turns it off
   (checked). Prefer it to a large global value.
3. A server-sent event stream that writes nothing for longer than
   `idleTimeout` is cut (checked). It sends a comment line as a heartbeat.

## Graceful shutdown

Bun stops nothing gracefully by itself (checked on Bun 1.5.0):

1. **`server.stop()` waits for every open request,** an open event stream
   included: with one open stream it was still waiting after 3 s.
2. **`server.stop()` leaves WebSockets open;** `server.stop(true)` closes
   them with code 1001 and cuts every open request.

So the shutdown of `templates/hono/server.ts` has three steps:

```ts
stopping.abort();                                       // streams see it and end
await Promise.race([server.stop(), Bun.sleep(graceMs)]); // drain in-flight requests
await server.stop(true);                                // cut what is left
```

The `stopping` signal is passed into `createApp()` and from there to the
stream routes, so an event loop ends on its own. Register the handlers
with `process.once("SIGTERM", ...)` and `process.once("SIGINT", ...)`,
exit with 0 after the drain. Work that goes on after an answer (a mail that was
handed over) is not an open request: wait for it too, within the same
deadline, before the database is closed (`main.ts` of the topic
`observability`). Keep the grace period below the time
the process manager waits before it kills (often 10 to 30 s).

## Static files

`serveStatic` from `@hono/bun` (it moved out of `hono` in version 5).

```ts
app.use("/assets/*", serveStatic({ root: "./public", rewriteRequestPath: (p) => p.replace(/^\/assets/, "") }));
```

1. **`root` is resolved against the working directory of the process,**
   not against the source file (checked: the same app served the file
   from one folder and answered 404 from another). Start the server from
   the project folder, or pass an absolute root built from
   `import.meta.dir`.
2. **A missing file calls `next()`** (checked), so the request goes on to
   later routes and to `notFound`. Register a single-page fallback last:
   `app.get("*", serveStatic({ path: "./public/index.html" }))`.
3. Encoded traversal (`/assets/%2e%2e/secret.txt`) is refused with 404
   (checked).
4. **Protected files do not belong under the served root.** The
   documentation warns that a case-insensitive file system (macOS,
   Windows) serves `/ADMIN/x` for `/admin/x`, while `app.use("/admin/*",
   auth)` does not match it. Linux was not affected in our check because
   its file system is case-sensitive; the rule holds for every platform
   the code may run on.
5. Options, read in the type definitions of Hono 5.0.5: `root`, `path`,
   `rewriteRequestPath`, `mimes`, `onFound` (set cache headers there),
   `onNotFound`, `precompressed` (per the documentation it serves a
   `.br`, `.zst` or `.gz` file next to the original by `Accept-Encoding`).
6. `secureHeaders()` sets `Cross-Origin-Resource-Policy: same-origin`,
   which stops another origin from embedding the files. Set another value
   on the static route when that is wanted ([security.md](security.md)).

A front end built by Vite and served by the same process is the topic
`bun` (HTML imports and `routes` of `Bun.serve`) and the topic `vite`.

## Client address

`getConnInfo(c)` from `@hono/bun` returns `{ remote: { address,
addressType, port } }` (checked). Behind a reverse proxy it is the
proxy's address; read a forwarded header only from a proxy that is known
to set it ([security.md](security.md)).

## Differences between runtimes that bite

Only Bun was run. The rest is read from the documentation of Hono 5 and is
named here so that code meant to move does not depend on Bun by accident.

| Subject | Bun | Elsewhere (documentation) |
| --- | --- | --- |
| `c.env` | The Bun server | Cloudflare Workers: the bindings and variables; Node with `@hono/node-server`: `{ incoming, outgoing }` |
| Configuration | `process.env`, parsed once | Workers: settings and bindings come through `c.env`, per request |
| Adapter imports | `@hono/bun` | `@hono/cloudflare-workers`, `@hono/deno`, `@hono/node-server`, and so on; `hono/<runtime>` subpaths are gone in 5 |
| WebSockets | `upgradeWebSocket` and `websocket` from `@hono/bun` | Node: `@hono/node-server` with `ws` (`@hono/node-ws` is deprecated); Workers: no `onOpen` event |
| Node version | - | Hono 5 needs Node 22.12 or newer |
| Router preset | `hono` (default) for a long-running server | `hono/quick` or `hono/tiny` where the app starts per request |

Keep `@hono/bun` imports in `server.ts` and in the route modules that
need them (WebSocket routes), so the rest of the app runs anywhere and
under the Hono CLI, which loads the app on Node
([testing.md](testing.md)).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| The client gets `ECONNRESET` on a slow request | Bun's `idleTimeout` (10 s) is shorter than the work | Budget below `idleTimeout`; set `idleTimeout` from the budget |
| The 504 arrives but the database still writes | `timeout()` does not stop the handler | `deadline()` and `c.var.signal` passed to every call |
| `c.env.DATABASE_URL` is `undefined` on Bun | `c.env` is the Bun server | Parse settings once in `config.ts` |
| Two servers, "port in use" | The entry file default-exports the app and calls `Bun.serve` | Keep only `Bun.serve` |
| `getConnInfo` throws | `fetch` wrapped in a function that drops the server | `fetch: app.fetch` |
| Shutdown hangs while a client watches events | `server.stop()` waits for the open stream | End streams on the shutdown signal; `stop(true)` after the grace period |
| Static files are 404 in production only | `root` is relative to the working directory | Start from the project folder, or an absolute root |
| A 413 without the error shape | Bun's `maxRequestBodySize` is below the app's `bodyLimit` | Keep Bun's limit above the app's |
