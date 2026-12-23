# Testing a Hono app

Read this when writing or fixing tests of routes, middleware or error
handling, or when checking an app from the command line. Facts checked on
Hono 5.0.5, Bun 1.5.0 and `@hono/cli` 1.0.1. The test runner itself is the
topic `bun`; what to test and how much is the topic `methodology`.

## Contents

- The default: the whole app, no server
- `testClient` and the typed client
- `app.request`
- What every API test suite covers
- Middleware and error handling
- When a real server is needed
- The Hono CLI
- Errors and fixes

## The default: the whole app, no server

Build the app with `createApp(deps)` and fakes, and send requests to it.
The request runs through every middleware, validator, handler, `onError`
and `notFound`, as in production, in about a millisecond, with no port.

```ts
const app = createApp({ config: testConfig, notes: createMemoryNoteStore() });
const client = testClient(app);
const res = await client.api.notes.$post(
  { json: { text: "x" } },
  { headers: { Authorization: `Bearer ${token}` } },
);
expect(res.status).toBe(201);
```

1. **Build a fresh app per test** (a `setup()` function). A shared app
   with an in-memory store makes tests depend on their order.
2. **Do not mock Hono.** Fake the dependencies the app takes (store,
   clock, mail), never the context or `next`.
3. Templates: `templates/hono/subject-routes.test.ts` (a route module),
   `templates/hono/app.test.ts` (what the app adds around the routes).

## `testClient` and the typed client

`testClient(app)` from `hono/testing` returns the RPC client of the app
without a server.

1. **It is typed only when the routes are chained** (see
   [rpc.md](rpc.md)). Then a renamed path or a changed body is a type
   error in the test, before it runs.
2. Pass headers as the second argument: `{ headers: { ... } }`.
3. Narrow on the status before reading the body: inside
   `if (res.status !== 201) throw ...` the body is the 201 type.
4. To test the real client module with its error types, pass the app as
   its fetch: `createClient("http://test", { fetch: (input: string | URL |
   Request, init?: RequestInit) => app.request(input, init) })`.

## `app.request`

`app.request(pathOrRequest, init?, env?)` returns a `Response`. Use it for
requests the typed client cannot send: a missing or wrong `Content-Type`,
malformed JSON, an unknown path, a wrong method, a huge body, headers like
`Origin` and `Sec-Fetch-Site`.

1. **Set `Content-Type: application/json` with a JSON body.** Without it
   the JSON validator sees `{}` and the test fails for a reason it does
   not show.
2. A relative path is resolved against `http://localhost`.
3. The third argument becomes `c.env`. On Bun only code that reads
   `c.env` needs it.
4. `c.req.raw.signal` fires under `app.request` only when the test passes one:
   `app.request(path, { signal })`. Test cancellation with a fake dependency
   that waits on the signal (`templates/hono/app.test.ts`).

## What every API test suite covers

For each route, the request that must pass and the near miss that must be
refused, and for each refusal the status, the `code` of the error shape,
and that the body does not echo the input. Then, once for the app:

| Case | Expect |
| --- | --- |
| Unknown path | 404 in the error shape |
| Known path, wrong method | 405 with `Allow` |
| Unexpected error in a handler | 500 without the error's message |
| Any response, an error too | Secure headers and the request id |
| Allowed origin, also on an error | CORS headers |
| Foreign origin | No `Access-Control-Allow-Origin` |
| Preflight | 204 with the allowed headers |
| Body over the limit | 413 in the error shape |
| Request over its budget | 504, and the dependency saw the abort |
| Bad configuration | Startup fails and names every bad variable |

`scripts/hono/app-probe.ts` runs the app-wide cases against any app. It sends
two bodies to one POST route, so give it an app built with test dependencies.
Read the skipped checks: malformed JSON is not reached when the route needs a
sign-in or has no validator; `--path` names another one.

## Middleware and error handling

1. Test a middleware through a tiny app: `new Hono().use(mw).get("/",
   handler)`, then assert on the response and on `c.var` returned by the
   handler.
2. Test that a route is protected by sending the request without
   credentials and expecting 401 with `WWW-Authenticate`; with a token of
   the wrong role, 403; on another user's record, 404.
3. To test the 500 path, add a throwing route to the built app in the test
   (`app.get("/boom", () => { throw new Error("secret") })`) and silence
   the expected log for that test only.

## When a real server is needed

`app.request` has no Bun server behind it, so:

1. **WebSockets** cannot be upgraded; start the server.
2. **Streams** are better read from a real connection, which also shows
   that an abort reaches the handler.
3. **Shutdown and `idleTimeout`** exist only on a server.

Start it with port 0 and `127.0.0.1`, take the URL from `server.url`, and
stop it with `server.stop(true)` in `afterEach`. Template:
`templates/hono/realtime-routes.test.ts`.

## The Hono CLI

`@hono/cli` (`hono`) loads the app and sends requests through
`app.request()` without a server; every command prints JSON, or text for
a person with `--plain` (`request` and `routes` only).

| Command | Use |
| --- | --- |
| `hono request <path> [file] -X POST -d '<json>' -H 'name: value'` | One request; `--runtime bun` runs it on Bun |
| `hono routes [file]` | Every route, with mounted modules expanded |
| `hono batch - [file]` | Several requests from JSONL with `expect`, sharing one app |
| `hono snapshot`, `hono diff` | Record GET responses; compare with the last commit |

Sharp edges, checked with 1.0.1:

1. **Only `hono request` accepts `--runtime bun`.** `routes`, `batch`,
   `snapshot` and `diff` run the app on Node (`batch` takes `node`,
   `workerd` or `vite`).
2. **An app module that imports `@hono/bun` fails under Node** with "Bun
   is not defined" (checked: `routes` and `request` without `--runtime
   bun`). The templates reach `@hono/bun` through the WebSocket route, so
   with them use `hono request --runtime bun`, or point `hono routes` at a
   file that builds an app without the WebSocket module.
3. The file must export the app as its default export; without a file
   argument the CLI looks for `src/index.ts`.

The CLI is a quick check while working. The tests in `bun test` stay the
proof: they run in CI and keep the cases.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A JSON test gets 400 "received undefined" for every field | No `Content-Type` header | Add it |
| `testClient(app)` has no routes | Routes not chained | Chain them |
| Tests pass alone and fail together | One app or store shared by tests | Build the app per test |
| WebSocket test hangs | `app.request` cannot upgrade | Start a real server |
| `hono routes` prints "Bun is not defined" | The app imports `@hono/bun` and the CLI runs on Node | `hono request --runtime bun`, or keep the import in the server module |
| A typed response is not assignable to `Response` | Bun's `Response` type has extra members | Type the helper by what it reads |
