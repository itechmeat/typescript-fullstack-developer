# Static assets, the public folder, workers and WebAssembly

Read this when importing an image, a font, a text file or any non-code
file, when deciding between `src/` and `public/`, or when adding a web
worker or a `.wasm` module. Checked against Vite 8.4.5 and TypeScript
7.1.2.

## Contents

- Imported assets
- Import queries
- URLs built at run time
- The public folder
- Choosing between them
- Web workers
- WebAssembly
- Errors and fixes

## Imported assets

```ts
import logoUrl from "./logo.svg";
```

1. The import gives a URL string: `/src/logo.svg` in dev,
   `/assets/logo-<hash>.svg` in the build. The hash changes with the
   content, so the file can be cached forever.
2. A file under `build.assetsInlineLimit` (4096 bytes) is inlined as a
   `data:` URL instead. A strict Content Security Policy must then allow
   `data:` for `img-src` and `font-src`, or set the limit to `0`. Never
   allow `data:` for `script-src`.
3. `url()` in CSS and `src`/`href` in `index.html` are handled the same
   way: hashed, rebased and inlined by the same rule.
4. Common image, media and font types are assets by default. Other
   extensions need `assetsInclude: ["**/*.gltf"]`, or the `?url` query.
5. Write imports with the exact case of the file name. macOS and Windows
   forgive a wrong case; the Linux CI build fails with `ENOENT`.

## Import queries

| Import | Gives | Use for |
| --- | --- | --- |
| `./file.ext?url` | The URL, also for types Vite does not know | Worklets, files a library fetches itself |
| `./file.ext?raw` | The content as a string | Shaders, templates, SVG markup to inline |
| `./file.ext?inline` / `?no-inline` | URL, forced inline or forced file | Overriding the size rule for one file |
| `./style.css?inline` | The processed CSS as a string, not injected | Shadow DOM, a style string for a web component |
| `./worker.ts?worker` | A constructor of a `Worker` | See "Web workers" |

All of them are typed by `vite/client` (project-setup.md). A default import
from a plain `.css` file type checks but fails the build with
`[MISSING_EXPORT] "default" is not exported`; use `?inline` for the string.

## URLs built at run time

```ts
const icon = (name: string): string => new URL(`./icons/${name}.svg`, import.meta.url).href;
```

1. Vite rewrites this pattern at build time and bundles every file the
   template can match in that folder (one level; no subfolders).
2. The string must be a literal or a template literal. With a variable
   path (`new URL(path, import.meta.url)`) Vite leaves the code alone
   and the file is not in the build.
3. It does not work in server-side rendering: `import.meta.url` means a
   file path on the server.
4. For a set of files, `import.meta.glob<string>("./icons/*.svg", { query: "?url", import: "default", eager: true })`
   gives a record from path to URL of every match. Look a name up in it
   and handle the miss; the arguments must be literals.

## The public folder

`public/` (option `publicDir`) is served at `/` in dev and copied to the
root of `dist` unchanged.

1. **Reference its files by absolute path**: `public/robots.txt` is
   `/robots.txt`. Never write `/public/robots.txt`, and never import a
   public file from JavaScript: for a path through `public/` the dev server
   warns `Assets in public directory cannot be imported from JavaScript`,
   `import x from "/file.svg"` passes silently, a script fails.
2. **No hash, no processing.** A changed file keeps its name; caches keep
   the old copy until they expire. Serve public files with a short cache
   lifetime.
3. **No filter.** The dev server's `fs.deny` list does not apply, and the
   build copies everything. Checked: a `public/.env.backup` was copied to
   `dist` and served by `vite preview` with 200. Keep dotfiles, keys,
   source files and backups out of `public/`; `scripts/vite/vite-audit.ts`
   reports them.
4. With a `base` other than `/`, write public URLs in code as
   `` `${import.meta.env.BASE_URL}robots.txt` ``. The value is replaced
   only when written exactly so (`import.meta.env.BASE_URL`, not
   `import.meta.env["BASE_URL"]`).

## Choosing between them

The default is an import from `src/`. Use `public/` only for a file that:

1. is never referenced from code (`robots.txt`, `.well-known/` files);
2. must keep its exact name (`favicon.ico`, a service worker that must sit
   at the root to control it);
3. is requested by a URL that something outside the bundle builds.

An import is checked at build time (a missing file fails the build), is
cache-busted, and can be optimized by plugins. A public file is none of
these.

## Web workers

```ts
const worker = new Worker(new URL("./solver.worker.ts", import.meta.url), { type: "module" });
```

1. **The constructor form is the default.** It is the standard syntax and
   the documentation recommends it. Vite detects it only when
   `new URL(...)` is written directly inside `new Worker(...)` and the
   options are literals.
2. `import Solver from "./solver.worker.ts?worker"` then `new Solver()`
   is the alternative when the constructor must be passed around.
   `?worker&inline` embeds the worker as base64 in the importing chunk;
   avoid it, the worker code then loads with that chunk instead of on
   demand and is cached with it.
3. **Worker plugins are separate.** `plugins` apply to workers in dev
   only; for the build, list them again in `worker.plugins`, as a
   function that returns new plugin instances.
4. **`worker.format`** is `"iife"` by default. In Vite 8.4.5 a dynamic
   `import()` inside an `iife` worker is inlined into the worker file; with
   `worker.format: "es"` it stays a separate chunk. Choose `"es"` when the
   worker imports code lazily and the targets support module workers.
5. **Types.** A worker file runs in a worker global scope. Give worker
   files their own tsconfig with `"lib": ["esnext", "webworker"]`, or
   type `self` in the file; the DOM library of the app tsconfig
   describes a window, not a worker.
6. Messages cross a structured-clone border: functions, class instances
   and DOM nodes do not survive. Parse incoming messages with the same
   schema rules as any border (topic `zod`).

## WebAssembly

1. `import { add } from "./add.wasm"` instantiates the module and gives
   its exports (Vite 8, the ES module integration proposal). It is an
   async module, so it needs top-level `await` in the targets. TypeScript
   needs `allowArbitraryExtensions` and an `add.d.wasm.ts` next to the
   file.
2. `import init from "./add.wasm?init"` gives a function that returns the
   instance; use it when the import object or the moment of loading
   matters.
3. In a server-side build both forms rely on `node:fs`, so they work only
   on runtimes with Node compatibility.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Cannot find module './x.svg'` (type error) | `vite/client` types missing | project-setup.md |
| Image works locally, 404 in CI or production | Wrong letter case in the import, or a `/public/` prefix | Match the file name; drop `/public` |
| `Assets in public directory cannot be imported from JavaScript` | Import of a file in `public/` | Move it to `src/`, or use its URL `/file.ext` |
| A dynamic `new URL(path, import.meta.url)` 404s after build | The path is not a literal | Template literal with a fixed folder, or `import.meta.glob` |
| Old file served after deploy | Public files are not hashed | Import it from `src/`, or a short cache lifetime |
| CSP blocks an inlined image or font | `data:` URL from `assetsInlineLimit` | Allow `data:` for images and fonts, or set the limit to `0` |
| A worker plugin works in dev, not in the build | Plugin only in `plugins` | Add it to `worker.plugins` |
