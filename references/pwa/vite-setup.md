# Building it: Vite, a TypeScript worker, React and a Hono push server

Read this when setting up or changing the PWA build. Everything here was
run on 2026-12-21 with Vite 8.4.6, vite-plugin-pwa 2.0.0, Workbox 7.4.1,
@vitejs/plugin-react 6.4.0, React 19.3.1, TypeScript 7.1.2, Bun 1.5.0,
Vitest 5.1.2 on Node 26.15.1, Hono 5.0.5 (on 2026-12-22), web-push 4.0.0 and idb 8.0.4, from
the templates in `templates/pwa/` copied into an empty project.

## Contents

- Packages
- The plugin configuration
- The worker in TypeScript
- Four tsconfig programs
- Registration and the React prompts
- The push server, a package on Bun
- Development and the dev server
- The build and its checks
- Version notes

## Packages

```bash
# the front end, at the root
bun add react react-dom idb workbox-window workbox-precaching workbox-routing \
  workbox-strategies workbox-expiration workbox-core workbox-cacheable-response
bun add -d vite vite-plugin-pwa @vitejs/plugin-react typescript \
  @types/node @types/react @types/react-dom fake-indexeddb \
  vitest @vitest/coverage-v8 @vitest/browser-playwright playwright vitest-browser-react
# the push server, in server/
cd server && bun add hono zod web-push && bun add -d typescript @types/bun @types/web-push
```

The Workbox modules are imported by the worker, which the plugin bundles;
`workbox-window` is imported by the plugin's registration code. The test
packages and their versions are the topic `vitest`
(`references/vitest/setup-and-config.md`).

## The plugin configuration

`templates/pwa/vite.config.ts`, with the reasons:

1. `strategies: "injectManifest"`, `srcDir: "src/pwa"`, `filename: "sw.ts"`:
   the worker is our own TypeScript file. The plugin builds it with Vite
   (format `es` by default, bundled into one `dist/sw.js`, no `import`
   left) and replaces `self.__WB_MANIFEST` with the precache list.
   `generateSW` writes a worker from options: fine for a site that only
   caches, but its code is not ours to type-check or test, and push,
   sync and message handlers need `importScripts` tricks.
2. `registerType: "prompt"` and `injectRegister: false`: registration
   happens in `main.tsx` through `virtual:pwa-register`, with the update
   prompt. `injectRegister` defaults to `"auto"` (a script tag when no
   virtual module is imported).
3. `manifest`: the typed object from `manifest.ts`. The plugin writes
   `dist/manifest.webmanifest` and adds the `<link rel="manifest">`.
   Without `manifest` it fills defaults (for example `theme_color`
   `#42b883`, name from `package.json`): always pass one.
4. `includeAssets` for public files the offline app needs beyond the
   manifest icons (precached by default, `includeManifestIcons: true`).
5. `injectManifest.globPatterns: ["**/*.{js,css,html,woff2}"]` and
   `globIgnores: ["**/*.map"]`: only build output, so no public file is
   listed twice. The first template version globbed `png` and `svg` too
   and precached four files twice; `precache-audit.ts` found it.
6. `devOptions: { enabled: false }` (the default): see below.
7. Vite plugins that the worker needs are listed again in
   `injectManifest.buildPlugins.vite`: the worker is a separate build. The
   plugin passes `define` and `resolve` of the app config on.

## The worker in TypeScript

1. `declare const self: ServiceWorkerGlobalScope & { readonly __WB_MANIFEST: Array<PrecacheEntry | string> }`
   types both the global and the injection point; `PrecacheEntry` comes
   from `workbox-precaching`.
2. Keep logic in small pure modules the worker imports (`sw-routes.ts`,
   `push-message.ts`, `outbox.ts`) and test those with Vitest
   (`bun run test`); the worker file only wires them to events.
