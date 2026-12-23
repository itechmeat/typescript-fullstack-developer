# Full stack: front end and API in one Bun process

Read this when one Bun server serves both a browser front end and an API,
when using HTML imports, hot reloading in the browser, front-end
environment variables, or when building such an app for production. Facts
checked on Bun 1.5.0 with a small React app; the same rules hold without a
framework.

## Contents

- The shape of the app
- Development
- Hot module reloading in the browser
- Environment variables in front-end code
- The static dev server
- Production
- Errors and fixes

## The shape of the app

```ts
import index from "./index.html";

const server = Bun.serve({
  routes: {
    "/api/health": () => Response.json({ ok: true }),
    "/api/users/:id": { GET: (req) => Response.json({ id: req.params.id }) },
    "/*": index,
  },
});
```

1. `import index from "./index.html"` used as a route makes Bun bundle the
   page: every `<script type="module" src>` and `<link rel="stylesheet">`
   in it is an entry point, TypeScript and JSX are transpiled, CSS imports
   are merged. Several scripts become one.
2. API routes live in the same `routes` object. `"/*": index` is the
   single-page-app fallback; specific `/api/...` routes win over it.
3. HTML imports and `import.meta.hot` are typed by `@types/bun`; front-end
   files need the DOM library in their own tsconfig or a
   `/// <reference lib="dom" />` ([types-and-modules.md](types-and-modules.md)).
4. Server-side rendering is not built into HTML imports. A React server
   render uses `renderToReadableStream` inside a handler.
5. `templates/bun/server.ts` with `templates/bun/index.html` and
   `templates/bun/frontend.ts` is a working skeleton of this shape.

## Development

1. Start with `bun --hot src/server.ts`. That turns on development mode:
   pages are bundled on request, source maps are served, the browser gets
   hot module reloading, and runtime errors from the browser are printed in
   the terminal.
2. `development: { hmr: true, console: true }` also echoes the browser's
   `console.log` output in the terminal.
3. **Decide the mode from the flags, not from `NODE_ENV`.** `--hot` does
   not set `NODE_ENV`. Leave `development` unset (on under `--hot`, off
   otherwise), or compute it from `process.execArgv.includes("--hot")`.
4. **The dev server checks the `Host` header** of HTML pages and its own
   assets: a page opened through a tunnel or a custom host name gets 403.
   Add the name to `development.allowedHosts` (a leading dot allows
   sub-domains) or `[serve.static] allowedHosts`. API routes are not
   checked.
5. React Fast Refresh needs no plugin: component state survives an edit.
   CSS edits are swapped in place.
6. `[serve.static] plugins = ["./plugin.ts"]` in `bunfig.toml` applies
   bundler plugins to HTML imports in development and production at run
   time.

## Hot module reloading in the browser

1. Write `import.meta.hot.accept()`, `import.meta.hot.dispose(cb)` and
   `import.meta.hot.data` literally. `const hot = import.meta.hot` throws
   `import.meta.hot cannot be used indirectly`.
2. Keep objects that must survive an update in `import.meta.hot.data`:
   `const root = (import.meta.hot.data.root ??= createRoot(el));`. In
   production `data` is `{}` and the calls are removed.
3. A module with no `accept()` (and not handled by React Fast Refresh)
   triggers a full page reload. A module that writes to
   `import.meta.hot.data` counts as accepting: it runs again without a
   reload, so clean up in `dispose`.
4. `dispose` does not run on navigation or tab close.

## Environment variables in front-end code

1. **By default `process.env.X` stays in the browser bundle** and throws
   `ReferenceError: process is not defined`.
2. **Inline a prefix only**: `[serve.static] env = "PUBLIC_*"` in
   `bunfig.toml` inlines `process.env.PUBLIC_X` into pages served by
   `Bun.serve`, in development and at run time in production. Never use
   `env = "inline"`: it copies every server secret into the page.
3. **`import.meta.env.X` does not work in a Bun front end.** The
   documentation says the dev server replaces it; in 1.5 the browser
   throws `Cannot read properties of undefined`. Use
   `process.env.PUBLIC_X`, written literally.
