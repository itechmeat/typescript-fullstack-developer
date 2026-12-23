# Streams, files and cookies in `Bun.serve`

Read this when a handler of `Bun.serve` streams, serves files, or sets
cookies or CSRF tokens. The server itself is in
[http-server.md](http-server.md). Facts checked on Bun 1.5.0.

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
4. A hand-written static handler that joins a request path to a folder can be
   led out of it, also when it compares the start of the path. The check that
   holds is `templates/security/safe-path.ts` (`references/security/files.md`).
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
   works for every user). `verify` returns `false` for garbage, but throws
   a `TypeError` for a missing or empty token: test `if (!token)` first and
   answer 403.
