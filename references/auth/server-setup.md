# Better Auth in a Hono API

Read this when adding Better Auth to an API, changing its plugins, creating
its tables, or upgrading it. Everything here was run on better-auth 1.7.32,
Hono 5.0.5, Drizzle ORM 0.45.4, drizzle-kit 0.31.11 and Bun 1.5.0.

## Contents

- Install
- One factory, no global
- Defaults that must be changed
- Mounting
- Reading the session
- The typed context
- Tables and migrations
- What the generated tables do not guarantee
- Transactions
- Upgrade
- Errors and fixes

## Install

Merge `templates/auth/server/package-scripts.json`. All packages of Better
Auth have one version, written exactly, also in the front end. The command
that writes the tables is the package `auth`. `@better-auth/cli` is its
predecessor and stopped at 1.4.21.

## One factory, no global

`createAuth({ config, db, mail, log })` returns the instance. A module that
calls `betterAuth()` when it is imported reads the environment and opens the
database in every test that touches it, and the tests then configure
something else than production.

The type of the instance is the source of all other types:

```ts
export type Auth = ReturnType<typeof createAuth>;
export type AuthSession = Auth["$Infer"]["Session"];
```

## Defaults that must be changed

`auth.ts` has the full list with reasons. The ones that surprise:

| Default in 1.7.32 | What goes wrong | Set |
| --- | --- | --- |
| Origin check is off when `NODE_ENV` is `test` | The tests run without it, and `bun test` sets that value | `disableOriginCheck: false` written out |
| Rate limit is on only when `NODE_ENV` is `production` | A server started without the variable has none | `rateLimit.enabled: true` |
| `X-Forwarded-For` is believed | Each guess claims another address | `ipAddressHeaders` with a header of your own |
| Sign-up with a known address answers 422 | Tells who has an account | `requireEmailVerification: true` |
| Reset keeps the sessions | The thief stays | `revokeSessionsOnPasswordReset: true` |
| OAuth tokens stored as readable text | A copy of the database opens accounts elsewhere | `encryptOAuthTokens: true` |

## Mounting

The order in `auth-app.ts`: security headers, the address of the client (below the
body limit a chunked request has none), body limit, then
`/api/auth/*`, then the origin check for all other routes, then the routes.

```ts
new Hono().on(["GET", "POST"], "/*", (c) => auth.handler(c.req.raw));
```

1. The template also writes the address of the client into a header of its
   own before it calls the handler ([rate-limits.md](rate-limits.md)).
2. Do not wrap the endpoints of the library in routes of your own that call
   `auth.api.*`. Such a call skips the origin check and the rate limit
   (checked). Use `auth.api` for reading the session and in jobs.
3. The endpoints accept JSON only: a form content type gets 415, except at
   `/sign-in/email` and `/sign-up/email`. The origin check covers those too (checked).
4. `disabledPaths` closes endpoints you do not use. The same function stays
   callable through `auth.api` (checked).

## Reading the session

```ts
const { headers, response } = await auth.api.getSession({
  headers: c.req.raw.headers,
  returnHeaders: true,
});
```

`response` is `null` for a stranger. `headers` can hold a new `Set-Cookie`
and must be passed on ([sessions.md](sessions.md)).

`requireSession` does this, sets `Cache-Control: no-store`, and answers 401.
Put it into each route, before the validators. A stranger who gets 400 for a
wrong body learns the shape of the input. The script `auth-probe.ts` reports
both a missing check and a check in the wrong place.

## The typed context

`requireSession` is typed with `SessionEnv`, so after it `c.var.user`,
`c.var.session` and `c.var.actor` exist, and without it a handler that uses
them does not compile. Do not type them as optional on the whole app: each
handler would then need a check, and one would get `!` instead.

## Tables and migrations

The tables are generated from the plugins in use, and the migration from the
tables. Three commands, in this order, after each change of the plugins or
their version:

```sh
bun run auth:schema                 # writes src/db/auth-schema.ts
bun run format
bun run db:generate --name auth     # writes the migration
```

1. The command `auth` runs on Node and fails there on `bun:sqlite`. The
   script starts it with `bunx --bun --no-install auth`. `bun auth` alone
   does not work: Bun keeps that name for itself.
2. It needs a file that exports the instance: `auth-cli.ts`, with settings
   that are valid and secret to nobody.
3. The schema file is generated. Do not edit it: the next run writes it
   anew. It is formatted and linted like other code.
4. Do not use `auth migrate` or `drizzle-kit push`. One tool owns the
   migrations of a database, and it is the one of the topic `database`.
5. Add columns of your own with `user.additionalFields` only when the
   library must read them. Other data about a user goes into a table of
   your own with a reference to `user`.

## What the generated tables do not guarantee

The generated `member` table has no unique index on organization and user,
and `account` has none on provider and account (checked: a second
membership with another role is stored). The library asks before it inserts,
which two requests at the same moment both pass. Add the indexes in a
migration of your own:

```sh
bunx --bun drizzle-kit generate --custom --name auth-unique
```

```sql
CREATE UNIQUE INDEX `member_organization_user_unique` ON `member` (`organization_id`,`user_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_provider_account_unique` ON `account` (`provider_id`,`account_id`);
```

Checked: the second row is then refused by the database, and the next
`drizzle-kit generate` finds nothing to change.

## Transactions

The option `transaction: true` of the Drizzle adapter does not roll back on
`bun:sqlite`: after a failed second insert the first row stayed (checked).
The transaction function of that driver ends when its callback returns, and
the library's callback is asynchronous. So do not build on "sign-up is one
transaction". Create your own rows for a new user where they are first
needed, or in a step that can run twice.

## Upgrade

1. Raise all packages of Better Auth together, server and front end.
2. Read the upgrade guide for each minor version.
3. Generate the tables again. A diff means a migration.
4. Run `auth.test.ts`. It states what the configuration must do, so a
   default that changed turns it red.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| 403 `INVALID_ORIGIN` | The page is on an origin the server does not know | Its exact origin into `AUTH_TRUSTED_ORIGINS` |
| 403 `MISSING_OR_NULL_ORIGIN` | A request with the cookie and without `Origin`, as from `curl` or a test | Send the header |
| Every user is signed out after a deployment | The secret changed; cookies signed with the old one are refused | [secrets-and-logging.md](secrets-and-logging.md) |
| `isTrustedOrigin` throws | It was taken out of its object | Call `context.isTrustedOrigin(...)` |
| The cookie is not stored in development | `Secure` or `__Host-` on http | `AUTH_URL=http://localhost:...`, the settings follow from it |
| 415 from an endpoint | The body is not JSON | `Content-Type: application/json` |
| The command `auth` cannot load `bun:sqlite` | It runs on Node | `bunx --bun --no-install auth` |
