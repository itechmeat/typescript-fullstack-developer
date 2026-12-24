# Vite with Bun

Read this when a Vite project uses Bun to install packages, run scripts or
run Vite itself, or when a script calls the Vite JavaScript API. Checked
with Vite 8.4.6, Bun 1.5.0 and Node 26.15.1 on Linux. Bun itself
(lockfile, `bunfig.toml`, `bun run` and `bunx` flags) is the topic `bun`;
this file covers only how the two meet.

## Contents

- The default split of work
- Which runtime runs Vite
- `.env` files: the sharp edge
- Scripts that call the Vite API
- The lockfile and the pre-bundle
- Commands
- Errors and fixes

## The default split of work

Bun installs packages, runs `package.json` scripts and runs the type
check (`bun run typecheck`, which holds `bun check`). Vite runs on Node
when Node is installed, and so does Vitest, which tests the front end
(`references/vitest/overview.md`). The Vite
documentation names Node 20.19+ or 22.12+ as the requirement; Bun is not
a listed runtime, so Node is the supported path for the tool that builds
production code.

Where Node is not installed, Bun runs Vite well enough: dev server,
build, preview and the SSR middleware setup all worked under Bun 1.5.0
(checked). Use `--bun` there (see the next section) and run the
production build once under Node in CI before trusting a Bun-only setup.

## Which runtime runs Vite

The `vite` command is a script with a `#!/usr/bin/env node` line.

| Command | Runtime of Vite (checked) |
| --- | --- |
| `bun run build` with `"build": "vite build"` | Node, when installed |
| `bunx vite build` | Node, when installed |
| `bun --bun run build` | Bun |
| `bunx --bun vite build` | Bun |
| `bun node_modules/vite/bin/vite.js build` | Bun, and Bun loads `.env` files first |
| `bun build.ts` that imports `build` from `vite` | Bun, and Bun loads `.env` files first |

`bunx vite --version` prints the runtime, for example
`vite/8.4.6 linux-x64 node-v26.15.1`.

## `.env` files: the sharp edge

Vite gives the real environment priority over its `.env` files (a value
already in `process.env` is not overwritten). Bun, when it runs a file
directly, loads `.env`, `.env.development` (when `NODE_ENV` is not
`production`), `.env.local` and `.env.development.local` into
`process.env` before the file starts. Vite then sees those values as the
real environment.

Checked with `.env.development` holding `VITE_X=from-development` and
`.env.production` holding `VITE_X=from-production`:

| How the build started | Value in the production bundle |
| --- | --- |
| `bun run build`, `bunx vite build`, `bun --bun run build`, `bunx --bun vite build` | `from-production` (correct) |
| `bun build.ts` calling `build()` from `vite` | `from-development` (wrong) |
| `bun node_modules/vite/bin/vite.js build` | `from-development` (wrong) |
| `NODE_ENV=production bun build.ts` | `from-production` |
| `bun --no-env-file build.ts` | `from-production` |
| `bun build.ts` with `env = false` in `bunfig.toml` | `from-production` |

Rules:

1. **Start Vite through its command** (`vite` in a script, or `bunx vite`).
   That path does not load `.env` files in Bun 1.5.0.
2. **A Bun file that uses the Vite API needs `env = false` in
   `bunfig.toml`** (applies to every file Bun runs in the project) or
   `bun --no-env-file <file>` in its script. This covers build scripts
   and SSR dev servers (ssr.md). Plugin tests run under Vitest on Node,
   not Bun (plugins.md).
3. **When Bun loads the files, `.env.local` is among them**, and a
   server-only key in it becomes part of `process.env` of the Vite
   process. That does
   not publish it (the `VITE_` filter still applies), but a `define` of
   `process.env` would (config.md).
4. A behaviour of the runtime, not of Vite: after a Bun upgrade, run the
   table again for the project's own way of starting Vite.
   `scripts/vite/vite-audit.ts` reports files that import the Vite API and
   run under Bun without `--no-env-file` or `env = false`.

## Scripts that call the Vite API

```ts
import { build } from "vite";

await build({ mode: "production", logLevel: "warn" });
```

1. Run it with `bun --no-env-file scripts/build.ts`, or set `env = false`
   in `bunfig.toml`.
2. `build()` loads `vite.config.ts` unless `configFile: false` is passed.
3. It throws a `BundleError` in Vite 8; the individual errors are in its
   `errors` array.
4. The template plugin test calls `build()` under Vitest with
   `envDir: false` (`envFile` is deprecated in Vite 8.4) and passes values
   through options, not through `.env`
   files (plugins.md).

## The lockfile and the pre-bundle

1. Vite reads `bun.lock` to decide when to rebuild the dependency
   pre-bundle. An install that changes the lockfile rebuilds it at the
   next start.
2. `bun link` does not change the lockfile, so the pre-bundle keeps the
   old copy; restart with `vite --force` (dependencies.md).
3. Freeze the lockfile in CI (`bun ci`, the topic `bun`); a rewritten
   lockfile changes the pre-bundle and the build input.

## Commands

| Task | Command |
| --- | --- |
| New project | `bunx create-vite@9.4.2 web --template react-ts --no-interactive` |
| Add Vite | `bun add -d vite@~8.4.6 @vitejs/plugin-react` |
| Dev server | `bun run dev` |
| Type check | `bun run typecheck` (`references/typescript/compiler-config.md`) |
| Tests | `bun run test` (Vitest on Node; bare `bun test` is Bun's runner) |
| Build | `bun run build` (never bare `bun build`: that is Bun's bundler) |
| Preview | `bun run preview` |
| Force a new pre-bundle | `bunx vite --force` |
| Without Node | `bun --bun run dev`, `bun --bun run build` |

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Development values in a production bundle | Bun loaded `.env.development` for a file that calls the Vite API | `--no-env-file` or `env = false` |
| `bun build` produced files in an unexpected place, Vite never ran | Bare `bun build` is Bun's bundler | `bun run build` |
| Behaviour differs between a developer machine and CI | One runs Vite on Bun, the other on Node | Same command and runtime in both; check with `bunx vite --version` |
