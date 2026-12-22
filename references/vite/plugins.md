# Plugins: using them and writing a small one

Read this when adding a plugin, choosing between a plugin and a built-in
feature, or writing a plugin of a few hooks for one project: a virtual
module, a transform, an HTML change, a dev server middleware. Checked
against Vite 8.4.5, Rolldown 1.5.1 and `@vitejs/plugin-react` 6.4.0.

## Contents

- Before adding a plugin
- Plugins worth knowing
- Order and conditions
- Writing a plugin
- Hooks a project plugin uses
- Hook filters
- Environments
- Testing a plugin
- Errors and fixes

## Before adding a plugin

Vite covers many cases without one: TypeScript, JSX, CSS Modules, JSON,
`?raw` and `?url` imports, workers, WebAssembly, `import.meta.glob`,
environment variables, tsconfig `paths` (`resolve.tsconfigPaths`) and
license files (`build.license`). Each plugin adds work to every request
of the dev server and a dependency to upgrade with every major. Add one
only for a need the features list does not meet.

## Plugins worth knowing

Versions on 2026-12-21 and the Vite range they declare:

| Plugin | For | Note |
| --- | --- | --- |
| `@vitejs/plugin-react` 6.4.0 | React: Fast Refresh, the automatic JSX runtime, the React Compiler as an option | The default for React; `vite ^8` |
| `@vitejs/plugin-legacy` 8.2.6 | Browsers without native ES modules or with old syntax | Lowering to ES5 is not supported with Vite 8 |
| `@vitejs/plugin-basic-ssl` 2.3.0 | A self-signed HTTPS certificate in dev | For APIs that need a secure context on a LAN device |
| `vite-plugin-inspect` 12.1.0 | Shows each plugin's transform of each module at `/__inspect/` | Debugging plugins and slow transforms |
| `vite-plugin-checker` 1.1.0 | Type errors in the browser overlay | Optional; the build gate stays the type check command |

Not needed any more with Vite 8: `vite-tsconfig-paths` (use
`resolve.tsconfigPaths`), `@vitejs/plugin-react-swc` for speed
(`@vitejs/plugin-react` 6 runs no Babel by default: its only dependency is
`@rolldown/pluginutils`, and Babel is an optional peer for the React
Compiler), license plugins (`build.license`).
`assets/vite/audit-rules.json` lists such packages, and
`scripts/vite/vite-audit.ts` reports them.

A Rollup or Rolldown plugin often works in Vite as it is, unless it uses
`moduleParsed` or couples bundle and output hooks. A plugin needed only
in the build goes into `build.rolldownOptions.plugins`.

## Order and conditions

1. Order: aliases, plugins with `enforce: "pre"`, Vite core, plugins
   without `enforce`, Vite build plugins, `enforce: "post"`, then
   minify and manifest.
2. `apply: "serve"` or `apply: "build"` limits a plugin to one command; a
   function `apply(config, { command })` decides per run.
3. A falsy entry in `plugins` is ignored:
   `plugins: [react(), mode === "analyze" && inspect()]` needs the
   function form of the config.
4. A plugin added inside another plugin's `config` hook is not run; user
   plugins are resolved before that hook.

## Writing a plugin

A project plugin is a function that returns an object with a `name` and
hooks. Keep it in the project (`plugins/subject-plugin.ts`), included by
`tsconfig.node.json`; publish it only when two projects need it. Start
from `templates/vite/subject-plugin.ts`: a virtual module with build
information, with hook filters and a test.

```ts
import type { Plugin } from "vite";

export function subjectPlugin(): Plugin {
  return {
    name: "subject-plugin",
    resolveId: {
      filter: { id: /^virtual:subject$/ },
      handler: () => "\0virtual:subject",
    },
    load: {
      filter: { id: /^\0virtual:subject$/ },
      handler: () => ({ code: "export default 42;", moduleType: "js" }),
    },
  };
}
```

1. **A virtual module id gets a `\0` prefix when resolved.** Other plugins
   then leave it alone. In the browser it shows as
   `/@id/__x00__virtual:subject`.
2. **Return `moduleType: "js"`** from `load` or `transform` when the
   result is JavaScript for an id whose extension says otherwise. Rolldown
   and Vite pick a module type from the extension: a loader for
   `*.data.json` that returned JavaScript without it failed in
   `builtin:vite-json`; with it the build passed.
