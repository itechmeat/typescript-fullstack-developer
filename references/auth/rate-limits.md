# Limits on guessing

Read this when an endpoint can be tried many times: sign-in, codes, reset,
invitations. Numbers and behaviour were run on Better Auth 1.7.32.

## Contents

- What is being limited
- The limiter of the library
- The address of the client
- More than one process
- Lockout
- Limits of your own routes
- What the page says
- Tests

## What is being limited

1. **Guessing one account:** many passwords for one address.
2. **Trying stolen pairs:** one attempt each for many accounts, from many
   addresses. A limit by address does little; the breach check, a long
   password and a passkey do more.
3. **Work:** each sign-in costs a password hash with 64 MiB.
4. **Mail:** each reset sends one to a stranger.

## The limiter of the library

It counts by the address of the client and the path, in a window.

| Path | Default | Template |
| --- | --- | --- |
| `/sign-in*`, `/sign-up*`, `/change-password*`, `/change-email*` | 3 in 10 seconds | Sign-in and sign-up by email: 5 in a minute |
| `/request-password-reset`, `/send-verification-email` | 3 in a minute | 3 in 5 minutes |
| `/two-factor/*` | 3 in 10 seconds, set by the plugin | The same |
| Everything else | 100 in 10 seconds | The same |

1. **It is off unless `NODE_ENV` is `production`** (checked). A server that
   is started without the variable has no limit. `rateLimit.enabled: true`
   decides it in the code.
2. It works in `auth.handler` only. `auth.api.signInEmail` in a route of
   your own is never limited: six wrong passwords in a row were all tried
   (checked).
3. Over the limit it answers 429 with `X-Retry-After` in seconds. That is
   not the standard `Retry-After`; a client that reads the standard one sees
   nothing.

## The address of the client

By default the library reads `X-Forwarded-For`, and any client can write it.
With a new value in each request the count never rises (checked). Without
the header all clients share one count, and one attacker locks everybody out.

The template turns it round. The server decides the address and writes it
into a header of its own, after it has removed that header from the request:

| Where the server stands | `clientIp` |
| --- | --- |
| Browsers connect to it | `connectionIp`, the address of the connection |
| Behind one proxy that you run | The header that this proxy **overwrites**, for example `X-Real-IP` |
| Behind a content network | The header it documents, and the server accepts connections from it only |

Behind a proxy `connectionIp` returns the address of the proxy: all users
then share one count. It is the first thing to check after a deployment:
sign in, and look at `ipAddress` of the session.

IPv6: a household has a whole /64, so the count is by network (read: 64 is
the default of the library).

## More than one process

`storage: "memory"` counts per process. With two processes the limit is
twice as high, and a restart forgets it. Use `storage: "database"` or
`"secondary-storage"` then (read, not run). The first adds a table, so
generate the schema again.

## Lockout

Locking an account after some wrong passwords stops guessing, and hands a
weapon to everybody who knows an address: ten wrong passwords and the owner
is out. So:

1. No hard lock for passwords. The limiter of the library has no count per
   account (its key is address and path).
2. When the log shows that one account is tried from many addresses, add a
   delay that grows for that account and never lasts longer than minutes.
   The other ways in, a passkey and a session that exists, keep working.
3. The code of the second factor has its own end: after 5 wrong ones the
   attempt is over and the password is asked again. After 10 in a row the codes
   of the account are refused for 15 minutes (checked).
4. A puzzle (CAPTCHA) only after a sign of attack, never on each sign-in.
5. Tell the owner about a success that looks unusual, not about each
   failure.

## Limits of your own routes

A route that sends mail, costs money or tests a secret (an invitation code,
a coupon) needs a limit too. Count by user id behind the session check, by
client address before it. The store is the same question as above: memory
for one process, a shared one for more.

## What the page says

"Too many attempts. Wait a minute and try again." The same for a right and a
wrong password. The form keeps the email. `signIn` in `session.ts` returns
`"too-many"` for it.

## Tests

1. The limiter in memory counts across all instances of the library in one
   process (checked). Tests that sign in from one address fail each other in
   an order nobody understands. `createAuthFixture` gives each fixture its
   own address.
2. The test that matters repeats a wrong password and changes
   `X-Forwarded-For` each time: `auth.test.ts` and `auth-probe.ts` do it.
