# Building for production

Read this when building for deployment, choosing browser targets,
splitting chunks, configuring source maps, emitting a manifest for a
server, deploying under a sub-path, or handling a failed chunk load after
a deploy. Checked against Vite 8.4.6 and Rolldown 1.6.0.

## Contents

- What `vite build` does
- Browser targets
- Chunks and code splitting
- Source maps
- What lands in `dist`
- The manifest for a server
- Base path
- Failed chunk loads after a deploy
- Checking the build
- Errors and fixes

## What `vite build` does

1. Bundles from `index.html` (or the top-level `input`) with Rolldown,
   transforms with Oxc, minifies JavaScript with the Oxc minifier and CSS
   with Lightning CSS.
2. Writes hashed files to `dist/assets/` and the HTML to `dist/`.
3. Empties `dist` first when it is inside the project root.
4. Replaces `import.meta.env.*`, removes `if (import.meta.env.DEV)`
   branches, and copies `public/` unchanged.
5. Does not type check (project-setup.md) and adds no polyfills.

`vite preview` serves `dist` on port 4173 to look at the result. It is
not a production server.

## Browser targets

`build.target` defaults to `"baseline-widely-available"`: in Vite 8 that
is Chrome 111, Edge 111, Firefox 114, Safari 16.4 and iOS 16.4 (Baseline
Widely Available on 2026-01-01). Vite 7 had lower versions.

1. **Keep the default** unless the product names other browsers. Then
   set exact versions: `build.target: ["chrome120", "safari17"]`.
2. **Never `"esnext"` for a public site.** It skips lowering, and older
   browsers fail on syntax at load time.
3. Naming the same browser twice is an error in Vite 8:
   `[BUNDLER_INITIALIZE_ERROR] 'chrome111' is already specified`.
4. Syntax is lowered; APIs are not polyfilled. A missing API needs a
   polyfill imported by the app or the legacy plugin (plugins.md).
5. `build.cssTarget` follows `build.target`; see css.md.

## Chunks and code splitting

1. **Split by route with `import()`.** Every dynamic import becomes a
   chunk that loads on demand, with its CSS. Vite preloads the chunks a
   lazy chunk imports in parallel, so no request waterfall forms.
2. **A module both imported statically and dynamically is not split.**
   Rolldown warns `[INEFFECTIVE_DYNAMIC_IMPORT] ... dynamic import will
   not move module into another chunk`. Remove the static import or the
   dynamic one; the warning means the lazy loading does nothing.
3. **Group vendor code with `codeSplitting`**, not with `manualChunks`:

   ```ts
   build: {
     rolldownOptions: {
       output: {
         codeSplitting: {
           groups: [{ name: "react", test: /node_modules[\\/]react(-dom)?[\\/]/ }],
         },
       },
     },
   },
   ```

   Checked: this gave `assets/react-<hash>.js` of 218 kB next to a 3 kB
   app chunk, so an app change does not invalidate the cached React
   chunk. Use `[\\/]` for path separators so the pattern works on
   Windows. `priority` orders overlapping groups; `minSize` and `maxSize`
   bound them.
4. **The object form of `manualChunks` fails the build in Vite 8**, and
   the function form is deprecated. Move to `codeSplitting.groups`.
5. **`build.chunkSizeWarningLimit` (500 kB, uncompressed)** is a signal,
   not a target. Do not raise it to silence the warning; find what made
   the chunk big (a library imported in full, a missing `import()`).
6. `build.chunkImportMap: true` (experimental) keeps parent chunks cached
   when a child changes, through an import map. It needs
   `import.meta.resolve` in the targets. Leave it off by default.

## Source maps

| `build.sourcemap` | Effect | Use |
| --- | --- | --- |
| `false` (default) | No maps | Sites without error tracking |
| `"hidden"` | `.map` files written, no `sourceMappingURL` comment | The default with error tracking: upload the maps, then delete them from `dist` |
| `true` | Maps and the comment | Internal tools only: anyone can read the source |
| `"inline"` | Map inside each file | Never in production |

Checked: with `"hidden"` the `.map` files sit next to the chunks in
`dist/assets/`, and `vite preview` served them with 200. "Hidden" only
removes the comment. Deploying `dist` as it is publishes the source.
Delete `dist/**/*.map` after the upload step, and run
`scripts/vite/bundle-leak-scan.ts`, which reports maps left in `dist`.

