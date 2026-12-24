# Forged requests and separate origins

Read this when a cookie authenticates requests, when a route changes
something, or when the front end and the API are on different origins. Facts
about Better Auth and Hono were run on 1.7.32 and 5.0.5; facts about
browsers were read in MDN and the OWASP cheat sheet on forged requests.

## Contents

- The attack
- What SameSite covers and what it does not
- The check
- One origin: the default layout
- Two origins
- Where the library checks and where it does not
- Mistakes agents make

## The attack

The browser adds the cookie to a request, whoever wrote the page that sends
it. A foreign page that makes the browser send `POST /api/transfer` acts as
the signed-in user. The answer is hidden from that page, but the transfer
is done.

An API that is authenticated by a header (`Authorization`) does not have
this problem: no browser adds that header by itself.

## What SameSite covers and what it does not

`SameSite=Lax` keeps the cookie off requests that another *site* sends in
the background or by a form with `POST`. It does not cover:

1. **Sibling subdomains.** A site is the registrable domain.
   `blog.example.com` and `app.example.com` are the same site, so a hole in
   the blog sends requests with the cookie of the app.
2. **`GET` that changes something.** `Lax` sends the cookie when a user
   follows a link. A link that deletes is a forged request in one click.
3. **Browsers without the attribute's default.** Set it always.
4. **Injected script.** It runs on your own origin; nothing in this file
   stops it.

## The check

**Every unsafe request must carry an `Origin` that is ours. A missing one is
refused.** Browsers send `Origin` with every `POST`, `PUT`, `PATCH` and
`DELETE`, and a page cannot change it. A form that the browser submits itself sends
`Origin: null` when its page has `Referrer-Policy: no-referrer`, the default of
`secureHeaders()`: send with `fetch`, or serve that page with `same-origin`.

`requireTrustedOrigin` in `require-session.ts` is this check for all routes
under `/api`. It asks the same list as the library, so there is one place to
add an origin.

Two rules keep it complete:

1. No `GET` changes anything. Sign-out is a `POST`.
2. The check stands in front of the route groups, not in single routes. A
   new route is covered before its author thinks of it.

**Callers that are no browser** send no `Origin` and get 403: a signed webhook, a
service with a bearer token. Do not loosen the check for them. Give them their own
group, mounted before it, that never reads the session cookie and proves the caller
itself (the signature of the raw body, [../security/webhooks.md](../security/webhooks.md); the token):

```ts
app.route("/api/webhooks", webhookRoutes); // before the check: Hono runs in this order
app.use("/api/*", requireTrustedOrigin(auth));
```

A CSRF token in a form is not needed in this layout. It would have to be
stored and compared, and it proves the same thing.

`csrf()` of Hono looks only at form content types: a JSON `POST` of a
foreign origin passes it (checked in the topic `hono`). It does not replace
the check.

## One origin: the default layout

The page and the API have the same scheme, host and port. The API is under
`/api`.

1. **Production:** Hono serves the built files, or a reverse proxy sends
   `/api` to it.
2. **Development:** the proxy of Vite sends `/api` to the API. `AUTH_URL` is
   the address in the browser (`http://localhost:5173`), not the port of
   the API.

What it saves: no CORS, no preflight before each request, no list of
origins, `__Host-` works, and no browser treats the cookie as one of a
third party.

## Two origins

Only when the two cannot share a host. They must then be of one site:
`app.example.com` and `api.example.com`. With two sites, `SameSite=Lax`
keeps the cookie off the requests of the page, and with `SameSite=None`
Safari blocks it as a cookie of a third party (read). Put a proxy in front
instead.

```ts
app.use("/api/*", cors({
  origin: config.trustedOrigins,       // the exact list, never "*"
  credentials: true,
  allowHeaders: ["Content-Type", "X-Expected-User", "Idempotency-Key"],
}));
app.route("/api/auth", authHandler(auth, clientIp));
```

List every header the page sends; the last two are those of the outbox of the topic
`pwa`. With one missing the preflight is refused, and `fetch` fails as if offline.

1. `cors()` stands before the auth routes. Without it the preflight of the
   sign-in gets 404 from the handler; with it, 204 with the origin and
   `Access-Control-Allow-Credentials: true` (checked).
2. Without `cors()` a sign-in from a listed origin still succeeds on the
   server, answers 200 and sets the cookie; only the page cannot read it
   (checked). CORS is permission to read, never protection.
3. The same origin must also be in `trustedOrigins`, or the library answers
   403. One variable feeds both.
4. On the page: `createAuthClient({ baseURL: "https://api.example.com" })`.
   Its requests include credentials by default (read in its source). Your
   own `fetch` needs `credentials: "include"`.
5. The cookie stays on the host of the API. Do not set a `Domain` for the
   page: it does not need to see the cookie.

## Where the library checks and where it does not

| Request | Result (checked) |
| --- | --- |
| To `auth.handler`, with the cookie, foreign `Origin` | 403 `INVALID_ORIGIN` |
| The same without `Origin` | 403 `MISSING_OR_NULL_ORIGIN` |
| First sign-in sent by another site | 403 |
| `redirectTo` or `callbackURL` of a foreign origin | 403 |
| Any call of `auth.api.*` | No check |
| Your own routes | No check: `requireTrustedOrigin` |
| All of the above with `NODE_ENV=test` and no option | No check |

The third row matters: a forged sign-in puts the victim into the account of
the attacker, and what the victim then enters belongs to the attacker.

## Mistakes agents make

1. `trustedOrigins: ["*"]` or `disableCSRFCheck: true` to get past a 403.
2. Reflecting the `Origin` header into `Access-Control-Allow-Origin` with
   credentials. Every site may then read as the user.
3. A test of an origin with `endsWith("example.com")`: `evilexample.com`
   passes.
4. Building `baseURL` from the `Host` header. Links in mails then point to
   whatever host the attacker named.
