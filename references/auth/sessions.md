# Sessions and the session cookie

Read this when deciding between a cookie and a token, setting a cookie,
choosing how long a session lives, or ending sessions. Facts about Better
Auth were run on 1.7.32 unless a line says "read".

## Contents

- Cookie or token
- What never goes into web storage
- The attributes of the cookie
- The `__Host-` prefix with Better Auth
- Lifetime
- Rotation
- Revocation
- The cookie cache
- The token is in the response bodies

## Cookie or token

Ask in this order and stop at the first yes.

1. **A browser page of our own calls our own API?** Session cookie. The
   browser stores it where no script can read it, sends it by itself, and
   the server ends it by deleting a row.
2. **A script, a server or a command line calls the API?** An API key or a
   client credential in the `Authorization` header, stored as a hash, with
   its own rights and an end date.
3. **A native app without a cookie jar?** The plugin `bearer({
   requireSignature: true })`, with the token in the key store of the
   operating system.
4. **Another service must check who the user is without asking us?** A
   signed token that lives for minutes, made by the server for that
   service. The browser session stays a cookie.

A JWT as the session of a web page is the wrong default. It cannot be ended
before it expires, so each project adds a list of refused tokens and has a
database read again, now with a second secret and a refresh token to
protect.

## What never goes into web storage

Session tokens, access tokens, refresh tokens, passwords, one-time codes and
backup codes. `localStorage` is readable by every script of the origin,
also by a compromised package, and stays after the tab is closed. A cookie
with `HttpOnly` does not stop an injected script from sending requests while
the page is open. It does stop the script from taking the session away.

The page may store a user id to know whose drafts it holds
([pwa-and-shared-devices.md](pwa-and-shared-devices.md)). An id proves
nothing.

## The attributes of the cookie

| Attribute | Value | What happens without it |
| --- | --- | --- |
| `HttpOnly` | set | Every script of the page reads the session |
| `Secure` | set | One plain http request sends the session in the open |
| `SameSite` | `Lax` | Browsers differ: Chromium assumes a weaker `Lax`, Firefox and Safari do not (read, OWASP) |
| `Path` | `/` | Required by `__Host-`. A narrower path is no protection between pages of one origin |
| `Domain` | absent | With it, every subdomain receives the session |
| `Max-Age` | the lifetime of the session | The cookie ends with the browser session |

`Strict` instead of `Lax`: a user who follows a link from a mail arrives
signed out. Use it for an administration tool that nobody links to.

## The `__Host-` prefix with Better Auth

A browser accepts a cookie named `__Host-...` only with `Secure`, `Path=/`
and without `Domain`. So no subdomain can plant a session cookie of its own.

With an https `baseURL` the library names the cookie
`__Secure-better-auth.session_token`. Asking for `__Host-` in
`cookiePrefix` or in `cookies.session_token.name` gives
`__Secure-__Host-...` (checked), a name without the protection. What works:

```ts
advanced: {
  useSecureCookies: false,          // only stops the library from adding its prefix
  cookiePrefix: "__Host-app",
  defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: "lax", path: "/" },
}
```

The first line looks like a mistake in a review, so a test must hold it:
`auth.test.ts` compares the whole cookie. On http (development on
localhost) both the prefix and `Secure` are left out; `auth-config.ts`
allows that for localhost only.

`crossSubDomainCookies` adds a `Domain`, which excludes `__Host-`. Use it
only when two subdomains must share a session and every other subdomain is
trusted as much as they are.

## Lifetime

| Option | Value | Meaning |
| --- | --- | --- |
| `session.expiresIn` | 7 days | Unused for that long: signed out |
| `session.updateAge` | 1 day | At most once a day the session is extended |
| `session.freshAge` | 1 hour | How long dangerous steps are allowed after a sign-in |

1. An extended session has a new `Set-Cookie`. When the server reads the
   session with `auth.api.getSession`, that header is only in the result of
   `returnHeaders: true` and must be passed on (checked). Otherwise the
   browser drops the cookie after seven days while the row lives on.
2. `rememberMe: false` at sign-in gives a cookie without `Max-Age` and a
   row that ends after one day (checked). Offer it as "This is a shared
   device".
3. `freshAge` guards what the library considers dangerous: with an old
   session, listing sessions and adding a passkey answer 403
   `SESSION_NOT_FRESH` (checked). Changing the password and enabling a
   second factor ask for the password instead. For your own dangerous
   routes use `requireFreshSession`.
4. For an application with high risk NIST SP 800-63B-4 names 24 hours in
   total and one hour without use at its second level (read).

## Rotation

Every sign-in makes a new token (checked), so a token planted before the
sign-in is worth nothing after it. Confirming the second factor and a change
of the password that ends the other sessions also give a new one. Do
not keep a session across a change of rights that you add yourself: end it
and let the user sign in.

## Revocation

| Event | Other sessions by default | What to do |
| --- | --- | --- |
| Sign-out | Stay | Right: it is this device. That this one has ended is checked, see below |
| Password reset | **Stay** (checked) | `revokeSessionsOnPasswordReset: true` |
| Change of password | **Stay** unless the client asks (checked) | Set by the server: `guardEndpoints` writes `revokeOtherSessions: true` into the body, whatever was sent |
| Second factor enabled | Stay (checked) | Offer "sign out everywhere" |
| User removed from an organization | Stay | Right: rights are read per request, not from the session |
| Account blocked | Stay | Delete its sessions in the same transaction |

A rule that must hold is not a field of the request. The page may send
`revokeOtherSessions`; another client leaves it out, and the thief stays.

**The answer to a sign-out.** The library catches a deletion that failed,
clears the cookie and answers 200 (checked, with a store that refuses the
deletion). The browser looks signed out, and a copy of the cookie goes on working. In
the template `guardEndpoints` ends the session itself, reads it again and
answers:

| Answer | Known | The page says |
| --- | --- | --- |
| 200 | The session is gone | The sign-in page |
| 500 `SESSION_NOT_ENDED` | The row is still there; the cookie is kept, so the user can try again | "You are still signed in. Try again." |
| 503 `SIGN_OUT_UNKNOWN`, or no answer | Nothing | "You may still be signed in. Check the connection and try again." |

Show the user a list of sessions with device and time, and a way to end
each and all.

## The cookie cache

`session.cookieCache` puts the session into a signed cookie and saves the
read. With it a session still works after its row was deleted, until the
cache expires (checked). It is off in the template. One read by a unique
key is cheap; measure before you turn it on. If it is on, use a `maxAge` of
a minute or less and `disableCookieCache` before dangerous steps.

## The token is in the response bodies

`HttpOnly` hides the cookie. The library still returns the raw session token
in the body of sign-in, `/get-session` and `/list-sessions`, the last one
for all sessions of the user (checked). Two consequences:

1. The page reads its user from an own route that returns the fields it
   shows (`/api/session` in `auth-routes.ts`).
2. The raw token has no signature and is useless as a cookie, but the
   plugin `bearer()` accepts it as it is. With `requireSignature: true` it
   is refused (checked). Without a native client leave the plugin out.
