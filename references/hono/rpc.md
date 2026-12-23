# The typed RPC client

Read this when a front end or another service calls the API through
`hc`, when a client type is `unknown` or wrong, or when the editor slows
down on a large API. Facts checked on Hono 5.0.5 with TypeScript 7.1.2.

## Contents

- What the client knows
- Exporting the type
- Statuses and errors in the types
- What the client loses
- Calling the client
- Keeping inference fast
- Errors and fixes

## What the client knows

`hc<AppType>(baseUrl)` from `hono/client` turns the type of the app into a
client: `client.api.notes[":id"].$get({ param: { id } })`. From each route
it reads:

1. the path and the method;
2. the input of every validator (`param`, `query`, `header`, `cookie`,
   `json`, `form`), as the schema's input type;
3. the output and the status of every `c.json(body, status)`,
   `c.text()` and `c.body(null, 204)` the handler returns.

Nothing else: not `onError`, not `notFound`, not middleware.

## Exporting the type

1. **Chain every route and every mount**, and export the type of the
   result: `export type AppType = ReturnType<typeof createApp>`. Routes
   added in separate statements are invisible to the client (checked).
2. **Import the type only:** `import type { AppType } from "../server/app"`.
   A value import pulls server code into the browser bundle.
3. **Use the same `hono` version on both sides.** Two copies of `hono` in
   a workspace make the types incompatible ("Type instantiation is
   excessively deep" is the usual message). One version in the workspace
   catalog avoids it.
4. Both sides compile with `strict: true`.

## Statuses and errors in the types

1. **Name the status in every `c.json(body, status)`.** The client then
   narrows on `res.status`: inside `if (res.status === 201)` the body type
   is the 201 body (checked).
2. **Add the error shape to every route with `ApplyGlobalResponse`:**

   ```ts
   type AppWithErrors = ApplyGlobalResponse<AppType, {
     400: { json: ErrorBody }; 401: { json: ErrorBody }; 404: { json: ErrorBody }; 500: { json: ErrorBody };
   }>;
   ```

   After it, `if (res.status === 404) (await res.json()).error.code` is
   typed (checked). `templates/hono/client.ts` does this.
3. `InferResponseType<typeof client.x.$get, 200>` and
   `InferRequestType<...>` give the types to code that needs them, for
   example a query hook.

## What the client loses

| Server code | Client body type | Fix |
| --- | --- | --- |
| `return c.notFound()` | `unknown` (checked) | Throw the API's 404 error, or `c.json(body, 404)` |
| A handler returning a `.then()` chain | `unknown` (checked) | Write it with `async` and `await` |
| Routes added in separate statements | No route at all (checked) | Chain them |
| A handler typed `(c: Context) => ...` outside the route | Input lost; output too when the return type is written as `Response` (checked) | Inline handler or `factory.defineHandler()` with the schemas |
| A status set with `c.status()` in `defineHandler` | Status missing | Return `c.json(body, status)` |

## Calling the client

1. **Path and query values are strings,** also where the schema coerces
   them: `query: { limit: "10" }`.
2. `hc` does not URL-encode `param` values. A value with `/`, `?`, `#` or
   `..` is cut or reaches another route (checked): pass
   `encodeURIComponent(value)`, unless it is known to be safe, like a UUID.
3. Common headers go into the options of `hc(url, { headers })`; per call
   into the second argument `{ headers }` or `{ init: { signal } }`. With
   cookies across origins pass `init: { credentials: "include" }`.
4. `client.x.$url()` needs an absolute base URL; `client.x.$path()` gives
   the path with the query and works with any base (checked).
5. `parseResponse(client.x.$get())` parses by content type and rejects on
   a non-2xx status with a `DetailedError`.
6. **Tests call the client against the app without a server** by passing
   `fetch: (input: string | URL | Request, init?: RequestInit) => app.request(input, init)`
   in the options; without the types the strict configuration refuses it
   (checked), or use `testClient(app)` ([testing.md](testing.md)).
7. A typed response from the client is not assignable to Bun's `Response`
   type, which has members the client type lacks (checked:
   `textStream`). Type helpers that take both by what they use
   (`status`, `headers`, `json()`).

## Keeping inference fast

The editor infers the client from every route of the app, every time a
file that uses it is checked. Measured on TypeScript 7.1.2 with 150 routes,
each with a Zod JSON validator: a file that calls `hc<typeof app>` needed
1,189,130 type instantiations and 0.21 s of check time; the same calls on a
client type read from emitted declarations needed 2,379 instantiations and
0.003 s.

1. **Compute the client type once, in the server package:**

   ```ts
   const typed = hc<AppWithErrors>("");
   export type Client = typeof typed;
   export const createClient = (url: string, options?: ClientRequestOptions): Client => hc<AppWithErrors>(url, options);
   ```

2. **Let the front end read it from declarations.** In a workspace, the
   server package emits declarations (`declaration`,
   `emitDeclarationOnly`) and the front end imports `Client` from them,
   with project references, instead of importing the server source.
3. **Split a very large API into several clients,** one per route module
   (`hc<typeof notes>("/api/notes")`), so a file infers only what it calls.
4. Explicit type arguments on routes (`.get<"/x">(...)`) also cut
   instantiations, at the cost of writing them by hand. Use them only when
   the steps above are not enough.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `client.api` does not exist in the type | `AppType` taken from an app built in separate statements | Chain routes and mounts |
| `res.json()` is `unknown` | `c.notFound()` or a `.then()` chain in the handler | See "What the client loses" |
| "Type instantiation is excessively deep" | Two versions of `hono`, or a very large app inferred in place | One version; a precomputed `Client` type |
| `Failed to construct 'URL': Invalid URL` from `$url()` | Relative base URL | Absolute base, or `$path()` |
| Error bodies untyped | `onError` responses are not in route types | `ApplyGlobalResponse` |
