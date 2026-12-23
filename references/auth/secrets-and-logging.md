# Secrets, settings and the log

Read this when setting up the environment of an API with authentication,
changing a secret, or deciding what goes into the log. Behaviour was run on
Better Auth 1.7.32.

## Contents

- The settings
- The secret
- Changing the secret
- What to log
- What never to log
- The log of the library
- Reading the log
- After a leak

## The settings

`auth-config.ts` parses them once at startup and refuses to start when one
is wrong. It names the variable and never prints the value.

| Variable | Meaning |
| --- | --- |
| `AUTH_URL` | The origin in the address bar. Cookies, mails, passkeys and the origin check follow from it |
| `AUTH_SECRETS` | `<version>:<secret>`, the newest first, separated by commas |
| `AUTH_TRUSTED_ORIGINS` | Other origins whose pages may send the cookie. Usually empty |
| `PASSKEY_RP_ID` | The domain of the passkeys |

1. `AUTH_URL` is never taken from the `Host` header. Whoever writes that
   header would choose the host in the reset mail.
2. http is refused except for localhost.
3. None of them has the prefix that makes Vite put a variable into the
   bundle.
4. In production the values come from the secret store of the platform, not
   from a file in the repository.

## The secret

It signs the session cookies and encrypts what must be read again: the
secrets of the second factor and, when switched on, the tokens of providers.

1. At least 32 random bytes: `openssl rand -base64 32`. One per environment.
2. Without a secret the library refuses to start in production. In
   development it starts with a public default (checked), so a server that
   runs without `NODE_ENV=production` accepts cookies anybody can sign. The
   schema of the settings refuses a missing one everywhere.

## Changing the secret

With `AUTH_SECRETS=2:<new>,1:<old>` (checked):

| What | After the change |
| --- | --- |
| Session cookies signed with the old secret | **Refused: everybody is signed out** |
| Data encrypted with the old secret | Still readable |
| New cookies and data | Use version 2 |

So a planned change signs out all users: tell them, or do it at a quiet
time. Keep the old version as long as data encrypted with it exists. If it
is dropped, users of an authenticator app cannot sign in with it any more.

## What to log

Events, as data, one line each: what, who, when, from where, with which
result.

| Event | Why |
| --- | --- |
| Sign-in failed, with the code | Guessing shows as a curve |
| Session created and ended | "Was somebody in my account?" With a second factor the right password alone writes both at once: nobody was in |
| Account created, address verified | The start of the story of an account |
| Password reset, factor added or removed | Steps of a takeover |
| Sign-up for an address that exists | Somebody collects addresses |
| A mail that failed | Users who cannot get in and do not say so |
| 403 of the policy | A bug on the page, or somebody trying ids |

`auth-events.ts` has the type, and the hooks in `auth.ts` send the events of
sessions, accounts and resets as `auth.event`. A mail that fails is
`auth.mail_failed`, an error with its cause: without the cause nobody can tell
a wrong key from a mail service that is down. Add the factor and the 403
where the project handles them.

`createAuth` takes the log as a parameter. With the topic `observability` it
is the `Log` of the server:
`createAuth({ config, db, mail, log })`. Without it, `log: console` fits
the same type. `console` redacts nothing, and the error of a mail service can
name the recipient, so a server for real users needs the first one.

## What never to log

Passwords, also wrong ones: they are right for another site or differ by one
letter. Session tokens, cookies, the `Authorization` header, one-time codes,
backup codes, links from mails, `totpURI`, tokens of providers, the secret.
Not the address of the user either: the user id finds it.

**The type is the rule.** `AuthEvent` has no field for any of them, so a
line that would log one does not compile. A filter that removes "password"
from objects misses the next name.

1. No request bodies and no full headers in the log, also not on an error.
2. Links with a token are addresses, and the access log of a proxy stores
   addresses. This is why a reset token works once and ends after an hour.
3. When one session must be followed through the log, use the id of its row,
   never the token.

## The log of the library

It writes to the console by itself, for example `Invalid password` for a
wrong one. A failed callback of a provider writes the received `state` with a
stack (checked). `libraryLogger` in `auth-events.ts` is the option `logger`
that sends these lines through the same log as `auth.library`: the message,
and a thrown error if there is one. Every other argument is dropped. The error
itself can hold the `state` in `details`, and `console` prints it: a log for real
users writes only type, message and stack. `onAPIError: { throw: true }` keeps the
router of the library from printing refusals and unexpected errors past that log;
the latter reach `onError` of the application (checked). A line without a thrown
error is a warning, because the library also calls a wrong password an error.

## Reading the log

A log nobody looks at protects nobody. Three alarms are enough to begin:
failed sign-ins far above the usual number, many accounts tried from one
network, a reset followed by a new factor.

## After a leak

1. **The secret:** a new one at once, without the old version. All sessions
   end. Data encrypted with the old one must be made anew: in the same step delete
   the rows of `two_factor` and set `two_factor_enabled` to false. Otherwise the
   sign-in asks for a code that nobody can check, and these users are locked out
   (checked). They set up the authenticator app again.
2. **The database:** end all sessions, ask for new passwords, tell the
   users. The table holds the raw session tokens. Without the secret they are
   no valid cookies, but a server with the plain `bearer()` plugin accepts
   them.
3. **The log:** if it held no token and no link, there is nothing to end.
