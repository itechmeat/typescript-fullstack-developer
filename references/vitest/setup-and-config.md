# Setup and configuration

Read this when adding Vitest to a project, writing or changing its
config, splitting tests into projects, choosing an environment, or when a
config option seems to have no effect. Facts checked on Vitest 5.1.2.

## Contents

- Install
- Where Vitest runs
- The config file
- Projects
- Environments
- Setup files and global setup
- The time zone and other state of the run
- TypeScript
- Files Vitest writes
- Errors and fixes

## Install

```bash
bun add -d vitest vite
bun add -d @vitest/coverage-v8                              # coverage
bun add -d @vitest/browser-playwright playwright vitest-browser-react  # components
```

1. **`vitest` and its coverage, browser and `ui` packages have one version.**
   Each declares `vitest` 5.1.2 exactly as a peer; the lint plugin does not.
   Upgrade them together; `scripts/vitest/vitest-audit.ts` reports a mismatch.
2. **`vite` is a peer dependency since 5.0** (Vite 6.4, 7 or 8). Bun
   installs peers on its own; list `vite` anyway, so the app and the tests
   use the version the project chose.
3. **Node 22.12 or newer** runs Vitest 5.1; its `engines` field accepts
   `^22.12.0 || ^24.0.0 || >=26.0.0`, so the odd releases 23 and 25 are
   outside it. Pin the Node version in CI.
4. Install the coverage and the browser provider explicitly. For a missing
   one Vitest shows a prompt, which an agent or a CI job cannot answer.

## Where Vitest runs

1. **Bun installs, Node runs.** The `vitest` program starts with
   `#!/usr/bin/env node`, so `bun run test` runs it on Node. That is the
   runtime Vitest 5 is built and documented for.
