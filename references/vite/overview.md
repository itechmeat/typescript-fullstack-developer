# Vite: overview and workflow

Read this file first for any work that builds or serves a front end with
Vite. It gives the rules that always hold and says which other file of
the folder a task needs.

Every fact in this folder was checked against Vite 8.4 on 2026-12-23 with Rolldown 1.6.0, Lightning CSS 1.33.0,
`@vitejs/plugin-react` 6.4.0, React 19.3, TypeScript 7.1.2, Bun 1.5.0 and
Node 26.15.1, by running it in a scratch project or reading the Vite 8
documentation. On 8.4.6, released a day later, the templates and the facts that
its release notes touch were run again. A fact that holds for one version names it. When the
project uses an older Vite, check first: `bunx vite --version`, then
[upgrading.md](upgrading.md).

## Contents

- Which file to read
- Rules that always apply
- Tools of this topic
- Limits to state honestly

## Which file to read

| Read | When |
| --- | --- |
| [project-setup.md](project-setup.md) | Creating a project, the layout, the three tsconfig programs, `vite/client` types, the type check, scripts |
| [config.md](config.md) | `vite.config.ts`: typing, function form, `loadEnv`, entries and `input`, aliases and `imports`, `define`, renamed options |
| [dev-server.md](dev-server.md) | Starting the server as an agent, the API proxy, host and CORS security, HMR, file watching |
| [env-and-modes.md](env-and-modes.md) | Variables, `.env` files, modes and `NODE_ENV`, typing and checking variables, what must never reach the bundle |
| [assets-and-workers.md](assets-and-workers.md) | Imported assets and queries, `new URL`, the public folder, web workers, WebAssembly |
| [css.md](css.md) | Global CSS, CSS Modules, modern features and `cssTarget`, the CSS pipeline, ordering |
| [dependencies.md](dependencies.md) | Pre-bundling, `optimizeDeps`, CommonJS interop, linked packages, reload loops |
| [build.md](build.md) | Targets, chunks and `codeSplitting`, source maps, what is in `dist`, the manifest, `base`, failed chunk loads |
| [library-mode.md](library-mode.md) | Building a component library: externals, formats, CSS, declarations, `exports` |
| [ssr.md](ssr.md) | Server rendering with Vite's own API: middleware mode, two builds, externals |
| [plugins.md](plugins.md) | Choosing plugins, plugin order, writing and testing a small plugin, hook filters, environments |
| [performance.md](performance.md) | Measuring and fixing a slow dev server, first load, HMR or build |
| [bun.md](bun.md) | Which runtime runs Vite under Bun, the `.env` loading edge, scripts that call the Vite API |
| [upgrading.md](upgrading.md) | Moving to Vite 8 from 7 or 6, deprecations, the `future` option |
| [errors.md](errors.md) | An error message or a symptom, with the fix and the file that explains it |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

1. **Everything in the bundle is public.** A `VITE_` variable, a `define`
   value and every file in `public/` reach every visitor. Secrets stay on
   the server; never widen `envPrefix`, never `define` an environment
   object, and scan the build with `scripts/vite/bundle-leak-scan.ts`.
   The failure is a published key, found by someone else.
   See [env-and-modes.md](env-and-modes.md).
2. **Vite never checks types.** Oxc strips them, and a file with a type
   error runs and builds. The `build` script runs `bun run typecheck`
   first; what that script holds, and why `tsc --noEmit` checks nothing
   at a root that holds only `references`, is in
   `references/typescript/compiler-config.md`, "The type check command".
   Every source, test and config file belongs to one of the programs it
   checks. See [project-setup.md](project-setup.md).
3. **Dev and build are different pipelines.** Dev serves single modules
   with a pre-bundle of dependencies; the build bundles with Rolldown. A
   green build does not prove dev works (tsconfig `paths` resolve in
   8.4.6 builds and fail in dev), and a working dev server does not prove
   the build works. Run both before calling a change done.
4. **One dev server per project, on a fixed port.** `strictPort: true`;
   when Vite reports another dev process for the project, use its URL
   instead of starting a second one. See [dev-server.md](dev-server.md).
5. **Keep the dev server's defaults closed.** No `allowedHosts: true`, no
   `cors: true`, no `fs.strict: false`: each lets other web pages read
   the source. See [dev-server.md](dev-server.md).
6. **Start Vite through its command under Bun.** A Bun file that calls the
   Vite API loads `.env.development` first and can ship development
   values in a production build. Use `--no-env-file` or `env = false`.
   See [bun.md](bun.md).