3. Workbox 7.4.1's plugin classes fail the type check under
   `exactOptionalPropertyTypes`; the template wraps them in one commented
   `plugin()` adapter.
4. The worker build follows Vite's `build.sourcemap`: with `"hidden"` it
   writes `dist/sw.js.map` without a comment pointing at it. Delete maps
   before deploying (topic `vite`).
5. vite-plugin-pwa 2.0.0 on Vite 8.4.6 prints "`inlineDynamicImports`
   option is deprecated" while building the worker. It comes from the
   plugin's own build options; the build is correct. Do not try to fix
   it in the app config.

## Four tsconfig programs

1. `tsconfig.app.json`: the page; `lib` `["esnext", "dom", "dom.iterable"]`,
   `types` `["vite/client", "vite-plugin-pwa/vanillajs"]` (the latter
   types `virtual:pwa-register`), `allowArbitraryExtensions` for the
   generated `pwa-prompts.module.d.css.ts` (`references/css/tooling.md`);
   excludes `src/pwa/sw.ts` and the tests.
2. `tsconfig.test.json`, copied from `templates/vite/tsconfig.test.json`:
   the tests that Vitest runs, with the DOM, `vite/client` and `node`
   types. The test program of the topic `vite`, unchanged.
3. `tsconfig.sw.json`: the worker; `lib` `["esnext", "webworker"]`,
   `types: []`, files `sw.ts` and `sw-env.d.ts`. The modules `sw.ts`
   imports are checked here too, so they cannot use DOM-only APIs.
4. `tsconfig.node.json`: `vite.config.ts` and `vitest.config.ts`; `types`
   `["node"]`, no DOM: Vite and Vitest run them on Node
   (`references/vite/project-setup.md`).
5. `tsconfig.json` references the four; check with `bun run typecheck`
   ("No type errors in 44 files across 4 projects"). The command, and why
   `tsc --noEmit` at this root checks nothing:
   `references/typescript/compiler-config.md`, "The type check command".
   A type error in a unit, browser or type test, a helper in `src/test/`,
   `vite.config.ts` or `vitest.config.ts` was each reported (checked).
   The earlier layout checked the tests in one program with `dom` and
   `bun` types, where a test that used both `Bun` and `document` passed;
   now `Bun` in a test is an error.
6. Never put `dom` and `webworker` in one program, also not with a
   `/// <reference lib="webworker" />`. With `skipLibCheck: true`, as in these
   templates, TypeScript 7.1.2 reports nothing and `document` in the worker
   passes; without it there are hundreds of duplicate declarations (run).
7. Missing types are declared, not cast: `pwa-dom.d.ts`
   (`BeforeInstallPromptEvent`, `SyncManager`, `navigator.standalone`) and
   `sw-env.d.ts` (`SyncEvent`, the `sync` event map entry).

## Registration and the React prompts

1. `main.tsx` creates the stores once, outside React:
   `createUpdateController(registerSW, browserEnvironment())` and
   `createConnectivity(openOutbox, browserConnectivity(), {
   sessionUser })`. The page then calls `showOwner` when it knows its user
   ([offline-data.md](offline-data.md), "Whose write it is").
2. The stores expose `subscribe` and `getSnapshot`; components read them
   with `useSyncExternalStore(store.subscribe, store.getSnapshot,
   store.getSnapshot)`. One store, any number of readers; no effect that
   registers twice under StrictMode.
3. The plugin also has `useRegisterSW` in `virtual:pwa-register/react`;
   its options are not reactive. The store over the plain `registerSW` is
   the default here: a unit test drives it with a fake `registerSW`.
4. `UpdatePrompt` and `OfflineIndicator` are styled by
   `pwa-prompts.module.css` over the project's tokens (plain CSS, the
   topic `shadcn-base-ui` for the design system). The update prompt is a
   polite status region with two buttons, not a dialog.

## The push server, a package on Bun