2. **`bun test` is a different runner.** It ignores `vitest.config.ts`,
   maps `vitest` imports onto Bun's runner and runs most Vitest files
   under other rules; browser files fail. Copy the guard
   `templates/vitest/bun-test-guard.ts` to the root and add to `bunfig.toml`:

   ```toml
   [test]
   preload = ["./bun-test-guard.ts"]
   ```

   A `bun test` started in that folder then stops with "Run `bun run
   test`". Bun reads `bunfig.toml` only from the folder it starts in, so a
   run from a sub-folder or from the root of a monorepo is not stopped.
3. `bunx --bun vitest` runs Vitest on Bun. Do not use it: Vitest's
   `engines` field names Node only, its documentation says v8 coverage does
   not work on Bun, and the rules of this folder were checked on Node.
4. Code that imports `bun:*` modules or uses `Bun.*` cannot be tested by
   Vitest on Node. Test that package with Bun's runner (the topic `bun`).

## The config file

1. **Lookup.** In the project root, `vitest.config.{ts,mts,cts,js,mjs,cjs}`
   first, then `vite.config.*`. Since 5.0 Vitest no longer looks in parent
   folders; from a sub-folder pass `--config ../vitest.config.ts`.
2. **A `vitest.config.ts` replaces `vite.config.ts`; it does not extend
   it.** When the app has a Vite config, merge it, or the tests lose the
   app's plugins and aliases:

   ```ts
   import { defineConfig, mergeConfig } from "vitest/config";
   import viteConfig from "./vite.config.ts";

   export default mergeConfig(viteConfig, defineConfig({ test: { /* ... */ } }));
   ```

   When it exports a function, `mergeConfig` refuses it; call it:
   `defineConfig(async (env) => mergeConfig(await viteConfig(env), { test: {} }))`.

   A project without a Vite config starts from
   `templates/vitest/vitest.config.ts`, which declares its plugins itself.
3. **The settings every project gets** (all in the template):

   | Setting | Why |
   | --- | --- |
   | `restoreMocks: true` | A `vi.spyOn` spy is otherwise still active in the next test |
   | `unstubEnvs: true`, `unstubGlobals: true` | `vi.stubEnv` and `vi.stubGlobal` otherwise last until the file ends |
   | `expect: { requireAssertions: true }` | A test without an assertion fails instead of passing. The CLI flag `--expect.requireAssertions` works as well (5.1.2); the config holds for every run. Only `expect` counts: a fast-check property with a boolean predicate fails with "expected any number of assertion, but got none"; write the predicate with `expect` inside |
   | `process.env.TZ = "UTC"` at the top | Dates format the same on every machine |
   | `coverage.include` | Untested files count in the total |

   `clearMocks` is already `true` by default since 5.0. Leave `globals`
   at `false` and import `describe`, `test`, `expect` and `vi` from
   `vitest`: the source of each name stays visible and no global types are
   needed.
4. **`include` defaults to `**/*.{test,spec}.?(c|m)[jt]s?(x)` and
   `exclude` to `node_modules` and `.git` only.** A compiled
   `dist/x.test.js` runs a second time. Narrow `include` to the source
   folders, as the template does.
5. **Type check the config.** Removed options such as
   `environmentMatchGlobs`, `poolMatchGlobs`, `minWorkers` and
   `coverage.all` are ignored at run time without a message in 5.1.2;
   `tsc` refuses them. `workspace` stops the run with an error;
   `poolOptions` and `cache.dir` print a DEPRECATED line and do nothing.
   `assets/vitest/audit-rules.json` lists them all.
6. Vitest sets `process.env.VITEST`, and `mode` is `test`, so a shared
   `vite.config.ts` can branch on them.

## Projects

One process, several configurations: unit tests on Node and component
tests in a browser, or one project per package of a monorepo.

1. **Inline projects inherit the root config since 5.0** (`extends: true`
   is the default). Arrays such as `setupFiles` are appended, not
   replaced. `name` and `projects` are never inherited; the root
   `globalSetup` is not inherited (it already runs once); a project's own
   `tags` replace the inherited list. Write `extends: false` to opt out.
2. **Projects referenced as files or folders inherit nothing.** Share
   options through a `vitest.shared.ts` merged with `mergeConfig` and
   write the project with `defineProject`, which refuses root-only
   options in its types. Never merge the root config itself: since 5.0 its
   `projects` field turns the project into a container of nested projects.
3. **Root-only options**: `coverage`, `reporters`, `resolveSnapshotPath`,
   `attachmentsDir`. In a project they are not applied; the types refuse
   the first three, `attachmentsDir` is ignored without a message.
4. Every project needs a unique `name`. Inline projects that do not change
   the Vite config share one Vite server (`sharedViteServer`, on by
   default), so shared files are transformed once.
5. The root config is not a project. With `projects` set, a file that no
   project includes does not run.
6. `process.cwd()` in every project is the folder Vitest was started in,
   not the project's root. Resolve paths from `import.meta.dirname`.
7. Select projects with `--project <name>` or `-p` (new in 5.0), with `*`
   wildcards and `!` exclusions: `-p 'unit*' -p '!unit (browser)'`.

## Environments

| Code under test | Where it runs |
| --- | --- |
| Server code, libraries, pure logic | `environment: "node"` (the default) |
| Components, anything that renders, CSS, focus, layout | Browser mode ([browser-mode.md](browser-mode.md)) |
| Code written for an edge runtime | `edge-runtime` |

`jsdom` and `happy-dom` emulate a DOM in Node. They have no layout, a
partial CSS cascade and no real events: a component that passes there can still be broken
in a browser. When the developers chose one, use it, and say what such a test cannot show.
Where nobody chose, take one only for a little DOM-touching code in a package without a
browser project, in tests that assert no layout or style. One file can opt in with a
`// @vitest-environment happy-dom` comment at its top.

## Setup files and global setup

1. **`setupFiles`** run in the worker before each test file, so hooks
   they register apply to every test. Keep them small: their cost is paid
   per file, and editing one reruns the whole suite in watch mode.
2. **`globalSetup`** runs once in the main process before any worker and
   its `teardown` after the run. It shares nothing with tests except
   values passed through `provide`; see
   [fixtures-and-hooks.md](fixtures-and-hooks.md).
3. Do not import the code under test in a setup file: it keeps the real
   modules it was loaded with, whatever a test file mocks.

## The time zone and other state of the run

1. **Vitest does not fix the time zone.** Tests run in the machine's
   zone. Set `process.env.TZ = "UTC"` at the top of the config: it runs in
   the main process before workers start, so every pool sees it.
   `test.env: { TZ }` works in `forks` (the default pool) but not in
   `threads` or `vmThreads`, where Node applies `TZ` only from the main
   thread.
2. `NODE_ENV` and `import.meta.env.MODE` are `test` during a run.
3. The environment variables of the shell reach the tests. Run tests
   from a shell without production secrets.

## TypeScript

1. Keep `vitest.config.ts` and every test file inside the `include` of a
   tsconfig that `bun run typecheck` checks, and run that script in the
   gate. Vitest strips types and never reports a type error, except in
   the typecheck mode ([type-tests.md](type-tests.md)). A file outside
   every `include` is never checked and the check still passes. In a
   Vite project the tests have their own program,
   `templates/vite/tsconfig.test.json`, and the config is in
   `tsconfig.node.json` (`references/vite/project-setup.md`).
2. Imports of CSS Modules and `import.meta.env` need the types
   `vite/client`; component tests need the DOM library and the JSX
   setting; tests that read files need the `node` types. Not `bun`:
   Vitest runs on Node, where `Bun` does not exist. The compiler options
   themselves are the topic `typescript`.
3. Custom matchers are declared on the `Matchers<R, T>` interface of the
   module `vitest` since 5.0 (`R` the return type, `T` the received type).
   Declarations on the global `jest.Matchers` are no longer read.

## Files Vitest writes

| Path | What | In git |
| --- | --- | --- |
| `.vitest/` | JSON, JUnit, HTML and blob reports, attachments, failure screenshots, traces (since 5.0) | No: add `.vitest` to `.gitignore` |
| `coverage/` | Coverage reports | No |
| `__snapshots__/` | Snapshot files | Yes |
| `__screenshots__/` | Reference screenshots of `toMatchScreenshot` | Yes |
| `node_modules/.vitest-cache` | Transformed modules (`fsModuleCache`, on by default since 5.0) | No |
| `node_modules/.vite/vitest` | Results cache: order of files, `--last-failed` | No |

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Tests pass under `bun test`, fail under `bun run test` | Two runners | Run `bun run test`; preload the guard |
| An option has no effect, no message | Removed option | `bun run typecheck` with the config in a checked tsconfig; the audit script |
| `The test.workspace option was removed in Vitest 4` | Old config | `test.projects` |
| Aliases or the React plugin missing in tests | `vitest.config.ts` replaced `vite.config.ts` | `mergeConfig(viteConfig, ...)` |
| `Projects definition references a non-existing file` | A project config merged the root config | Merge a shared config, not the root |
| Dates differ between machines | Time zone not fixed | `process.env.TZ` at the top of the config |
| Tests in `dist/` run | Default `exclude` | Narrow `include` |
| Vitest asks to install a package | Provider not installed | `bun add -d` the provider |
