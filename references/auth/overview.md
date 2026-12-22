# Authentication and authorization

Read this first when a task touches sign-up, sign-in, sign-out, a session,
a cookie that identifies a user, a role, a tenant, or a check of who may do
what. It has the defaults, the rules that always hold, the order of the
work and the list of the other files.

Checked on 2026-12-21 against Better Auth 1.7.31 (with
`@better-auth/passkey`, `@better-auth/drizzle-adapter` and the command
`auth` of the same version), Hono 5.0.5, Drizzle ORM 0.45.4, TanStack
Router 1.171.0, TanStack Query 5.108.9, React 19.3.1, Playwright 1.66.1,
Bun 1.5.0 and TypeScript 7.1.2. "Checked" in this topic means run against
these versions. What was only read in documentation says so.

## Contents

- When this topic applies
- Defaults
- Rules that always hold
- Workflow
- Vocabulary
- Which file to read
- Tools of this topic
- Mistakes agents make
- Limits

## When this topic applies

It applies to an application of its own users: a React front end, an API
with Hono on Bun, a database, perhaps installed as a PWA. How a private
page is guarded in the router, how a table is migrated and how a service
worker caches belong to the topics `routing`, `database` and `pwa`. This
topic says what those parts must do about the user.

Two questions are kept apart in every file:

1. **Authentication:** who sends this request? One place answers it.
2. **Authorization:** may this user do this to this record? Every route
   asks it, and one policy answers it.

## Defaults

| Decision | Default | Instead only when |
| --- | --- | --- |
| Who issues sessions | Better Auth inside the API, on the project's database | The organization already runs an identity provider: sign in through it, keep the session cookie |
| What the browser holds | A random session token in a `__Host-` cookie with `HttpOnly`, `Secure`, `SameSite=Lax` | Never a token that a script can read |
| Where the session lives | A row in the database, read on every request | A measured cost: a short cookie cache, and its price is written down |
| Origins | Front end and API on one origin | They cannot share a host: two origins of one site, with CORS |
| Factor | Passkey, with a password as the second way in | Accounts with power over others: a second factor is required |
| Password rules | 15 characters or more, breach check, no character classes, no expiry | 8 or more when a second factor is always asked |
| Password hash | argon2id of Bun | Existing hashes of the library: verify the old, write the new |
| Accounts of one address | Linked only when both sides verified it (library default) | Never through `trustedProviders` |
| Rights | One pure function `can(actor, action, target)` | Never a role check in a component or a query alone |
| Tenant | In the address and in every `WHERE` | Never the active organization of the session |
| Tests | The real application with a signed-in fixture; one journey in a browser | Never a mocked session |

## Rules that always hold

1. **The server decides at the point of access.** A hidden button and a
   guarded page protect nothing: the code runs on the device of the
   attacker.
2. **No token where a script can read it.** Not in `localStorage`, not in
   `sessionStorage`, not in a cookie without `HttpOnly`. One injected
   script would copy a session that works from anywhere.
3. **`SameSite` is not the CSRF protection.** Every route that changes
   something checks the `Origin`. A page on a sibling subdomain is the
   same site.
4. **`auth.api.*` checks nothing.** It skips the origin check and the rate
   limit (checked). Requests of a browser go through `auth.handler`.
5. **Do not reveal who has an account.** Sign-in, sign-up and reset answer
   the same for a known and an unknown address. The truth goes to the
   mailbox of the owner.
6. **A new password ends the old sessions, by order of the server.** By
   default the library keeps them unless the client asks otherwise, and the
   thief stays signed in (checked).
7. **Refuse what no rule allows.** No membership, an unknown role, a
   forgotten action: refused.
8. **A policy has a law.** For every generated pair of a user and a record
   of another tenant the answer is no, and the law is seen to fail on a
   seeded fault.
9. **Sign-out removes the user from the device:** the session on the
   server, the query cache, stored drafts, queues, caches and the push
   subscription.
10. **Evidence is about the session, not about the account.** A dangerous
    action asks how this session was made. That the account has a second
    factor says nothing about who holds the cookie.
11. **A stored write goes out only as its owner.** The sender checks it, and the
    server refuses it.
12. **No password, token, cookie, link or address of a user in a log.**

## Workflow

```text
- [ ] 1. Decide the layout: one origin, or two of one site (sessions.md, csrf-and-cors.md)
- [ ] 2. Copy templates/auth/server; set the SUBJECT parts of auth.ts and policy.ts
- [ ] 3. Generate the tables, then the migration (server-setup.md)
- [ ] 4. Write the policy and its laws before the routes (authorization.md)
- [ ] 5. Mount auth, session check, routes; every route names its action
- [ ] 6. Run auth-audit.ts over the root of the workspace, exit 0
- [ ] 7. Run auth-probe.ts on the app of the tests, exit 0
- [ ] 8. Copy templates/auth/web; the guard stays the one of the topic routing
- [ ] 9. Register the deletion of everything the browser stores for a user
- [ ] 10. Run the one journey: in, out and in again
```

