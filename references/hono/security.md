# Security middleware

Read this when an API is exposed to browsers or the network: security
headers, CORS, CSRF, body limits, authentication, JWT, cookies, IP rules.
Facts checked on Hono 5.0.5. Every default below was observed, not taken
from memory.

## Contents

- The rule: defaults are not a policy
- Secure headers
- CORS
- CSRF
- Body limits
- Authentication
- JWT
- Cookies
- Client address and IP rules
- What Hono does not provide
- Errors and fixes

## The rule: defaults are not a policy

`cors()` allows every origin, `setCookie()` sets only `Path=/`, `jwt()`
accepts a token without `exp`, `csrf()` checks only form content types.
Each default is safe for one case and wrong for another. Pass the options
every time, and test the refusal ([testing.md](testing.md)).

## Secure headers

`app.use(secureHeaders())` from `hono/secure-headers`, registered before
the routes. Defaults (checked): `Strict-Transport-Security: max-age=15552000;
includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-Frame-Options:
SAMEORIGIN`, `Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy`
and `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster`,
`X-DNS-Prefetch-Control: off`, `X-Download-Options: noopen`,
`X-Permitted-Cross-Domain-Policies: none`, `X-XSS-Protection: 0`, and
`X-Powered-By` removed.

1. **No Content-Security-Policy by default.** An app that serves HTML sets
   `contentSecurityPolicy`; `NONCE` in `scriptSrc` gives a per-request
   nonce in `c.var.secureHeadersNonce`.
2. **It sets its headers after the handler and replaces the handler's
   own** unless `overwrite: false` is passed.
3. The headers reach 404 and 500 responses too (checked).
4. `Cross-Origin-Resource-Policy: same-origin` blocks another origin from
   embedding a response (an image, a file). A route that serves embeddable
   bytes needs its own `secureHeaders({ crossOriginResourcePolicy:
   "cross-origin" })`, and the app-wide one `overwrite: false`: it runs last
   and otherwise writes its value over that of the route (checked).

## CORS

`cors()` from `hono/cors`, on the API prefix, before any auth middleware
(a preflight carries no credentials; checked: auth first turns it into
401).

```ts
app.use(
  "/api/*",
  cors({
    origin: config.CORS_ORIGINS, // a list, never "*" with credentials
    credentials: true,
    allowHeaders: ["Content-Type", "Authorization"],
    exposeHeaders: ["Location", "X-Request-Id"],
    maxAge: 600,
  }),
);
```

1. **The default origin is `*`.** With `credentials: true` and no `origin`
   it sends `*` together with `Allow-Credentials: true` (checked), which
   browsers reject and which says the API trusts every site. Always pass
   the list of origins.
2. **CORS does not block a request.** For a foreign origin the handler
   still runs and answers; only the `Access-Control-Allow-Origin` header
   is missing, so the browser hides the response (checked). Authorization
   is the job of auth, not of CORS.
3. A function origin must return the origin only after an exact match; a
   suffix test such as `endsWith("example.com")` also accepts
   `evil-example.com`.
4. The default `allowMethods` is `GET, HEAD, PUT, POST, DELETE, PATCH,
   QUERY`; the default `allowHeaders` is empty, and then the preflight allows
   every header the browser asks for (checked). List them to restrict them, with
   `X-Expected-User` and `Idempotency-Key` for the outbox of the topic `pwa`.

## CSRF