3. **Declare the virtual module for TypeScript** in a `.d.ts` of the app:
   `declare module "virtual:subject" { const value: number; export default value; }`.
4. **Make output deterministic.** A timestamp or a random value in a
   transform changes every build hash; take such values as options (the
   template takes a clock).
5. **Name it after the project**, not `vite-plugin-*`, unless it is
   published.

## Hooks a project plugin uses

| Hook | When | Use |
| --- | --- | --- |
| `config` | Before the config resolves | Return a partial config to merge |
| `configResolved` | After | Store the final config (`command`, `mode`) |
| `resolveId`, `load` | Per import | Virtual modules |
| `transform` | Per module | Change source code; return `{ code, map }` |
| `transformIndexHtml` | Per HTML entry | Inject tags or replace text; `order: "pre"` to run before Vite processes the HTML |
| `configureServer` | Dev server start | Add a middleware; return a function to add it after Vite's own |
| `configurePreviewServer` | Preview start | The same for `vite preview` |
| `closeServer` | Dev server stop or restart | Release what `configureServer` created |
| `hotUpdate` | A file changed | Custom HMR; replaces `handleHotUpdate` |
| `generateBundle` | Build only | Emit extra files with `this.emitFile` |

1. `configureServer` does not run in the build; guard other hooks that
   use the stored server.
2. `moduleParsed` and the output hooks (except `closeBundle`) do not run
   in dev.
3. Keep `config`, `configResolved` and `buildStart` fast: the dev server
   waits for them before serving.
4. A middleware is a Connect handler `(req, res, next)`. Call `next()` for
   requests it does not own.

## Hook filters

A hook written as `{ filter, handler }` is called only for matching ids or
code. Rolldown checks the filter in Rust and skips the call into
JavaScript for every other module.

1. `filter.id` takes a regular expression, a glob string, or
   `{ include, exclude }` of those; `resolveId` accepts no glob strings.
   Regular expressions see `/` as the separator on every system.
   `filter.code` takes a string or a regular expression the code must
   contain.
2. Anchor regular expressions (`/^virtual:subject$/`, `/\.txt$/`), or a
   filter for `x.ts` also matches `x.ts?raw`.
3. `withFilter(plugin, { transform: { code: "@" } })` (exported by `vite`)
   adds a filter to a third-party plugin that has none.

## Environments

Vite 8 runs one plugin pipeline for several environments (`client`, and
`ssr` when server rendering). In hooks:

1. `this.environment.name` tells which one. The old `options.ssr`
   argument of `resolveId`, `load` and `transform` still works and is
   planned for removal.
2. State kept per module must be keyed by environment, for example a
   `Map<Environment, State>` filled in `buildStart`.
3. `applyToEnvironment(environment)` returns `false` to skip an
   environment, or another plugin to use there.
4. `future: "warn"` in the config prints every use of an API planned for
   removal, from the project and its plugins. Run it once before a major
   upgrade.

## Testing a plugin

Test a plugin through Vite, not by calling its hooks by hand: the hook
context (`this`), filters and ordering are part of its behaviour. The
template test runs `build()` from `vite` under Vitest (`bun run test`), on
Node like the build that uses the plugin, with `configFile: false`,
`envDir: false`, `build.write: false` and a temporary root, then reads
the code of the output chunks. Its three tests take about 50 ms (Vitest
5.1.2, Node 26.15.1). The plugin is part of the front-end package, so it
has the package's runner (`references/vitest/overview.md`).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Hook not called | Filter does not match, or `apply` excludes the command | Test the regular expression against the real id (with its query) |
| `plugin builtin:vite-json threw an error` (or another loader's error) after a custom `load` | Module type taken from the extension | `moduleType: "js"` |
| Virtual module `Failed to resolve import` | `resolveId` returns nothing for the id | Return the `\0` id for the exact public id |
| Plugin works in dev, does nothing in the build | `apply: "serve"`, or the logic is in `configureServer` | Move it into a hook that runs in both |
| Worker code not transformed in the build | Plugin missing from `worker.plugins` | assets-and-workers.md |
| A plugin calls `transformWithEsbuild` and fails | esbuild is optional in Vite 8 | Install `esbuild` as a dev dependency, or ask for a version on `transformWithOxc` |