For a change in a project that already has authentication, start at step 6:
the two scripts show what is missing.

Before the first release, answer each of these. The answers are spread over the
files of this topic:

```text
- [ ] How does a session prove the strength a dangerous action needs? (passkeys-and-two-factor.md, "Evidence about this session")
- [ ] Which events end other sessions, and who enforces it? (sessions.md, "Revocation")
- [ ] What does the page say when the sign-out failed or nobody knows? (sessions.md, "Revocation")
- [ ] What happens to private answers when the user changes, in every tab? (react-client.md, "When the user changes")
- [ ] What happens to stored writes of another user? (pwa-and-shared-devices.md, "Offline")
- [ ] Which mails may be lost? (passwords-and-recovery.md, "Mails")
- [ ] Which edits does the entry script need? (react-client.md, "Fitting it into the templates of the topic routing")
```

## Vocabulary

| Word | Meaning here |
| --- | --- |
| Session | A row in the database that says "this token is this user until then" |
| Session cookie | The cookie that carries the signed session token |
| Actor | The signed-in user with the memberships read for this request |
| Target | What the policy knows of a record: its organization and its author |
| Policy | The pure function that says yes or no |
| Tenant, organization | The customer whose records must stay apart from all others |
| Fresh session | One whose sign-in is not older than `freshAge` |
| Factor | One way to prove who you are: something known, held or inherent |

## Which file to read

| Task | File |
| --- | --- |
| Cookie or token, flags, lifetime, revocation | [sessions.md](sessions.md) |
| Install, configure, mount in Hono, tables and migrations, upgrade | [server-setup.md](server-setup.md) |
| Forged requests, a front end on another origin | [csrf-and-cors.md](csrf-and-cors.md) |
| Sign-up, verification, reset, change of password or address | [passwords-and-recovery.md](passwords-and-recovery.md) |
| Passkeys, authenticator app, backup codes | [passkeys-and-two-factor.md](passkeys-and-two-factor.md) |
| "Sign in with ...", several accounts of one person | [social-and-linking.md](social-and-linking.md) |
| Guessing, limits, lockout, the address of the client | [rate-limits.md](rate-limits.md) |
| Roles, records, tenants, invitations, the policy and its laws | [authorization.md](authorization.md) |
| Forms, session query, guard, controls that depend on rights | [react-client.md](react-client.md) |
| Installed app, shared device, caches, offline queue, sign-out | [pwa-and-shared-devices.md](pwa-and-shared-devices.md) |
| Environment, rotation of the secret, what to log | [secrets-and-logging.md](secrets-and-logging.md) |
| Signed-in fixture, laws over HTTP, the journey | [testing.md](testing.md) |

## Tools of this topic

The files under `templates/auth/server/` keep their places in the API
package. They import files of other topics: `db.ts`, `migrate.ts` and
`test-db.ts` of `database` in `src/db/`, its `drizzle.config.ts`, and
`error-body.ts` and `errors.ts` of `hono` in `src/`.

| Template | What it is |
| --- | --- |
| `templates/auth/server/package-scripts.json` | Scripts and exact versions of the API package |
| `templates/auth/server/src/auth-config.ts` and `templates/auth/server/src/auth-config.test.ts` | The settings, parsed at startup |
| `templates/auth/server/src/auth.ts` | `createAuth()`: every option that differs from the default, with its reason |
| `templates/auth/server/src/session-guards.ts` and `templates/auth/server/src/session-guards.test.ts` | What the server enforces around the library: how a session was made, the second factor, other sessions, the answer to a sign-out |
| `templates/auth/server/src/best-effort-mail.ts` and `templates/auth/server/src/best-effort-mail.test.ts` | Mail without waiting, and the wait at the stop |
| `templates/auth/server/src/auth-events.ts` | What may be logged, as a type, and the way to the log of the server |
| `templates/auth/server/src/auth-cli.ts` | The entry for the command that writes the tables |
| `templates/auth/server/src/db/auth-schema.ts` | The tables, generated |
| `templates/auth/server/src/db/schema.ts` and `templates/auth/server/src/db/subject-documents-table.ts` | The whole schema, and a table that belongs to a tenant |
| `templates/auth/server/src/auth-routes.ts` | The handler of Better Auth, and `/api/session` |
| `templates/auth/server/src/require-session.ts` | Origin check, session check with the expected user, fresh session check |
| `templates/auth/server/src/auth-app.ts` | The order of all of it in one app |
| `templates/auth/server/src/policy.ts` and `templates/auth/server/src/policy.test.ts` | The policy, and its laws with seeded faults |
| `templates/auth/server/src/actor.ts` | Memberships of the user, read per request |
| `templates/auth/server/src/subject-document-store.ts` and `templates/auth/server/src/subject-document-routes.ts` | Protected records of a tenant |
| `templates/auth/server/src/subject-document-routes.test.ts` | The law of tenants over HTTP |
| `templates/auth/server/src/auth.test.ts` | What the configuration must do, through the endpoints |
| `templates/auth/server/src/test/auth-fixture.ts` | The application, a database and signed-in users for tests |
| `templates/auth/server/src/test/authenticators.ts` | A code generator and a passkey in software, for tests of the sign-in |
| `templates/auth/server/src/test/probe-app.ts` | The application for `auth-probe.ts` |
| `templates/auth/server/e2e/sign-in.journey.ts` | The one end-to-end test |

