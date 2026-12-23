# Bundler: `bun build` and `Bun.build`

Read this when bundling code for the browser, for Bun or for Node, when
inlining constants or environment variables, when configuring loaders,
CSS or HTML entry points, or when writing a macro or a plugin. Single-file
executables are in [executables.md](executables.md); the full-stack dev
server is in [fullstack.md](fullstack.md). Facts checked on Bun 1.5.0.

## Contents

- Two front ends, one bundler
- Defaults that surprise
- Options
- Defines and environment variables
- Loaders and import attributes
- HTML and CSS
- Macros
- Plugins
- Habits from esbuild that are wrong here
- Errors and fixes

## Two front ends, one bundler

1. `bun build <entry...> [flags]` and `await Bun.build({ entrypoints, ...
   })` share one bundler. Use the command for fixed builds in scripts and
   `Bun.build` in a `build.ts` when the build needs plugins, logic or
   in-memory output: `templates/bun/build.ts`.
2. **`Bun.build` throws an `AggregateError` on failure by default.** Its
   `errors` are `BuildMessage` and `ResolveMessage` objects. Checking
   `result.success` without `throw: false` is dead code. Choose one: wrap
   in `try`/`catch`, or pass `throw: false` and check `success` and `logs`.
3. The command exits 1 on a failed build. Without `--outdir` or `--outfile`
   it prints the bundle to stdout.
4. Without `outdir`, `Bun.build` writes nothing and returns in-memory
   artifacts (`await artifact.text()`, usable as a `Response` body).
5. `outfile` is not a `Bun.build` option: it is ignored without an error
   and nothing is written. Use `outdir`, or `compile: { outfile }` for an
   executable.
6. Several entry points need `--outdir`; the command fails with `Must use
   --outdir when specifying more than one entry point` (its help text
   claims a default of `dist`). A JS entry that imports CSS also needs
   `--outdir`.
7. Plugins exist only in `Bun.build({ plugins })`. The `bun build` command
   has no plugin flag and ignores `[serve.static] plugins`.

## Defaults that surprise

| Setting | Default in 1.5 | Consequence |
| --- | --- | --- |
| `target` | `"browser"` (`"bun"` for an entry with a `#!/usr/bin/env bun` shebang) | Server code needs `--target=bun` or `node` |
| `format` | `"esm"` (`"cjs"` with `--bytecode`) | `cjs` and `iife` are experimental |
| `process.env.NODE_ENV` | Inlined as `"production"` in every build | `NODE_ENV=development bun build` does not change it; use `--development` |
| `minify` | Off | `--production` = production mode plus `--minify` |
| `sourcemap` | `"none"` | `--sourcemap` with no value means `linked` |
| `splitting` | Off | Turn on for browser builds with dynamic imports |
| `env` | `"disable"` | `process.env.X` stays in the output unless asked |
| Down-leveling | Never | There is no syntax target like `es2017` |

1. **Production is the default for builds.** Every build, `--no-bundle`
   and `--compile` included, replaces `process.env.NODE_ENV` with
   `"production"`. Only `--development` or `development: true` gives
   `"development"`, the dev JSX runtime and `.env.development`.
2. `--target=browser` refuses `bun:*` imports. `--target=node` keeps them
   in the output, where they fail under Node. Node built-ins in a browser
   build are replaced by polyfills that cannot do I/O.
3. Pass `--target` explicitly with `--format=cjs`; the documented switch to
   the node target did not happen in 1.5.
4. Without `--minify-syntax`, a branch on a defined `false` stays as
   `if (false) ;`. Dead code goes away only with minification.

## Options

Command flag to API option, where they differ:

| Command | `Bun.build` |
| --- | --- |
| `--entry-naming`, `--chunk-naming`, `--asset-naming` | `naming: { entry, chunk, asset }` (a string applies to entries only) |
| `--public-path` | `publicPath` |
| `-e`, `--external` | `external: []` |
| `--packages external` | `packages: "external"` |
| `--minify-whitespace`, `--minify-syntax`, `--minify-identifiers`, `--keep-names` | `minify: { whitespace, syntax, identifiers, keepNames }` |
| `-d`, `--define K=V` | `define: { K: JSON.stringify(v) }` |
| `-l`, `--loader .ext:loader` | `loader: { ".ext": "loader" }` |
| `--drop console` | `drop: ["console"]` |
| `--metafile=meta.json` | `metafile: true` (on `result.metafile`) or a path |
| `--check` | `check: true` |
| (none) | `files` (in-memory sources), `plugins`, `throw` |

1. `naming` tokens: `[name]`, `[ext]`, `[hash]` (8 characters), `[dir]`.
   Write `[ext]` yourself: `'assets/[name].[ext]'`.
2. `root` defaults to the common ancestor of the entries, which decides
   the output folder layout.
3. `external` matches the import as written: list `path` and `node:path`
   separately. `packages: "external"` keeps every bare import external
   (for a server bundle that installs its dependencies separately).
4. `drop: ["console"]` removes the calls and their arguments, side effects
   included.
5. `--check` type checks before writing; a type error fails the build.
   `--dts` writes `.d.ts` files (needs `--outdir`).
6. `--metafile-md=meta.md` writes a readable dependency graph: use it to
   find what makes a bundle large.
7. `--no-bundle` only transpiles. For the browser target it drops import
   attributes such as `with { type: "text" }`.

## Defines and environment variables

1. **A `define` value is JSON.** `--define VERSION=1.2.3` is a parser
   error; write `--define VERSION='"1.2.3"'`, and in the API
   `JSON.stringify(value)`.