The push server runs on Bun and its test starts a fake push service with
`Bun.serve`, so it cannot share the front end's runner: one runner per
package (`references/vitest/overview.md`). It lives in `server/`, a package
of its own:

1. `server/package.json` with the scripts `"typecheck": "bun check"` and
   `"test": "bun test"`, and `server/tsconfig.json` copied from
   `templates/typescript/tsconfig.app.json` (Bun types, no DOM). Its
   `import type` of `../src/pwa/push-message.ts` brings that one file into
   the server program, so a change of the payload is checked on both
   sides. Copy `templates/hono/error-body.ts` next to `push-server.ts`, which
   imports it.
2. Run its checks inside it: `cd server && bun run typecheck && bun run test`.
   The root never runs them: its Vitest projects include only `src/` and
   `plugins/`, and `bun test` at the root stops at the guard of the topic
   `vitest` (`templates/vitest/bun-test-guard.ts`). The guard in the root
   `bunfig.toml` does not apply inside `server/` (checked with Bun 1.5.0:
   the server tests passed there).

The module itself:

1. `push-server.ts` exports `pushRoutes(store, userOf)` (a Hono app with
   `POST` and `DELETE /subscriptions`, validated with Zod) and
   `sendToUser(store, userId, message, vapid)`. Mount the routes behind
   the app's auth middleware (topic `hono`):
   `app.route("/api/push", pushRoutes(store, (c) => c.var.user.id))`.
2. VAPID keys come from the environment, parsed once at start with the
   env schema of the topics `zod` and `bun`. Only the public key reaches
   the client, as a `VITE_` variable or from an endpoint.
3. Replace `createMemorySubscriptionStore` with the database; keep the
   upsert by endpoint and the delete on 404 and 410.

## Development and the dev server

1. Develop the UI with `vite` (dev server) and no worker. Test offline,
   updates and push with `vite build && vite preview` on `localhost`,
   which is a secure context.
2. `devOptions.enabled: true` registers a worker in the dev server; with
   `injectManifest` it then also needs `devOptions.type: "module"`, and
   `devOptions.navigateFallback: "index.html"` for the template's worker, which
   otherwise throws `non-precached-url` and does not register (run). A
   worker in development serves stale code between edits; use it only to
   debug the worker itself, and unregister it afterwards.
3. Rebuilding and re-registering within a minute can make workbox-window
   treat the new worker as external and show the wrong prompt
   (plugin documentation). Wait or reload twice when testing updates.

## The build and its checks

```bash
bun run build            # bun run typecheck, then vite build
bun <skill>/scripts/pwa/manifest-audit.ts --dist dist
bun <skill>/scripts/pwa/precache-audit.ts --dist dist --max-total 3000000
bun run test             # Vitest
cd server && bun run typecheck && bun run test
```

Run the audits in CI after the build: both read only `dist`. The topic
`vite` adds `bundle-leak-scan.ts` for secrets in the bundle. Run it last,
after the source maps (`build.sourcemap: "hidden"` in the template) are
uploaded to error tracking and `dist/**/*.map` is deleted
(`references/vite/build.md`, "Source maps"): before that it reports each
`.map` file as an error. Checked on the PWA templates as copied: three
`source-map` errors with the maps, none after deleting them.

## Version notes

1. vite-plugin-pwa 2.0.0 (October 2026): its only listed changes are
   accepting `@vite-pwa/assets-generator` 2 and a Node 20.19 minimum.
   Vite 8 support arrived in 1.3.0, together with the `onNeedReload`
   callback. The documentation site's change log stops before 1.0 and
   some pages still show older defaults; read the types in
   `node_modules/vite-plugin-pwa/dist/index.d.ts`.
2. Workbox 7.4.1 changed dependencies only; the APIs are those of 7.x.
3. web-push 4.0.0 (November 2026) moved to ESM with named exports and
   class syntax; see [push-notifications.md](push-notifications.md).
4. `@types/web-push` is still 3.6.4.
