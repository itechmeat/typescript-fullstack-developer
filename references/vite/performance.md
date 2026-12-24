# Performance of the dev server and the build

Read this when the dev server starts or reloads slowly, the first page
load takes long, HMR lags, or the build is slow. Measure first; every
rule here names the measurement that shows it applies. Checked against
Vite 8.4.6.

## Contents

- Measure first
- The browser
- Imports and resolution
- Barrel files
- Plugins and transforms
- Warming up files
- The build
- Experimental options
- Errors and fixes

## Measure first

| Question | Command |
| --- | --- |
| Which files take long to transform | `vite --debug transform` (prints `vite:transform <ms> <file>`) |
| Which plugin is slow | `vite --debug plugin-transform`, or `vite-plugin-inspect` |
| Where the CPU goes | `vite --profile`, load the page, press `p` then Enter; open the `.cpuprofile` in a profile viewer |
| Build CPU | `vite build --profile` |
| Why HMR reloads the page | `vite --debug hmr` |

A baseline on a small app: the Vite 8.4.6 dev server was ready in about
80 ms and a production build of a React app took about 85 ms. A large
gap from such numbers on a similar app is a configuration problem, not
Vite's speed.

## The browser

1. **Do not tick "Disable cache" in the developer tools.** Vite relies on
   the cache: pre-bundled dependencies are cached for a year and source
   files answer `304`. With the cache off every reload refetches
   everything.
2. Browser extensions slow every module request. Use a separate profile
   without extensions for development.
3. A self-signed certificate makes Chrome ignore cache headers. Use a
   trusted local certificate when HTTPS is needed in dev.

## Imports and resolution

1. **Write extensions in imports**: `./Button.tsx`, not `./Button`. Each
   missing extension makes Vite try `resolve.extensions` in order
   (`.mjs`, `.js`, `.mts`, `.ts`, `.jsx`, `.tsx`, `.json`): up to six file
   system checks per import. `allowImportingTsExtensions` lets TypeScript
   accept them (project-setup.md).
2. Do not add extensions to `resolve.extensions` for custom file types
   (`.vue`, `.svg`); it slows every import and confuses editor support.
3. Prefer `package.json` `imports` to `resolve.tsconfigPaths`; the
   tsconfig lookup has a cost the Vite documentation names.

## Barrel files

An `index.ts` that re-exports a folder makes the dev server load and
transform every file of the folder when one name is imported, because any
of them may have side effects.

1. Import from the file that defines the name:
   `import { slugify } from "./text/slugify.ts"`.
2. Keep barrels only at a package boundary (a library's public entry).
3. The same applies to icon and component libraries that ship one big
   entry: prefer their per-item import paths when they offer them.

## Plugins and transforms

1. Each plugin hook without a filter is called for every module. Ask of
   every plugin whether it is still needed (plugins.md "Before adding a
   plugin").
2. Plain CSS over Sass, Less or Stylus: native nesting and custom
   properties need no pre-processor pass (css.md).
3. Import SVG as a URL or a string, not as a component made by a plugin:
   the transform runs for every icon.
4. A project plugin must filter its hooks and keep `config`,
   `configResolved` and `buildStart` quick (plugins.md).

## Warming up files

The dev server transforms on request, so a deep import chain is a
waterfall: each file is found only after its importer is transformed.

```ts
server: { warmup: { clientFiles: ["./src/app/Layout.tsx", "./src/lib/big-utils.ts"] } },
```

1. List only files that every page needs and that `--debug transform`
   shows as slow. Warming everything slows the start.
2. `server.open` also warms the entry.
3. `optimizeDeps.include` for packages found late avoids the reload after
   start (dependencies.md); that is the most common slow first load.

## The build

1. `build.reportCompressedSize: false` skips gzip size reporting, which
   costs time on large outputs. Keep it on unless the build is measured
   slow; the sizes are useful in review.
2. Source maps cost time and memory. Use `"hidden"` only when maps are
   uploaded somewhere (build.md).
3. `build.minify: "terser"` is much slower than the default Oxc minifier
   and needs an extra package. Keep the default.
4. CSS pre-processors run in worker threads
   (`css.preprocessorMaxWorkers`); plain CSS needs none.
5. A type check is part of `build` (project-setup.md) and often its
   slowest step on large projects. `bun check` uses all cores;
   `bun check --incremental` reuses earlier results.

## Experimental options

These exist in 8.4.6 and are off by default. Turn one on only to solve a
measured problem, and say in the config why:

| Option | Effect |
| --- | --- |
| `css.transformer: "lightningcss"` | CSS processed by Lightning CSS instead of PostCSS |
| `experimental.bundledDev` / `vite --experimentalBundle` | The dev server serves a bundle instead of single modules |
| `build.chunkImportMap` | Import maps keep parent chunks cached |
| `optimizeDeps.holdUntilCrawlEnd: false` | More parallel requests when `include` lists every dependency |

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every reload is slow, the network tab shows full downloads | "Disable cache" is on | Turn it off |
| First load slow, then a full reload | Dependency found after start | `optimizeDeps.include` |
| Hundreds of requests for one page | Barrel imports, or a package not pre-bundled | Direct imports; `include` the package |
| One file blocks the page | A slow transform or a long import chain | `--debug transform`; `server.warmup` |
| Requests stall, then the page never loads (Linux) | File descriptor or watcher limits | dev-server.md "Watching files" |
| Build is slow on a large output | Gzip size reporting, terser, or maps | `reportCompressedSize: false`; default minifier |