4. **`bun build` ignores `[serve.static]`.** Pass `--env='PUBLIC_*'` (or
   `env: "PUBLIC_*"` in `Bun.build`) and pass plugins to `Bun.build`.
5. When `Bun.serve` bundles the page, values come from the server's
   environment at its start, `.env` files included. After `bun build` they
   are those of the build: the started server cannot change them.
6. **A variable that is not set is not inlined** and throws in the browser,
   also with a `??` default: set every one, if only to an empty value.

## The static dev server

1. `bun ./index.html` starts a dev server with hot reloading and a
   single-page-app fallback for every path. With several files or a glob
   (`bun './**/*.html'`, quoted) each file gets its own route and there is
   no fallback.
2. **It listens on `127.0.0.1` only.** Pass `--host 0.0.0.0` to reach it
   from another device or from outside a container. (`Bun.serve` listens on
   all interfaces by default.)
3. It reads `[serve.static]` from `bunfig.toml`.

## Production

Three ways to run the same app in production, in order of preference:

1. **Build ahead of time** (default):

   ```bash
   bun build --target=bun --production --public-path=/ --env='PUBLIC_*' ./src/server.ts --outdir dist
   cd dist && NODE_ENV=production bun server.js
   ```

   1. The HTML import becomes a manifest inside `server.js`; pages and
      assets are written next to it. The bundled server needs no
      `node_modules` unless it has externals or native addons.
   2. **Start it with `dist` as the working directory.** The manifest
      paths are resolved against the working directory: `bun
      dist/server.js` from the project root fails with `Bundled file
      "./index-<hash>.js" not found`. In a container set `WORKDIR` to the
      output folder; in systemd set `WorkingDirectory`.
   3. **Add `--public-path=/`** when the page is served at nested paths;
      without it the page at `/a/b` requests `/a/index-<hash>.js`. A `/*`
      route answers that with the page and status 200, and the browser
      refuses it as a script.
   4. Responses carry `ETag` and answer 304, but no `Cache-Control`. Add
      caching headers at the proxy or in the server.
   5. `--production` also inlines `NODE_ENV` as `"production"` in server
      code.
2. **Bundle at run time**: `NODE_ENV=production bun src/server.ts` (no
   `--hot`). Pages are bundled on the first request and cached; HTML is
   sent with `Cache-Control: no-cache` and assets as immutable. Simpler,
   slower first request, needs the sources and `node_modules`.
3. **One executable**: `bun build --compile --production
   --env='PUBLIC_*' ./src/server.ts --outfile app`. Runs from any
   folder with assets embedded; see [executables.md](executables.md) for
   configuration loading.

In all three: no `--hot`, no `--watch`, no `development: true`, a SIGTERM
handler ([http-server.md](http-server.md)), and `templates/bun/build.ts`
when the build needs plugins.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `ReferenceError: process is not defined` in the browser | Env not inlined, or the variable was not set | `[serve.static] env = "PUBLIC_*"`, `--env='PUBLIC_*'` for builds, and a value for every variable |
| `Cannot read properties of undefined` from `import.meta.env` | Not replaced in 1.5 | `process.env.PUBLIC_X` |
| `Bundled file "./index-<hash>.js" not found` at start | Built server started from another folder | Start with `dist` as working directory |
| Page loads without scripts at a nested path | Relative asset URLs | `--public-path=/` |
| 403 through a tunnel or custom host | Dev server host check | `allowedHosts` |
| Dev server unreachable from another machine | `bun ./index.html` binds `127.0.0.1` | `--host 0.0.0.0` |
| Plugin or env works with `--hot`, not after `bun build` | CLI ignores `[serve.static]` | `--env` flag, `Bun.build({ plugins })` |
| `import.meta.hot cannot be used indirectly` | Assigned to a variable | Write `import.meta.hot.<api>` directly |
| Source code visible in an error page | Production started with `--hot` | Start without it |
