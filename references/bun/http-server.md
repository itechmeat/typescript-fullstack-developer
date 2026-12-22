# HTTP server: `Bun.serve`

Read this when writing an HTTP server or API with `Bun.serve`, adding
routes, handling errors, streaming, serving files, using cookies or CSRF
tokens, configuring TLS, or shutting a server down cleanly. WebSockets and
`fetch` are in [websockets-and-fetch.md](websockets-and-fetch.md); HTML
imports and the front end in [fullstack.md](fullstack.md). Facts checked
on Bun 1.5.0.

## Contents

- Options and defaults
- Development mode and production mode
- Routes
- Errors and return values
- Shutdown
- Streaming and Server-Sent Events
- Files and static folders
- Cookies and CSRF
- TLS
- What a framework adds
- Errors and fixes

## Options and defaults

| Option | Default | Note |
| --- | --- | --- |
| `port` | `BUN_PORT`, then `PORT`, then `NODE_PORT`, then 3000 | These variables beat `--port`; `0` picks a free port |
| `hostname` | All interfaces | `server.hostname` still reports `"localhost"` |
| `idleTimeout` | 10 s | 0 to 255; 0 turns it off |
| `maxRequestBodySize` | 128 MiB | Larger bodies get 413 |
| `development` | `false` unless `--hot` or `--watch` | See the next section |
| `reusePort` | `false` | Linux only; ignored on macOS and Windows |
| `unix` | none | Listen on a Unix socket instead of a port |
| `tls` | none | See TLS |

1. **Pass `port` explicitly in code**: `port: Number(process.env.PORT ??
   3000)`, and `port: 0` in tests. Read the real port from `server.port`.
2. **Bind local-only servers to `127.0.0.1`.** The default listens on
   every interface, so a dev tool or a test server is reachable from the
   network.
3. **Build URLs with `new URL("/path", server.url)`.** `server.url` ends
   in `/`, so `${server.url}/path` gives `//path`.
4. **`idleTimeout` cuts any connection that sends no byte for 10 seconds**,
   also a handler still working before it writes the response. The client
   sees `ECONNRESET` and the server logs `Bun.serve() timed out a request
   after 10 seconds`. For one slow request call `server.timeout(req, 0)`
   (or up to 255 seconds); behind a reverse proxy set `idleTimeout` above
   the proxy's keep-alive.
5. A body over `maxRequestBodySize` is refused with 413 before the handler
   runs when `Content-Length` says so; a chunked body that grows past it
   makes `req.arrayBuffer()` reject and aborts `req.signal`.
6. A second server on the same port fails with `EADDRINUSE` unless both
   set `reusePort: true` (Linux).
7. A module whose default export has a `fetch` method is started as a
   server when the file is run: `export default { fetch(req) { ... } }`.

## Development mode and production mode

**Production is the default in 1.5.** `bun --hot` and `bun --watch`
switch development on, and the `development` option wins over both.
`NODE_ENV=development` does not switch it.

| | Development | Production |
| --- | --- | --- |
| A handler throws | 500 HTML page with the stack, source and absolute paths | 500 `Something went wrong!` as plain text |
| A handler returns nothing | 200 with a welcome text | **204 with an empty body** |
| HTML imports | Bundled on request, hot reloading, source maps | Minified, cached |

1. **Never start a deployed server with `--hot`, `--watch` or
   `development: true`.** The error page publishes source code.
2. Read the mode from `server.development`; `NODE_ENV` is not set by
   `--hot`.
3. Still set `NODE_ENV=production` when deploying: it picks the `.env`
   files ([runtime.md](runtime.md)).

## Routes

```ts
Bun.serve({
  routes: {
    "/api/health": new Response("ok"),
    "/api/users/:id": { GET: (req) => Response.json({ id: req.params.id }) },
    "/api/*": () => Response.json({ error: { code: "not_found", message: "No such route" } }, { status: 404 }),
  },
  fetch: () => new Response("Not found", { status: 404 }),
});
```

1. **Precedence**: exact path, then a path with parameters, then a
   wildcard, then the global `/*`; declaration order does not matter.
   `fetch` runs only when no route matched, so a `"/*"` route makes `fetch`
   unreachable.
2. **Parameters** are percent-decoded strings in `req.params`. With a
   string-literal path, `req.params` is typed; in a separate module type the
   request as `BunRequest<"/users/:id">`.
3. **Not supported**: optional parameters (`/:id?` becomes a parameter
   named `id?`), trailing-slash tolerance (`/users/42/` does not match
   `/users/:id`), case-insensitive matching, and 405 for an unhandled
   method: a method missing from a per-method object falls to `fetch`, or
   to 404.
4. **A static `Response` route is built once** and answers every method
   with an `ETag`. A body computed from state is frozen at startup: use a
   handler function for anything that changes.
5. `false` as a route value falls through to `fetch`.
6. `server.reload({ routes, fetch, error, websocket })` swaps handlers
   without dropping connections; other options are ignored.
7. **`server.fetch(req)` skips `routes`** and calls the `fetch` handler
   directly. Test routes with a real `fetch` against `server.url`, as in
   `templates/bun/subject-routes.test.ts`.
8. Split routes into modules that export an object and spread them into
   `routes`: `routes: { ...userRoutes, ...orderRoutes }`.

## Errors and return values

1. Give every server an `error(error)` handler that maps known errors to
   statuses and returns a generic 500 for the rest:
   `templates/bun/errors.ts`. Escape any text you put into HTML with
   `Bun.escapeHTML()`.
