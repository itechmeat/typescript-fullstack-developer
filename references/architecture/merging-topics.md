# Merging other topics into the workspace

Read this when the workspace of `scripts/architecture/scaffold.ts` gets a
database, sign-in, a log, a router or an outbox of offline writes. The templates of those topics are flat:
they lie side by side in `src/`. This file says where each one goes in a layout
with slices, and which lines change because of it. The whole merge was run with
the versions of [workspace.md](workspace.md): the gate, the audits of the topics
and the browser journey of `auth` pass.

## Contents

- The order
- Where the files go
- Imports that change
- Two shared packages
- The structure files
- Linter and formatter
- The server
- The tests
- The front end
- The outbox of the topic pwa
- Checks after the merge

## The order

`database`, `auth`, `observability`, `routing`, then the front end of `auth` and
`observability`, and the outbox of `pwa` last: it needs the session of `auth`. Merge each `package-scripts.json` into the manifest of its app. A
version that two manifests name goes into the catalog of the root. Run
`bun run verify` after each topic, not once at the end.

## Where the files go

| Files | Folder |
| --- | --- |
| `templates/database/*.ts`, the tables of `templates/auth/server/src/db/` | `apps/api/src/db/` |
| `drizzle.config.ts` and `drizzle/` | `apps/api/` |
| The other files of `auth/server/src` and `observability/server/src` | `apps/api/src/platform/` |
| `subject-document-*` of `auth` | A slice: `apps/api/src/features/<name>/adapters/`, with a door |
| `auth-fixture.ts`, `probe-app.ts` and the tests that use the fixture | `apps/api/src/test/` |
| `src/routes/`, `router.tsx`, `routeTree.gen.ts`, `main.tsx` and the tests of the routes | `apps/web/src/` |
| The other files of `routing`, `auth/web` and `observability/web`, and `private-queries.ts` of `react` | `apps/web/src/shared/` |
| Query functions and components of one resource, `subject-search.ts` of `routing` | The slice in `apps/web/src/features/` |
| `test/` of `routing` and `auth/web` | `apps/web/src/test/` |
| `templates/pwa/`, except the entry, the configurations and `push-server*` | `apps/web/src/pwa/`; `pwa-fakes.ts` goes to `src/test/` |

`src/db/` stays where the topic `database` puts it: its scripts, the linter
exception and `log-scan.ts` name `src/db/migrate.ts` and `src/db/seed.ts`.

Not copied: `auth-app.ts`, `observed-app.ts` and `main.ts` of the two topics, with
`request-event.test.ts` and `main.test.ts`, which test them. Their lines go into
`app.ts`, `compose.ts` and `main.ts` of the workspace.

## Imports that change

1. In `src/platform/`: `"./db/` becomes `"../db/`.
2. `auth:schema` in `package.json` reads `src/platform/auth-cli.ts`.
3. In route files: `#app/<file>` becomes `#app/shared/<file>`, and the query
   functions come from the door of their slice. `apps/web/package.json` gets
   `"imports": { "#app/*": "./src/*" }`.
4. A test in `src/test/` imports a slice through its door too. A deep import is the
   finding `PAST-DOOR`.

## Two shared packages

The server and the page both need two files. A copy is reported by
`structure:duplicates`, and the copies would change apart.

- `client-report.ts` is a schema of the API: it goes into `packages/contract` and
  through its door.
- `policy.ts` holds rules, so it does not belong in the contract. It gets a package
  of its own, `packages/policy`, with its test: the three `tsconfig` files of the
  contract package, no dependency, and a line in the references of the root
  `tsconfig.json`. Without that line nobody checks its types (`not-type-checked`).

## The structure files

`architecture.json`:

```json
"@app/policy": { "path": "packages/policy", "kind": "shared", "uses": [], "external": [] }
```

```json
"developmentPrograms": [
  { "path": "apps/api/src/db/seed.ts", "reason": "Fills a development database by hand." }
]
```

`drizzle-seed` stays a devDependency, so the seed is declared as a program that
production never starts.

`layers.json` of the API: add `src/db` to the layer `platform` and `src/test` to
`composition`. Of the front end: `composition` becomes `src/routes`,
`src/router.tsx`, `src/routeTree.gen.ts`, `src/main.tsx`, `src/*.test.*` and
`src/*.test-d.ts`, and `aliases` gets `"#app/": "src/"`. With the outbox `src/pwa` joins
the layer `shared`.

`apps/api/tsconfig.json` reads `"include": ["src", "e2e", "*.ts"]`. With `src` alone the
journey has no types, and the linter reports each call in it as unsafe.

## Linter and formatter

Add the `overrides` of `oxlintrc.routing.json`, `oxlintrc.auth.json` and
`oxlintrc.observability.json` before the entry for tests, and `eslint/no-console` to
`rules` once `routing` has replaced `shared/app-root.tsx`, which prints with console. `ignorePatterns` of both tools gets `**/routeTree.gen.ts` and `**/drizzle/**`.

## The server

The order in `createApp`, with the reason of each place in its topic:

```text
requestId, traceRequests, requestEvent       the event sees every answer below
methodNotAllowed, secureHeaders
/health, /ready
/api/*: the address of the client, read     bodyLimit replaces the request, Bun then knows none
/api/*: deadline, bodyLimit
/api/client-reports                          public, before the origin check
/api/auth                                    has its own origin check
/api/*: requireTrustedOrigin
/api/session, then the slices, each behind requireSession
```

