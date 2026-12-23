# Deployment of a single-page application

Read this when a reload of a page gives 404, when the app is served from a
folder, or when wiring the build into a server. Checked against TanStack
Router 1.172.1, Vite 8.4.5, Hono 5.0.5 with `@hono/bun` 1.0.3, by opening a
built app in Chromium at `/` and at `/app/`.

## Contents

- The fallback
- Hono
- Other servers
- A base path
- Caching
- Check it
- Mistakes agents make

## The fallback

The browser asks the server for `/subjects/s1` on a reload, on a shared
link and in a new tab. There is no such file. The server must answer with
`index.html` and status 200, and the router opens the page.

The fallback is for pages only:

| Request | Right answer | With a fallback that is too wide |
| --- | --- | --- |
| `/subjects/s1` | `index.html`, 200 | |
| `/api/unknown` | 404 as JSON | HTML with 200: `fetch` fails at the first `<` |
| `/assets/old-chunk.js` | 404 | HTML with 200: the browser reports a "wrong MIME type" in place of a missing file |

Vite does the fallback in development and in `vite preview`, so a missing
fallback shows only on the real server. `vite preview` also answers a missing
asset with HTML and 200 (run), so it proves nothing about the last row.

## Hono

```ts
import { serveStatic } from "@hono/bun";

app.route("/api", api);
app.all("/api/*", (c) => c.json({ error: { code: "not_found", message: "No such route" } }, 404));
app.use("/assets/*", serveStatic({ root: "./dist" }), (c) => c.notFound());
app.get("*", serveStatic({ root: "./dist" }));
app.get("*", serveStatic({ path: "./dist/index.html" }));
```

1. The order is the logic. API, then its own 404, then assets with their
   own 404, then files such as `favicon.svg`, then the page.
2. `serveStatic` calls the next handler when a file is missing. Without the
   `notFound` after the assets, a missing chunk falls through to the page.
3. `root` and `path` are resolved against the folder the process was
   started in (the topic `hono`).

## Other servers

A static host needs the same three answers. Look for the setting named
"single-page application", "rewrite" or `try_files`. A rule that rewrites
**everything** to `index.html` has the faults of the table; exclude the API
and the assets.

Do not switch to hash addresses (`createHashHistory`, `/#/subjects`) to
avoid the setting. Use them only where the server cannot be configured at
all: the server never sees the page, and the part after `#` is not free for
anchors.

## A base path

For an app at `https://example.com/app/`:

1. `base: "/app/"` in `vite.config.ts`: the addresses of the assets.
2. `basepath: import.meta.env.BASE_URL` in `createRouter`: the pages. Vite
   fills in the same value, so the two cannot differ.
3. Routes, `to`, `location.href` and the redirect target stay **without**
   the base path. The router adds it (run). `location.publicHref` has it.
4. `router.history.push("/subjects")` and `<a href="/subjects">` do not get
   it and leave the app.
5. The API is at `/api` whatever the base is. Do not build its address from
   `BASE_URL`.
6. The fallback of the server is for `/app/*`, and the files in `dist` have no
   `app` folder. Take the prefix off, or each asset is a 404 (run):
   `serveStatic({ root: "./dist", rewriteRequestPath: (path) => path.replace(/^\/app/, "") })`.

## Caching

1. Files in `assets/` have a hash in the name: cache them for a year,
   `immutable`.
2. `index.html` names those files: `Cache-Control: no-cache`. A page kept
   for an hour asks for chunks that no longer exist.
3. Keep the assets of the previous release for a while when the host allows
   it. Open tabs then need no reload.

With a service worker the fallback exists a second time, in the worker,
with its own list of excluded addresses (the topic `pwa`).

## Check it

Against the running server, before and after a deploy:

```sh
bun <skill>/scripts/routing/fallback-check.ts http://127.0.0.1:3000 --base /app/
```

It asks for the index, a deep address, a missing asset and an unknown API
path, and exits 1 when one of the answers is wrong. Pass `--no-api` when the
API has another origin.

## Mistakes agents make

1. The fallback registered before the API routes.
2. `app.notFound(() => index.html)`: it also catches the API and the assets.
3. A test of the deployment that opens only `/`.
4. The base path written into every `to`.
