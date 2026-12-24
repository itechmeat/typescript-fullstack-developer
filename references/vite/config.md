# The configuration file

Read this when writing or changing `vite.config.ts`: its typing, its
shape, reading the environment in it, resolving imports, `define`, and
the order of plugins. Checked against Vite 8.4.6.

## Contents

- Shape and typing
- What runs where
- Reading values in the config
- Entries
- Resolving imports
- `define`
- Options that moved in Vite 8
- Errors and fixes

## Shape and typing

Start from `templates/vite/vite.config.ts`.

```ts
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
});
```

1. **`defineConfig` with an object is the default.** It types every
   option, and an object can be merged by other tools: Vitest merges a
   Vite config with `mergeConfig`, and that takes an object (the topic
   `vitest`).
2. **The function form only when the config must branch.**
   `defineConfig(({ command, mode, isSsrBuild, isPreview }) => ({ ... }))`.
   `command` is `"serve"` for `vite`, `vite dev` and `vite serve`, and
   `"build"` for `vite build`. `isSsrBuild` and `isPreview` may be
   `undefined` when another tool loads the config; compare them with
   `=== true`.
3. **`satisfies UserConfig`** is the equal alternative when a project
   avoids the helper; it checks the same keys.
4. **Type check the config.** `tsconfig.node.json` includes
   `vite.config.ts` (project-setup.md). An unknown key in an object
   literal is then a compile error instead of an option that silently
   does nothing.

## What runs where

1. The config file runs in the process that runs Vite, at every start
   and every restart. By default Vite bundles it with Rolldown into
   `node_modules/.vite-temp/` and imports the result.
2. `--configLoader native` imports the file directly with the runtime
   (Node 22.18 or newer, or Bun). It gives correct breakpoints in the
   config. It is planned to become the default in a later major.
3. Imports from the config are Node code. Never import browser code
   (`src/`) into it; share constants through a small module both can
   import, or through `define`.
4. A change to the config restarts the dev server. A change to a file the
   config imports does too.

## Reading values in the config

`.env` files are not loaded when the config runs. Vite loads them after
the config is resolved, because the files to read depend on `root`,
`envDir` and `mode`. So `process.env.APP_PORT` in the config sees only
the real environment of the process.

When a value from a `.env` file must shape the config, use the function
form and `loadEnv`:

```ts
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  return { server: { port: Number(env.APP_PORT ?? 5173) } };
});
```

The third argument is the prefix filter; `""` returns every key. Those
values stay in the config process. They reach the browser only through
`define` or the `VITE_` prefix (env-and-modes.md).

## Entries

1. **`index.html` is the entry by default.** Nothing to configure for a
   single-page app.
2. **Several pages:** list each HTML file in the top-level `input`,
   relative to the project root:
   `input: { main: "index.html", admin: "admin/index.html" }`. Vite writes
   `admin/index.html` to the same relative path in `dist` and ignores the
   key names for HTML entries.
3. **No HTML at all** (a backend renders the page, see build.md
   "Manifest"): `input: "src/main.ts"`. The top-level `input` is the
   default for `build.rolldownOptions.input`, `build.lib.entry`,
   `build.ssr` and `optimizeDeps.entries`, so it is written once.
4. Prefer the top-level `input` to `build.rolldownOptions.input`: the
   documentation recommends it because the dev server uses it too. When
   both are set, `build.rolldownOptions.input` wins for the build only.

## Resolving imports

The default is the `imports` field of `package.json`:

```json
{ "imports": { "#app/*": "./src/*" } }
```

`import { api } from "#app/api.ts"` then works in Vite (dev and build),
in TypeScript with `moduleResolution: bundler`, in Bun and in Node, with
no Vite option and no tsconfig `paths` (checked with Vite 8.4.6 and
TypeScript 7.1.2).

When a project already uses tsconfig `paths`:

1. Set `resolve.tsconfigPaths: true`. In Vite 8.4.6 `vite build`
   resolves `paths` even without it, but the dev server does not and
   fails with `Failed to resolve import "@/x.ts"`. A green build proves
   nothing about dev here.
2. The `vite-tsconfig-paths` plugin is not needed any more.
3. `paths` applies only to files the tsconfig includes. A CSS file that
   imports `@/x.css` must be matched by `include`, for example
   `"src/**/*.css"`.

`resolve.alias` remains for redirecting a package (`{ find: "lodash",
replacement: "lodash-es" }`). Alias to absolute paths only: a relative
replacement is used as written, not resolved against the config.

## `define`

`define` replaces an identifier with a constant at build time and defines
it as a global in dev.

```ts
define: { __APP_VERSION__: JSON.stringify(process.env.APP_VERSION ?? "dev") }
```

1. Values are code. A string needs `JSON.stringify`, or it becomes an
   identifier.
2. Declare each name for TypeScript in `vite-env.d.ts`:
   `declare const __APP_VERSION__: string;`
3. **Never define a whole object from the environment.**
   `define: { "process.env": process.env }` writes every variable of the
   build machine into the bundle. In a test build with Vite 8.4.6 the
   output held the full shell environment, API keys included. Define each
   key by name.
4. An object value is copied at each use; two uses are two objects (Oxc
   behaviour, Vite 8 migration guide).

## Options that moved in Vite 8

| Old | Now |
| --- | --- |
| `build.rollupOptions`, `worker.rollupOptions` | `build.rolldownOptions`, `worker.rolldownOptions` |
| `esbuild` | `oxc` |
| `optimizeDeps.esbuildOptions` | `optimizeDeps.rolldownOptions` |
| `output.manualChunks` (object) | `output.codeSplitting.groups` (an error now) |
| `server.hmr.port` and the other socket options | `server.ws` |
| `build.minify: "esbuild"` | the default `"oxc"` |

The old names still work as deprecated aliases, except the object form of
`manualChunks`, which fails the build, and `build.minify: "esbuild"`, which
fails unless `esbuild` is installed. `assets/vite/audit-rules.json`
holds the full list and `scripts/vite/vite-audit.ts` finds them.
Upgrading is in [upgrading.md](upgrading.md).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A value from `.env` is `undefined` in the config | `.env` files load after the config | `loadEnv(mode, process.cwd(), "")` in the function form |
| `Failed to resolve import "@/..."` in dev, build passes | tsconfig `paths` without `resolve.tsconfigPaths` | Set it, or move to `package.json` `imports` |
| Vitest loses aliases or plugins | `vitest.config.ts` replaces the Vite config | Merge them, see the topic `vitest` |
| `This package is ESM only but it was tried to load by require` | The config is loaded as CommonJS | `"type": "module"` in `package.json`, or name it `vite.config.mts` |
| A `define` constant is `undefined` in the browser | The value was a bare string, read as an identifier | `JSON.stringify(value)` |