The files under `templates/auth/web/` go into a front end that has the
templates of the topics `react` and `routing`. `src/session.ts` and
`src/routes/sign-in.tsx` replace the files of `routing` with the same name.
`src/policy.ts` is the file of the server. In the workspace of the topic
`architecture` the files of both sides have other places:
[merging-topics.md](../architecture/merging-topics.md).

| Template | What it is |
| --- | --- |
| `templates/auth/web/package-scripts.json` | Exact versions of the front end |
| `templates/auth/web/oxlintrc.auth.json` | Two lint exceptions, with reasons |
| `templates/auth/web/src/auth-client.ts` | The client of Better Auth |
| `templates/auth/web/src/session.ts` and `templates/auth/web/src/session.browser.test.tsx` | The session query, sign-in, sign-out, the change of the user in every tab |
| `templates/auth/web/src/user-data.ts` and `templates/auth/web/src/user-data.browser.test.tsx` | Deletes what the browser stores for a user |
| `templates/auth/web/src/permissions.ts` | `useCan` and `requirePermission` |
| `templates/auth/web/src/SignInForm.tsx` and `templates/auth/web/src/SignInForm.browser.test.tsx` | Passkey, password, second factor |
| `templates/auth/web/src/SignOutButton.tsx` and `templates/auth/web/src/SignOutButton.browser.test.tsx` | Sign-out that admits a failure, for a place other than the layout of `routing` |
| `templates/auth/web/src/test/click-twice.ts` | The second click on a busy button, for the tests of the forms |
| `templates/auth/web/src/passkey-queries.ts` and `templates/auth/web/src/PasskeySettings.tsx`, with `templates/auth/web/src/PasskeySettings.browser.test.tsx` | List, add, remove passkeys |
| `templates/auth/web/src/routes/sign-in.tsx` | The sign-in page |
| `templates/auth/web/src/routes/_authenticated/security.tsx` | A private page with the passkeys |

| Script | What it does | Exit codes |
| --- | --- | --- |
| `scripts/auth/auth-audit.ts` | Reads the sources: protections switched off, cookies without flags, tokens in web storage, defaults that keep a thief signed in, a policy nobody tests; the rules are in `assets/auth/audit-rules.json` | 0 none, 1 errors, 2 input |
| `scripts/auth/auth-probe.ts` | Asks the running app of the tests: routes without a session, foreign origins, cookie flags, equal answers, guessing | 0 right, 1 wrong, 2 input or nothing established |

## Mistakes agents make

1. Writing the session token or a JWT into `localStorage`, because the
   example was for a mobile client.
2. Reading the role from the session, the token or the request body. It is
   as old as the sign-in, or it is whatever the caller wrote.
3. Checking `user.role === "admin"` and forgetting whose record it is. An
   admin of one customer then edits the records of all.
4. Calling `auth.api.signInEmail` in a route of their own: no limit on
   guessing, no origin check.
5. Turning off `disableOriginCheck` or adding `"*"` to `trustedOrigins`
   because one request got 403. The missing origin belongs in the list.
6. Trusting green tests: `bun test` sets `NODE_ENV=test`, and Better Auth
   then switches its origin check off (checked).
7. Answering "this address is already registered" on the sign-up page.
8. Hiding a button and calling it a permission.
9. Leaving the data of the last user in the query cache, IndexedDB or the
   cache of the service worker after sign-out.
10. Using the old command `@better-auth/cli`. It stopped at 1.4; the
    command is the package `auth`.

## Limits

1. The audit reads text. An option that comes from a variable is not seen.
2. The probe asks the paths the app has. It cannot know that a route which
   answers 401 to a stranger also refuses the wrong user: that is the law
   of tenants in `subject-document-routes.test.ts`.
3. Single sign-on for companies (SAML, SCIM), acting as an OAuth provider
   for others, and payments are outside this topic.