2. An `error` handler that returns nothing or throws gives the default
   500.
3. **A handler without `return` answers 204 in production** and logs
   `Expected a Response object, but received 'undefined'`. The exception
   is after a successful `server.upgrade()`.
4. A `Bun.file()` that does not exist, returned from a handler, gives 404;
   an unreadable one gives 403.
5. Validate input at the route: parse the body, check it, return 400 with
   a message. Bun's router does no validation.

## Shutdown

1. **Bun has no graceful shutdown by default.** On SIGTERM the process
   dies at once, in-flight requests get `ECONNRESET`, and the exit code is
   143 (130 on SIGINT). Containers and systemd send SIGTERM on every
   deploy.
2. Add a handler that drains:

   ```ts
   process.on("SIGTERM", async () => {
     await server.stop();
     process.exit(0);
   });
   ```

3. `server.stop()` stops accepting, lets in-flight requests finish and
   closes idle keep-alive connections. **It leaves WebSockets open.**
   `server.stop(true)` cuts everything at once (WebSockets close with
   1001): use it in tests.
4. In a container also run with `--init` ([delivery.md](delivery.md)).

## Streaming and Server-Sent Events

1. A `Response` body may be a `ReadableStream`, an async generator
   function or any async iterable. Set `Content-Type` yourself: streamed
   bodies get none.
2. On client disconnect the generator's `finally` and the stream's
   `cancel()` run: put cleanup (`clearInterval`, unsubscribe) there.
3. **Server-Sent Events**: `Content-Type: text/event-stream`,
   `Cache-Control: no-cache`, frames `data: ...\n\n`, and
   `server.timeout(req, 0)`, or the stream is cut after about 10 quiet
   seconds. Send a comment line (`: ping\n\n`) periodically if a proxy
   also cuts idle streams.

## Files and static folders

1. `new Response(Bun.file(path))` sets the type from the extension, uses
   `sendfile` and answers range requests (206) by itself.
2. A `Bun.file()` as a route value adds `Last-Modified` and answers 304. A
   missing file there falls through to `fetch` or a `/*` route; it is 404
   only when nothing else matches.
3. **A directory route serves dotfiles**: `"/static/*": { dir: "./public" }`
   returned `.env` with status 200. Point `dir` only at a folder that holds
   public files and nothing else.
4. A hand-written static handler that joins a request path to a folder
   allows `../` traversal unless it checks the resolved path starts with
   the folder.
5. Uploads: `await req.formData()`, then `await Bun.write(dest, file)`.

## Cookies and CSRF

1. **In `routes` handlers `req.cookies` is a `CookieMap`**; `set` and
   `delete` are written back as `Set-Cookie` headers automatically. **In
   `fetch` it is `undefined`**: there use `new Bun.CookieMap(req.headers.get(
   "cookie") ?? "")` and send `map.toSetCookieHeaders()`.
2. Cookie defaults: `Path=/; SameSite=Lax`, **not** `HttpOnly` and not
   `Secure`. Set `httpOnly: true, secure: true` for session cookies.
3. `Bun.CSRF.generate(secret, { sessionId })` and `Bun.CSRF.verify(token,
   { secret, sessionId })` (default lifetime 24 hours). **Always pass a
   shared secret** (the default secret differs per process and dies on
   restart) **and the session id** (without it a token issued to one user
   works for every user). `verify` returns `false` for garbage, it does not
   throw.

## TLS

1. `tls: { key: Bun.file("key.pem"), cert: Bun.file("cert.pem") }`. The
   fields take contents, not paths: `key: "key.pem"` throws
   `ERR_OSSL_PEM_NO_START_LINE`.
2. An array of TLS objects with `serverName` serves several certificates
   (SNI). Since 1.5 a client certificate is requested only with
   `requestCert: true`.
3. Terminate TLS at a proxy in most deployments and keep the Bun server on
   plain HTTP behind it.

## What a framework adds

`Bun.serve` routes have no middleware, validation, 405 handling, optional
parameters or mounting. A framework is plugged in as `fetch: app.fetch`;
its requests then are plain `Request` objects without `req.params` or
`req.cookies`. Keep static and hot paths in `routes` and the framework in
`fetch`: routes are matched first.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ECONNRESET` after about 10 s on a slow request or SSE | `idleTimeout` | `server.timeout(req, 0)` or raise `idleTimeout` |
| Error page with source code in production | Started with `--hot`/`--watch` or `development: true` | Start with plain `bun` |
| Empty 204 responses | Handler without `return` | Return a `Response` |
| `req.cookies` is `undefined` | Used in `fetch` | Use a route, or `new Bun.CookieMap(...)` |
| `/users/42/` gives 404 | No trailing-slash matching | Add the route or redirect |
| No 405 for a wrong method | Not implemented | Return 405 from `fetch` |
| `fetch` handler never runs | A `"/*"` route matches first | Remove `"/*"` or drop `fetch` |
| Deploys drop requests | No SIGTERM handler | Drain with `server.stop()` |
| `ERR_OSSL_PEM_NO_START_LINE` | Path given instead of contents | `Bun.file(path)` |
| `.env` served from a static route | Directory route serves dotfiles | Serve a folder with public files only |
| `EADDRINUSE` with two processes | No `reusePort` | `reusePort: true` on both (Linux) |
| Port differs from `--port` | `PORT` set in the environment | Pass `port` in code |