1. The routes of the first slice are public in the template. Put
   ``.use(`${SUBJECTS_PATH}/*`, session)`` in front of them, or `requireSession` into each
   route.
2. Delete `logUnexpected` from `platform/errors.ts`: the request event has the error.
3. `compose.ts` opens the database, creates `auth` with the same log as everything
   else, and returns the `close` of the database handle.
4. `platform/config.ts` spreads `observabilityShape` into its schema and is the only
   caller of `readAuthConfig(process.env)`.
5. `compose.ts` also creates `bestEffortMail` for `auth` and returns its `settled`.
   `main.ts` follows `main.ts` of `observability`: abort `stopping`, stop the server,
   wait for `settled`, both within one deadline, close the database, send what is left.
6. A repository of the topic `database` is an adapter: its errors go through
   `databaseErrors`, so that no parameter of a query leaves it.
7. The codes that `auth` sends (`invalid_origin` and those in
   [../hono/errors.md](../hono/errors.md)) join `ERROR_CODES` of the contract. A page reads a code that is missing there as `unknown`.
8. Generate one migration for the tables of `auth` and of the slices:
   `bun run db:generate --name auth`.

## The tests

1. `auth-fixture.ts` builds `createApp` of the project in place of `createAuthApp`, on the
   test database, and `src/app.test.ts` takes its `auth` and `db` from the fixture. So the tests of `auth` prove the order of the real application.
2. The tests of a slice over HTTP take the fixture too, and send the headers of
   `userIn()`. Without them every answer is 401.
3. The new store runs `test/store-law.ts` next to the one in memory.

## The front end

1. `App.tsx` and `shared/app-root.tsx` go: `main.tsx` of `routing` creates the root. Remove
   `<title>` from `index.html`.
2. `main.tsx` also creates the browser reporter, gives it to the three error callbacks of
   `createRoot`, and calls `onIdentityChange(queryClient, () => router.invalidate())`
   once, after the router is created.
3. A slice is placed by a route file, which imports its door.
4. Run `bunx vite build` once, so that the route tree knows the new files, then
   `bun <skill>/scripts/css/module-types.ts apps/web/src --write`.

5. A slice behind `requireSession` has answers for one user. Its query keys start with
   `privateKey(userId, ...)` and its components take the `userId` from the context of the
   guarded route. The template of the slice is public and has neither. Without the change the
   next user can see the list of the last one.

The sample pages of `routing` read a list with a filter; the contract of the workspace
sends another shape. Keep one of the two: the pages are the place to edit.

## The outbox of the topic pwa

1. `vite.config.ts` of `routing` takes the block `VitePWA({ ... })` of `pwa` after `react()`,
   and `base` is `APP_BASE` of `manifest.ts`, so that the address of the application is
   written once.
2. Copy `tsconfig.sw.json` and add it to the references of `apps/web/tsconfig.json`. In
   `tsconfig.app.json` add `"vite-plugin-pwa/vanillajs"` to `types` and `src/pwa/sw.ts` to
   `exclude`. The packages: [../pwa/vite-setup.md](../pwa/vite-setup.md).
3. `index.html` is the one of `pwa`, without its `<title>`. The images of the manifest come from
   `scripts/pwa/placeholder-images.ts` until there are real ones.
4. `main.tsx` creates the outbox and the connectivity store next to the router, tells the store
   the owner from the session query
   ([../pwa/offline-data.md](../pwa/offline-data.md), "Whose write it is"), and renders
   `OfflineIndicator` and `UpdatePrompt` beside `RouterProvider`. A React context hands the
   store to the components that save.
5. `outbox-session.ts` stays as it is: it reads `/api/session` of `auth`. `requireSession` of the
   API answers `other_user`, so the server needs no line for the outbox.
6. The API must know a repeated `Idempotency-Key`
   ([async-work.md](async-work.md)). The slice of the workspace refuses a second name instead:
   after a lost answer its entry ends as rejected, with the code `subject_name_taken`.

## Checks after the merge

```bash
bun run verify:full
bun <skill>/scripts/auth/auth-audit.ts
bun <skill>/scripts/observability/log-scan.ts
bun <skill>/scripts/zod/border-scan.ts apps/api --env-module apps/api/src/platform/config.ts
cd apps/api
bun <skill>/scripts/database/schema-drift.ts
bun <skill>/scripts/hono/app-probe.ts src/test/probe-app.ts
bun <skill>/scripts/auth/auth-probe.ts src/test/probe-app.ts --origin https://app.test \
  --user "probe@app.test:correct horse battery" \
  --public "GET /health" --public "GET /ready" \
  --public "GET /api/session" --public "POST /api/client-reports"
WEB_DIST=../web/dist bun run test:journey
cd ../web
bun <skill>/scripts/routing/route-audit.ts
bun <skill>/scripts/pwa/manifest-audit.ts --dist dist
bun <skill>/scripts/pwa/precache-audit.ts --dist dist
```

With the outbox, try one thing by hand or in a journey: save offline as one person, delete the
cookies, sign in as another. The API must get no write before the first person is back (run in
Chromium with the worker; without the owner check the write appeared in the list of the second
person).

`bundle-leak-scan.ts` of the topic `vite` reports the source maps until the deploy step
has moved them out of `dist/`.
