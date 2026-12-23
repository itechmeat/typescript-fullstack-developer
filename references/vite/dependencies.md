# Dependency pre-bundling and its problems

Read this when the dev server reloads by itself after start, when a
package works in the build but not in dev (or the reverse), when an
import of a CommonJS package returns the wrong value, or when a linked or
edited package does not update. Checked against Vite 8.4.5.

## Contents

- What pre-bundling does
- When the cache is rebuilt
- Rules
- `optimizeDeps` options
- CommonJS interop
- Linked packages and monorepos
- Errors and fixes

## What pre-bundling does

In dev, and only in dev, Vite bundles each package the source imports
with Rolldown into `node_modules/.vite/deps/`:

1. **CommonJS becomes ESM.** The browser can only load ES modules.
2. **Many files become one.** A package of hundreds of internal modules
   would cost hundreds of requests.

The first start scans the entries (`index.html`, or the top-level
`input`) for bare imports and bundles what it finds. An import found
later, after the server has started, triggers a new bundle; the log says
`dependency optimized: <name>`. The page reloads only when a bundled file it
has already loaded changes: `optimized dependencies changed. reloading`.

The production build does not use the pre-bundle; Rolldown bundles the
packages directly. This is why a problem can show in only one of the two.

## When the cache is rebuilt

The pre-bundle is reused until one of these changes: the lockfile
(`bun.lock` is read), the patches folder, Vite config options that affect
bundling, or `NODE_ENV`. It is not rebuilt when:

1. a file inside `node_modules` is edited by hand;
2. a package is linked or unlinked (`bun link`);
3. a linked package's own build output changes.

Then start with `vite --force`, or delete `node_modules/.vite`. The
browser also caches pre-bundled files for a year; after `--force` the
version query changes, so a normal reload is enough.

`vite optimize` still exists in 8.4.5 and prints that calling it is
deprecated: pre-bundling runs by itself.

## Rules

1. **A reload loop after start means a dependency was found late.** Find
   the import (usually created by a plugin, or behind a dynamic
   `import()` the scanner could not follow) and add the package to
   `optimizeDeps.include`. Then the first start bundles everything once.
2. **Include CommonJS, exclude nothing by default.** `exclude` is only for
   a small package that is already valid ESM and must not be bundled (for
   example because it loads its own files by URL). Never exclude a
   CommonJS package: the browser cannot load it.
3. **A package excluded from pre-bundling with a CommonJS dependency** needs
   that dependency included by path: `include: ["esm-dep > cjs-dep"]`.
4. **Patch a broken package, do not edit `node_modules`.** Use the package
   manager's patch feature (topic `bun`), which also invalidates the
   cache.
5. **Restart with `--force` after linking or unlinking**, and prefer an
   `overrides` entry to a link: Vite sees an override in the lockfile and
   rebuilds by itself.

## `optimizeDeps` options

| Option | Use |
| --- | --- |
| `include` | Packages the scanner misses; CommonJS behind an excluded package; a linked package that is not ESM. A trailing glob (`"lib/components/**/*.js"`) bundles all deep imports at once (experimental) |
| `exclude` | Small ESM packages that must stay unbundled |
| `entries` | Other files to scan when the HTML entries do not reach all code (globs from the root) |
| `noDiscovery: true` | Turn the scanner off; only `include` is bundled. Only for setups that list every dependency |
| `holdUntilCrawlEnd` | Default `true`: hold results until the static imports are crawled, to avoid a reload. Set `false` only when `include` lists every dependency |
| `rolldownOptions` | Rolldown options for the pre-bundle (plugins for special files inside packages) |
| `force: true` | Do not set in the config; use `--force` once |

`optimizeDeps.esbuildOptions` is deprecated in Vite 8 and converted to
`rolldownOptions` with a warning. `optimizeDeps.disabled` is deprecated
too.

## CommonJS interop

Vite 8 made the `default` import of a CommonJS package consistent
between dev and build. `import x from "cjs-package"` gives
`module.exports` when the importer is `.mjs`/`.mts`, or sits in a
package with `"type": "module"`, or the package does not set
`__esModule`. Otherwise it gives `module.exports.default`; when the package
has none, dev gives `undefined` and the build `module.exports` (8.4.5): use
named imports there.

1. The symptom of a wrong guess is `x is not a function`, or in React
   `Element type is invalid: expected a string ... but got: object`.
2. Check what the package exports before changing config:
   `import * as ns from "cjs-package"` and look at `ns`.
3. `legacy.inconsistentCjsInterop: true` restores the old behaviour. It is
   deprecated; use it only to finish an upgrade, and report the package
   to its authors.
4. `require()` of an external module stays a `require()` in Vite 8.
   `esmExternalRequirePlugin` (exported by `vite`) converts it when an
   ESM output needs imports.

## Linked packages and monorepos

1. A workspace package that resolves outside `node_modules` is treated as
   source, not pre-bundled; Vite follows its imports and watches it.
   That needs the package to be ESM. A CommonJS workspace package goes
   into `include`.
2. Duplicate copies of React or another singleton (two versions hoisted
   differently) break hooks and context. `resolve.dedupe: ["react", "react-dom"]`
   forces one copy; fixing the versions in the lockfile is the real cure.
3. `server.fs.allow` defaults to the workspace root, found by a
   `workspaces` field or `pnpm-workspace.yaml`/`lerna.json`. A sibling
   folder outside it answers 403.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Page reloads once or twice after `vite` starts; log `optimized dependencies changed. reloading` | Dependency discovered after start | `optimizeDeps.include` |
| `504 (Outdated Optimize Dep)` in the browser console | The pre-bundle changed while the page loaded old URLs | Reload; if it repeats, `include` the late package |
| `The file does not exist at "..." which is in the optimize deps directory` | A package loads files by relative URL from inside the bundle | `optimizeDeps.exclude` for that ESM package |
| A local edit in `node_modules` has no effect | The pre-bundle and the browser cache are not invalidated | Patch with the package manager, or `vite --force` |
| Works in build, fails in dev with a CommonJS error | Package excluded or not pre-bundled | Remove it from `exclude`, add to `include` |
| `Invalid hook call` or lost context | Two copies of React | Fix versions; `resolve.dedupe` |
| `Module "fs" has been externalized for browser compatibility` | A browser package imports a Node module | Use a browser build of the package, or move the code to the server |
| `Default import ... got: object` after upgrading to Vite 8 | CommonJS interop change | See "CommonJS interop" |