2. **The key is replaced as written.** `--define NODE_ENV='"x"'` replaces a
   bare `NODE_ENV` identifier, not `process.env.NODE_ENV`. Write the full
   path as the key.
3. **`env` decides which `process.env.X` are inlined**: `"disable"`
   (default) inlines none, `"inline"` all, `"PUBLIC_*"` only names with
   that prefix. Use a prefix for browser builds: `"inline"` copies every
   secret of the build machine into the bundle.
4. Only the literal form `process.env.X` is replaced; `process.env[name]`
   and `const e = process.env; e.X` are not.
5. The `.env` file used for `env` follows the build mode: the command
   reads `.env.production` (or `.env.development` with `--development`).
   `Bun.build` in a script reads the file of the `NODE_ENV` that script
   runs with: run `NODE_ENV=production bun build.ts`.
6. `features` and `import { feature } from "bun:bundle"` turn
   `feature("X")` into a constant: `--feature X`. Also works in `bun run`
   and `bun test`.

## Loaders and import attributes

1. Built-in extensions: JS and TS variants, `.css`, `.json`, `.jsonc`,
   `.json5`, `.toml`, `.yaml`, `.yml`, `.xml`, `.txt`, `.md`, `.wasm`,
   `.node`, `.html`. Data formats are parsed and inlined as objects.
2. An unknown extension uses the `file` loader: the file is copied to the
   output with a hash and the import becomes its path.
3. **`.md` imports as rendered HTML.** Use `with { type: "text" }` for the
   source text.
4. `with { type: "text" }` gives any file as a string; `with { type:
   "bytes" }` as a `Uint8Array`; `with { type: "file" }` as a path.
5. Other loaders: `dataurl`, `base64`, `binary`, `copy`, `empty`,
   `local-css`, `global-css` (bundler only). `--loader .svg:dataurl`
   inlines an SVG.

## HTML and CSS

1. `bun build ./index.html --outdir dist` bundles the scripts and styles
   the page references, hashes them and rewrites the tags. External
   `http(s)://` URLs stay.
2. Built HTML links assets relatively (`./index-<hash>.js`). A page served
   at a nested path then requests the wrong URL. Add `--public-path=/` when
   the HTML is served for nested routes.
3. CSS: `@import` chains are merged; nesting is flattened and some
   prefixes are added for the default browser targets; `--css-target`
   changes them. Write `-webkit-user-select`, `-webkit-mask-*` and
   `-webkit-backdrop-filter` yourself: Bun does not add them.
   Small `url()` assets are inlined as `data:` URLs.
4. CSS modules need no setup: `import styles from "./button.module.css"`
   gives a class map, also at run time and in tests. `composes` must come
   first in a rule.
5. `bun build --compile --target=browser ./index.html --outdir=dist`
   writes one self-contained HTML file with scripts, styles and assets
   inlined.

## Macros

1. `import { stamp } from "./stamp.ts" with { type: "macro" }` runs
   `stamp()` at bundle time and inlines its JSON-serialisable result. The
   arguments must be known at build time. Macros also run under `bun run`.
2. **Code inside `node_modules` cannot call macros**: `For security
   reasons, macros cannot be run from node_modules.` A macro that project
   code imports from a package does run. It is build-time code with full
   access: review it like a build script.
3. `--no-macros` disables them. `bun compile` refuses them (`Macros are
   disabled`).
4. Macros run on another thread and share no globals or environment
   changes with the importing code.

## Plugins

1. A plugin is `{ name, setup(build) }` with hooks `onStart`,
   `onResolve({ filter, namespace }, cb)`, `onLoad({ filter }, cb)`,
   `onEnd`. `onLoad` returns `{ contents, loader }`. Change `build.config`
   only inside `setup`.
2. **Runtime plugins and bundler plugins are separate.** `Bun.plugin()` in
   a preload affects `bun run` and `bun test`; `bun build` ignores it
   (`Could not resolve: "virtual:thing"`). Pass bundler plugins to
   `Bun.build({ plugins })`. A plugin needed in both places is registered
   in both.
3. `Bun.Transpiler` transpiles one file without resolving or bundling;
   `scanImports` lists a file's imports.

## Habits from esbuild that are wrong here

1. Flags take a space or `=`, not a colon: `--loader .svg:text`,
   `--define K=V`.
2. `--platform` is `--target`; there is no `neutral`, no `--bundle` (Bun
   always bundles), no `--inject`, `--global-name`, `--mangle-props`,
   `--out-extension`, `--resolve-extensions`. `--outbase` is `--root`.
3. Default format is ESM, not IIFE, and `iife` cannot expose exports under
   a global name.
4. `jsx` options passed to `Bun.build` win over tsconfig.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `success` check never sees `false` | `Bun.build` threw first | `try`/`catch`, or `throw: false` |
| Nothing written, no error | `outfile` passed to `Bun.build` | `outdir` |
| `Must use --outdir when specifying more than one entry point` | Several entries | `--outdir` |
| `NODE_ENV` is `"production"` in a dev build | Builds default to production | `--development` |
| `Unexpected 1.2.3 ... ParserError` | Unquoted define value | `--define V='"1.2.3"'` |
| `process.env.X` left in the browser bundle | `env` defaults to `disable` | `--env='PUBLIC_*'` |
| `Browser build cannot import Bun builtin` | `bun:*` import in browser code | Move it to server code |
| Assets 404 on nested routes | Relative asset URLs | `--public-path=/` |
| Imported Markdown is HTML | `.md` loader renders | `with { type: "text" }` |
| Plugin works in `bun run`, not in `bun build` | Runtime plugin | Pass it to `Bun.build({ plugins })` |
| `macros cannot be run from node_modules` | Macro called from a package | Call it from project code or drop it |