`csrf()` from `hono/csrf` refuses (403) an unsafe request with a form
content type (`application/x-www-form-urlencoded`, `multipart/form-data`,
`text/plain`) unless `Sec-Fetch-Site` is allowed (default `same-origin`)
or `Origin` is allowed (default: the request's own origin).

The topic `auth` owns the protection of a session in a cookie:
[../auth/csrf-and-cors.md](../auth/csrf-and-cors.md). Its check of the
`Origin` covers every unsafe request, and `csrf()` does not replace it. A
request to open CORS for a front end is not a request for this protection:
when it is missing, say so in the report, because a new 403 on writes also
stops clients that send no `Origin`. What to know about the middleware:

1. An API authenticated by a bearer token in a header needs neither: a
   browser does not attach that header by itself.
2. **A request with no `Content-Type` counts as `text/plain`** (read in
   the source). A bodyless `POST` or `DELETE` from a server-side client,
   `curl` or a test that sends neither `Origin` nor `Sec-Fetch-Site` is
   refused (checked: 403).
3. A JSON request is not checked (checked: a cross-origin JSON `POST`
   passes).

## Body limits

`bodyLimit({ maxSize })` from `hono/body-limit` answers 413 by throwing
`HTTPException(413)`, so `onError` gives it the error shape. It checks
`Content-Length` first and also counts a chunked body as it streams
(checked: both are 413).

1. Put it before every validator and handler that reads the body.
2. Bun refuses bodies above its own `maxRequestBodySize` (128 MiB by
   default) before Hono runs, without the error shape. Keep Bun's limit
   above the app's ([serving-on-bun.md](serving-on-bun.md)).
3. Set a small limit on the API and a larger one only on upload routes.

## Authentication

1. **A session cookie for our own front end, a bearer token for scripts
   and other servers.** Accounts, sessions and the check of the origin that
   a cookie needs are the subject of the topic `auth`. A bearer token goes
   into the `Authorization` header, never into the query string: there it
   lands in logs and in the browser history.
2. `bearerAuth({ token })` from `hono/bearer-auth` compares against fixed
   tokens; `verifyToken: (token, c) => boolean` checks them yourself. It
   answers 401 with `WWW-Authenticate` and 400 for a malformed header.
3. **Put the user on the context with a typed middleware**
   (`templates/hono/auth.ts`), and protect routes by listing the
   middleware in the route, before the validators.
4. **Authorization is per record.** A user who may not see a record gets
   404, not 403, so ids do not reveal what exists.

## JWT

`jwt({ secret, alg })` from `hono/jwt` verifies a bearer token (or a
cookie with `cookie: "name"`) and puts the payload on
`c.var.jwtPayload`.

1. **`alg` is required** (checked: it throws without it). Never take the
   algorithm from the token.
2. **A token without `exp` is accepted and never expires** (checked).
   `exp`, `nbf` and `iat` are checked only when present. Require `exp` by
   parsing the payload with a schema after verification, as
   `templates/hono/auth.ts` does with `verify()`.
3. **Pass `verification: { iss, aud }`**: without them any token signed
   with the key passes, also one issued for another service.
4. Tokens issued with `sign(payload, secret)` use HS256 by default. An
   HS256 secret is at least 32 random bytes and comes from configuration.
5. `verify(token, key, { alg, iss, aud })` is the function form, for code
   outside a middleware. Its third argument takes an algorithm or an
   options object.
6. For keys published by an identity provider use `jwk({ jwks_uri, alg:
   ["RS256"] })` from `hono/jwk`; it refuses symmetric algorithms.

## Cookies

`setCookie(c, name, value, options)` from `hono/cookie`.

1. **The default is only `Path=/`** (checked): no `HttpOnly`, no `Secure`,
   no `SameSite`. A session cookie gets `httpOnly: true, secure: true,
   sameSite: "Lax"` (or `"Strict"`), a `maxAge`, and a `__Host-` prefix.
2. `prefix: "host"` writes `__Host-<name>` and adds `Secure` and `Path=/`
   (checked). Setting a `__Host-` or `__Secure-` name without `secure`
   throws, which ends the request as a 500 (checked).
3. **Signed cookies** (`setSignedCookie`, `getSignedCookie`) prove the
   value was set by the server; they do not hide it. Since Hono 5 the
   signature covers the cookie name (checked: a value copied to another
   name reads as `false`), so every cookie signed by Hono 4 fails once
   after the upgrade and must be set again.
4. `getSignedCookie` returns `false` for a bad signature and `undefined`
   for a missing or unsigned cookie; treat both as absent.
5. `maxAge` above 400 days throws.

## Client address and IP rules

`getConnInfo(c)` from `@hono/bun` gives `remote.address` on Bun (checked),
but not after `bodyLimit()` has read a chunked body: register `ipRestriction`
and a rate limit by address above it ([serving-on-bun.md](serving-on-bun.md)).
Behind a reverse proxy it is the proxy's address. Read the forwarded
header only when the proxy is known to set it, and only from that proxy.

`ipRestriction(getConnInfo, { allowList, denyList })` from
`hono/ip-restriction` answers 403 for a refused address; rules accept
single addresses, CIDR ranges and `*`.

## What Hono does not provide

1. **Rate limiting.** There is no built-in middleware. Use a store shared
   by every instance of the app; an in-memory counter limits each instance
   separately.
2. **Sessions.** The topic `auth` has them, in the database of the project.
   Never put user data in an unsigned cookie.
3. **Static files under a protected path.** On a case-insensitive file
   system `/ADMIN/secret.txt` reaches the same file as `/admin/...` while
   `app.use("/admin/*", auth)` does not match it. Keep protected files out
   of the served folder.

4. **A guard for requests that the server sends** to an address from a user:
   `references/security/requests-to-given-addresses.md`. File names from a
   parameter: `references/security/files.md`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Browser: "credentials flag is true but Access-Control-Allow-Origin is *" | `cors({ credentials: true })` without `origin` | Pass the origin list |
| Preflight fails for `Authorization` | `allowHeaders` is set without it | List the header |
| Server-to-server `DELETE` gets 403 | `csrf()` and no `Origin` | Use `csrf()` only for cookie-authenticated form routes |
| Old tokens without `exp` still work | `jwt()` checks `exp` only when present | Require `exp` in a claims schema |
| Users logged out after the Hono 5 upgrade | Signed cookies now sign the name | Expected once; set them again |
| A cookie setter answers 500 | `__Host-` name without `secure` | `prefix: "host"` or `secure: true` |