7. **Use the Vite 8 names.** `rolldownOptions`, `oxc`,
   `codeSplitting.groups`, `server.ws`. Code from older guides uses names
   that are deprecated or fail. `scripts/vite/vite-audit.ts` lists them.
   See [upgrading.md](upgrading.md).
8. **Source maps and build metadata are not deployed.** `"hidden"` maps
   and `.vite/manifest.json` still sit in `dist`. See [build.md](build.md).
9. **A built-in feature before a plugin.** Each plugin slows every request
   and adds an upgrade risk. See [plugins.md](plugins.md).

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). Together they are
one working app: in an empty project with `vite`, `@vitejs/plugin-react`,
`vitest`, `@vitest/browser-playwright`, `playwright`, `react`,
`react-dom`, `zod`, `typescript`, `@types/node`,
`@types/react` and `@types/react-dom` they pass `bun run typecheck`, `bun run test` (Vitest 5.1.2,
12 tests) and `bun run build` as copied. The page itself needs
`VITE_API_BASE_URL=/api` and `VITE_RELEASE=dev` in `.env`: without them it is blank
and the build still passes. The header of each file says where
it goes. A Vite front end tests with Vitest, its plugins included: the
rule is `references/vitest/overview.md`, "Vitest or the Bun test runner".

| Template | For |
| --- | --- |
| `templates/vite/vite.config.ts` | The config: React, a fixed port, the API proxy for dev and preview, hidden source maps, a React chunk |
| `templates/vite/tsconfig.json`, `templates/vite/tsconfig.app.json`, `templates/vite/tsconfig.test.json`, `templates/vite/tsconfig.node.json` | The three programs of a Vite project under the strict compiler options: the app, its tests, the configs and plugins |
| `templates/vite/package-scripts.json` | Scripts with the type check inside `build`, `test` on Vitest, and a `package.json` `imports` alias |
| `templates/vite/index.html` | The HTML entry |
| `templates/vite/main.tsx` | The entry script: checks the public variables, reloads once after a failed chunk load |
| `templates/vite/vite-env.d.ts` | The public variables typed, unknown names refused (`strictImportMetaEnv`) |
| `templates/vite/client-env.ts`, `templates/vite/client-env.test.ts` | The public variables parsed once with Zod; refuses keys without the prefix |
| `templates/vite/subject-plugin.ts`, `templates/vite/subject-plugin.test.ts` | A small plugin (virtual module, hook filters) and its test through a real in-memory build |

Scripts (run with `bun <skill>/scripts/vite/<name>.ts`; each prints its
usage with `--help`; none changes anything; values of variables are never
printed):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/vite/vite-audit.ts` | Checks a project against this topic: Vite version and range, deprecated and unsafe config options, the type check in `build`, tsconfig setup, `.gitignore`, `public/`, secret-looking public variables, replaced packages, Vite API files run under Bun | 0 no error, 1 errors (or any finding with `--strict`), 2 input error |
| `scripts/vite/bundle-leak-scan.ts` | Scans `dist` for values of non-public variables, private keys, source maps, dotenv and source files, and build metadata | 0 no error, 1 errors, 2 input error |
| `scripts/vite/manifest-tags.ts` | Prints the stylesheet, script and modulepreload tags for entries of a build manifest, in the documented order | 0 printed, 2 input error |
| `scripts/vite/workspace.ts` | What the audits of vite, vitest, react and shadcn-base-ui share to read a workspace; a module, not a tool | - |

Asset: `assets/vite/audit-rules.json` holds the deprecated and unsafe
config patterns, replaced packages, the secret-name pattern and the file
patterns that both scripts read.

## Limits to state honestly

1. Facts hold for Vite 8.4.6 on Linux. Windows and macOS behaviour is
   taken from the documentation where it is mentioned.
2. HMR and Fast Refresh were observed in Chromium only.
3. The Environment API is a release candidate. Only the parts a plugin
   or a guide-level SSR setup needs are covered; framework-level use is
   not.
4. `vite-audit.ts` reads the config as text. A value computed at run time
   (an option built by a function, a config split over files) is not
   seen; it can neither prove a config safe nor run it. A folder or a prefix
   it cannot read is the warning `not-checked`.
5. `bundle-leak-scan.ts` finds only values it knows: those in `.env`
   files and named variables. A secret typed into the source by hand, or
   encoded by the code (base64, URL), is not found.
