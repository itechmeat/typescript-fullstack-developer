# Server-side rendering with Vite's own API

Read this when an app renders HTML on the server with Vite and no
framework on top, or when changing such a setup. It goes as far as the
Vite guide goes. Checked against Vite 8.4.5 with React 19.3 on Bun 1.5.0
(the dev setup below ran there and served rendered HTML).

## Contents

- Decide first
- Layout
- Development: Vite in middleware mode
- Production: two builds
- Externals and conditions
- Code that differs between server and client
- What is changing
- Errors and fixes

## Decide first

Vite's SSR API is low level and meant for framework authors. For an app
that needs server rendering, a framework built on Vite gives routing,
data loading and streaming that this API leaves to you. Use the API
directly only for a small, fixed set of pages, or for a pre-render step
(rendering known routes to static HTML at build time). A single-page app
served as static files needs none of this.

## Layout

```
index.html               contains a marker, for example <!--app-html-->
src/entry-client.tsx     hydrates the markup in the browser
src/entry-server.tsx     exports render(url): string or a stream
server.ts                the HTTP server, dev and production branches
```

`entry-server.tsx` imports the same app as the client entry and calls the
framework's server renderer. It never touches `window` or `document` at
module level.

## Development: Vite in middleware mode

```ts
import { createServer as createHttpServer } from "node:http";
import { readFile } from "node:fs/promises";
import { createServer } from "vite";

const vite = await createServer({
  server: { middlewareMode: true, ws: { host: "localhost" } },
  appType: "custom",
});

createHttpServer((req, res) => {
  vite.middlewares(req, res, async () => {
    const url = req.url ?? "/";
    try {
      const template = await vite.transformIndexHtml(url, await readFile("index.html", "utf8"));
      const { render } = (await vite.ssrLoadModule("/src/entry-server.tsx")) as {
        render: (url: string) => string;
      };
      res.setHeader("content-type", "text/html");
      res.end(template.replace("<!--app-html-->", () => render(url)));
    } catch (error) {
      if (error instanceof Error) vite.ssrFixStacktrace(error);
      console.error(error);
      res.statusCode = 500;
      res.end();
    }
  });
}).listen(5173, "localhost");
```

1. `appType: "custom"` turns off Vite's own HTML handling; the server
   answers page requests.
2. `vite.middlewares` serves modules, assets and HMR. It is a Connect
   handler for a Node `http` server. Under Bun, `node:http` works for
   this (checked); the production server can be anything.
3. `transformIndexHtml` injects the HMR client and plugin preambles (the
   React refresh preamble). Skipping it breaks Fast Refresh.
4. `ssrLoadModule` loads the server entry through Vite's transforms, with
   invalidation on change. No build is needed in dev.
5. Replace the marker with a function (`() => html`), so `$` sequences in
   the rendered HTML are not read as replacement patterns.
6. `ssrFixStacktrace` maps the error back to the source; it prints nothing.
   Without the two `"localhost"` the source and the HMR socket are open to the network.
7. A module used only by the server does not reload the browser when it
   changes. The Vite guide shows a small plugin that sends a full reload
   for that case.
8. Start this server with `bun --no-env-file server.ts` or with
   `env = false` in `bunfig.toml`: Bun would otherwise load
   `.env.development` into the process before Vite reads the mode files
   (bun.md).

## Production: two builds

```json
{
  "scripts": {
    "build:client": "vite build --outDir dist/client --ssrManifest",
    "build:server": "vite build --outDir dist/server --ssr src/entry-server.tsx",
    "build": "bun run typecheck && bun run build:client && bun run build:server"
  }
}
```

1. The client build is a normal build. Its `dist/client/index.html` is the
   template in production; the root `index.html` has no hashed links.
2. `--ssr <entry>` builds the server entry for the server. Import it
   directly: `await import("./dist/server/entry-server.js")`.
3. In production the server serves `dist/client` as static files and
   creates no Vite server at all. Keep every `vite` import behind the dev
   branch, so production does not load Vite.
4. `--ssrManifest` writes `dist/client/.vite/ssr-manifest.json`, which maps
   modules to the client chunks they need, for preload links. Using it
   needs the framework to report which modules a render touched.
5. Pre-rendering is the same production branch run over a known list of
   URLs at build time, writing each result to an HTML file.

## Externals and conditions

1. Packages are external in the server build by default: the server
   imports them from `node_modules` at run time. Faster, and the server
   uses the same copy as other server code.
2. `ssr.noExternal: ["pkg"]` bundles a package that ships untranspiled
   Vite features (CSS imports, `import.meta.glob`).
3. `ssr.noExternal: true` bundles every package. Node built-ins stay imports
   and the build passes. For a worker runtime add `ssr.target: "webworker"`: it
   writes one file with browser conditions and warns
   `Automatically externalized node built-in module`; treat that as a failure.
4. Server resolution uses the conditions `module`, `node` and
   `development|production`; `ssr.resolve.conditions` and
   `ssr.resolve.externalConditions` change them.
5. An alias that redirects one package to another does not reach external
   packages. Alias at the package manager level instead.

## Code that differs between server and client

1. `import.meta.env.SSR` is `true` on the server and replaced at build
   time; branches on it are removed from the other build.
2. `new URL("./x.png", import.meta.url)` does not work on the server: it
   means a file path there (assets-and-workers.md).
3. Plugins see `this.environment.name` (`"client"` or `"ssr"`) in hooks;
   the old `options.ssr` argument is planned for removal (plugins.md).

## What is changing

The Environment API (release candidate in Vite 8) moves SSR to
per-environment module runners. `ssrLoadModule` still works in 8.4.5 and
is listed for removal in the next major: `future: { removeSsrLoadModule: "warn" }`
shows every use. New code that only needs the guide's setup can keep
`ssrLoadModule`; a framework-level setup should follow the Environment
API pages of the Vite guide.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `window is not defined` during render | Browser code at module level in a shared file | Move it into an effect or behind `import.meta.env.SSR` |
| Hydration mismatch warnings | Server and client rendered different markup (dates, random ids, locale) | Render the same data; pass server data to the client |
| No Fast Refresh in an SSR dev page | `transformIndexHtml` not called | Call it on the template |
| Styles flash unstyled in dev | CSS is injected by JavaScript in dev | Expected in dev; production links CSS from the manifest |
| Production server imports Vite | `createServer` outside the dev branch | Import Vite only in the dev branch |
| `.env.development` values in a production SSR build | Bun loaded env files for the build script | bun.md |
