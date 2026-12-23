# Common errors and their fixes

Read this when Vite prints an error or a warning, or when the app behaves
differently in dev, in the build or after a deploy. Find the message or
the symptom, apply the fix, then read the linked file for the reason.
Every quoted message was produced with Vite 8.4.5 unless marked as taken
from the documentation.

## Contents

- How to read a Vite failure
- Starting the dev server
- In the browser during development
- Building
- After a deploy
- Types
- When nothing matches

## How to read a Vite failure

1. **Find the phase**: config loading, dependency pre-bundling, a module
   transform (names a plugin: `[plugin vite:css]`), bundling (a Rolldown
   code in brackets: `[MISSING_EXPORT]`), or run time in the browser.
2. **Read the dev server log, not only the browser.** Transform errors
   and forwarded browser errors appear there with the source location.
3. **Reproduce in both modes.** A failure only in dev points at the
   pre-bundle, the resolver or `server` options; only in the build at
   Rolldown, CommonJS interop or minification.
4. **Clear caches only as a test, not as the fix.** `vite --force`
   rebuilds the pre-bundle; if that fixes it, find out what changed
   without invalidating it (dependencies.md).

## Starting the dev server

| Message or symptom | Fix | Read |
| --- | --- | --- |
| `Found another Vite dev process for this project at http://localhost:5173/ (PID n)` | Use the running server at that URL | dev-server.md |
| `Error: Port 5173 is already in use` | Free the port or use the running server | dev-server.md |
| `envPrefix option contains value '', which could lead unexpected exposure of sensitive information.` | Remove `envPrefix: ""` | env-and-modes.md |
| `You or a plugin you are using have set optimizeDeps.esbuildOptions but this option is now deprecated` | `optimizeDeps.rolldownOptions` | upgrading.md |
| `This package is ESM only but it was tried to load by require` (documentation) | `"type": "module"`, or `vite.config.mts` | config.md |
| `ENOSPC: System limit for number of file watchers reached` (documentation) | Raise the inotify limit, or `server.watch.ignored` | dev-server.md |
| A value from `.env` is `undefined` inside `vite.config.ts` | `loadEnv` in the function form | config.md |

## In the browser during development

| Message or symptom | Fix | Read |
| --- | --- | --- |
| `Failed to resolve import "@/x.ts" from "src/a.ts". Does the file exist?` (while the build passes) | `resolve.tsconfigPaths: true`, or `package.json` `imports` | config.md |
| `Blocked request. This host ("x") is not allowed.` | Add the exact host to `server.allowedHosts` | dev-server.md |
| 403 for `/.env` or a file outside the workspace | Intended; `server.fs.allow` for a real folder | dev-server.md |
| 502 for `/api/...`, `http proxy error` and `ECONNREFUSED` in the log | Start the backend; match the proxy `target` | dev-server.md |
| The page reloads right after start; `optimized dependencies changed. reloading` in the log | `optimizeDeps.include` | dependencies.md |
| `504 (Outdated Optimize Dep)` | Reload; `include` the late package | dependencies.md |
| `The file does not exist at "..." which is in the optimize deps directory` | `optimizeDeps.exclude` for that ESM package | dependencies.md |
| `Could not Fast Refresh (export ...)`, then a full reload | One component per module, no mixed exports | dev-server.md |
| `Module "fs" has been externalized for browser compatibility` | Browser build of the package, or move the code to the server | dependencies.md |
| `Invalid hook call` | Two copies of React; fix versions, `resolve.dedupe` | dependencies.md |
| `Element type is invalid ... got: object` or `x is not a function` from a package | CommonJS default import | dependencies.md |
| `import.meta.env.X` is `undefined` | Add the `VITE_` prefix if it is public | env-and-modes.md |
| `Assets in public directory cannot be imported from JavaScript` | Move the file to `src/`, or use its root URL | assets-and-workers.md |
| An edited file in `node_modules` has no effect | Patch through the package manager; `vite --force` | dependencies.md |

## Building

| Message or symptom | Fix | Read |
| --- | --- | --- |
| `Invalid value for "output.manualChunks": the object form is not supported. Use "output.codeSplitting.groups" instead.` | Move to `codeSplitting.groups` | build.md |
| `[INEFFECTIVE_DYNAMIC_IMPORT] ... dynamic import will not move module into another chunk` | Import the module one way only | build.md |
| `(!) Some chunks are larger than 500 kB after minification` | Route splitting, vendor group; do not just raise the limit | build.md |
| `[MISSING_EXPORT] "default" is not exported by "src/a.css"` | CSS Module (`.module.css`) or `?inline` | css.md |
| `Option "build.lib.name" is required when output formats include "umd" or "iife".` | `formats: ["es"]`, or a `name` | library-mode.md |
| `Failed to load transformWithEsbuild. It is deprecated and it now requires esbuild to be installed separately.` | Drop `build.minify: "esbuild"`, or install esbuild | upgrading.md |
| `[BUNDLER_INITIALIZE_ERROR] 'chrome111' is already specified.` | One version per browser in `build.target` | build.md |
| `plugin builtin:vite-json threw an error` after a custom loader | `moduleType: "js"` in the loader result | plugins.md |
| `ENOENT` or `Module not found` only on Linux CI | Wrong letter case in an import path | assets-and-workers.md |
| A production bundle contains development values | Bun loaded `.env.development`; `--no-env-file` or `env = false` | bun.md |
| A secret or the whole environment in `dist` | `VITE_` secret, `define` of `process.env`, or `public/`; rotate the secret | env-and-modes.md |
| Type errors exist but the build is green | No type check in `build`, or `tsc --noEmit` at a solution root | project-setup.md |

## After a deploy

| Message or symptom | Fix | Read |
| --- | --- | --- |
| `TypeError: Failed to fetch dynamically imported module` | `no-cache` HTML, keep old assets, `vite:preloadError` reload | build.md |
| Blank page, CORS error for `file:///...` | Serve the build over HTTP | build.md |
| 404 for every asset under a sub-path | `base: "/sub/"` | build.md |
| Source maps or `.vite/manifest.json` reachable on the site | Delete them from the deploy; `bundle-leak-scan.ts` | build.md |
| Colours missing only in production | `light-dark()` lowered without `color-scheme` in a stylesheet | css.md |
| A style order differs from dev | CSS load order; use `@layer` | css.md |
| Old image after deploy | Public files are not hashed; import it | assets-and-workers.md |

## Types

| Message or symptom | Fix | Read |
| --- | --- | --- |
| `Cannot find module './logo.svg'` or `'./x.module.css'` | `vite/client` in `types` | project-setup.md |
| `Property 'VITE_Y' does not exist on type 'ImportMetaEnv'` | Declare it in `vite-env.d.ts`, or fix the name | env-and-modes.md |
| The `ImportMetaEnv` declaration has no effect | An `import` in `vite-env.d.ts` made it a module | env-and-modes.md |
| `styles.x` compiles but renders no class | CSS Module types do not list class names | css.md |

## When nothing matches

1. Run with `--debug` and a filter: `vite --debug transform`,
   `vite --debug hmr`, `vite --debug plugin-transform`.
2. Load `vite-plugin-inspect` and look at the module after each plugin.
3. Make the smallest reproduction in an empty project with the same
   Vite version, then check the Vite issue tracker for the message.
4. Report what was tried and the exact message; do not disable a check
   or pin an old version to make the message go away.