## What lands in `dist`

Besides the HTML, chunks and assets, `dist` may hold:

| Path | When | Deploy it? |
| --- | --- | --- |
| `.vite/manifest.json` | `build.manifest: true` | No: the server reads it; it maps source paths |
| `.vite/ssr-manifest.json` | `build.ssrManifest: true` | No |
| `.vite/license.md` | `build.license: true` | Only when it should be public (pass `{ fileName: "licenses.md" }` to place it) |
| `*.map` | `build.sourcemap` | No, unless maps are public on purpose |
| everything from `public/` | always | Yes, after checking it |

Copy only what should be public. Exclude `.vite/` and `*.map` in the
deploy step, or move them out of `dist` after the build.

## The manifest for a server

When a backend renders the HTML (no `index.html` served by Vite), it
needs the hashed file names:

1. Set `input: "src/main.tsx"` and `build.manifest: true`.
2. Import `vite/modulepreload-polyfill` at the top of the entry, unless
   `build.modulePreload.polyfill` is `false`.
3. In production, read `dist/.vite/manifest.json` and emit, for the entry:
   the `<link rel="stylesheet">` of its `css` and of every chunk it
   imports (recursively), then the `<script type="module">` of its `file`,
   then optional `<link rel="modulepreload">` of each imported chunk.
   `scripts/vite/manifest-tags.ts` prints exactly these tags for a
   manifest and an entry, in that order. With `build.cssCodeSplit: false` the
   CSS is the entry `style.css`, which no chunk names; the script adds it.
4. In development, the page loads `http://localhost:5173/@vite/client` and
   the entry from the dev server instead. Set
   `server.origin: "http://localhost:5173"`, or imported images resolve
   against the backend. With React, the Fast Refresh
   preamble must come first; the Vite guide "Backend Integration" has the
   snippet.
5. Manifest keys are source paths relative to the root (`src/main.tsx`);
   shared chunks are keyed by `_` plus the file name.

## Base path

1. Under a sub-path set `base: "/app/"`. Vite rewrites asset URLs in
   JavaScript, CSS and HTML.
2. URLs built in code use `import.meta.env.BASE_URL`, written exactly so.
3. `base: "./"` makes URLs relative when the path is unknown at build
   time. It needs `import.meta` in the targets.
4. A key of `server.proxy` matches the requested URL, base included
   (dev-server.md).

## Failed chunk loads after a deploy

A user with the old HTML requests a chunk the new deploy deleted:
`TypeError: Failed to fetch dynamically imported module`.

1. Serve `index.html` with `Cache-Control: no-cache`, and hashed assets
   with a long immutable lifetime.
2. Keep the assets of the previous deploy for a while.
3. Reload once on the event Vite fires:

   ```ts
   window.addEventListener("vite:preloadError", (event) => {
     if (!navigator.onLine) return;
     event.preventDefault();
     window.location.reload();
   });
   ```

   The reload discards unsaved input; offline it would replace the app with
   the browser's error page. `templates/vite/main.tsx` also guards against a
   reload loop when the chunk is missing for another reason.

## Checking the build

```
- [ ] bun run build passes (type check included)
- [ ] no INEFFECTIVE_DYNAMIC_IMPORT or chunk size warning left unexplained
- [ ] bun <skill>/scripts/vite/bundle-leak-scan.ts --dist dist exits 0
- [ ] vite preview: the main routes load, the console is clean, a deep link works
```

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Invalid value for "output.manualChunks": the object form is not supported` | Vite 8 | `codeSplitting.groups` |
| `[INEFFECTIVE_DYNAMIC_IMPORT]` | Module imported statically and dynamically | Keep one kind of import |
| `(!) Some chunks are larger than 500 kB after minification` | A big dependency or no route splitting | `import()` per route, a vendor group |
| Blank page from `file://` with a CORS error | The build was opened as a file | Serve it: `vite preview` |
| 404 for assets under a sub-path | `base` not set | `base: "/sub/"` |
| `Failed to fetch dynamically imported module` after a deploy | Old HTML, deleted chunks | Cache rules and `vite:preloadError` |
| `Failed to load transformWithEsbuild` | `build.minify: "esbuild"` without esbuild | Remove the option |
| Works in `vite`, breaks in `vite build` | Different resolution or CommonJS interop | dependencies.md; config.md "Resolving imports" |
