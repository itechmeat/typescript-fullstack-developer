# Library mode

Read this when a package of components or browser code is built with
Vite for other projects to install: the entry, externals, formats, CSS,
type declarations and the `package.json` that publishes it. Checked
against Vite 8.4.6 and TypeScript 7.1.2, with a consumer project that
type checks against the result under `moduleResolution` `bundler` and
`nodenext`.

## Contents

- When library mode fits
- The configuration
- Externals
- Formats and file names
- CSS
- Type declarations
- `package.json`
- Errors and fixes

## When library mode fits

Library mode is for browser-oriented code and component libraries: it
keeps the dev server (a demo page in `index.html`) and Vite's CSS and
asset handling. For a package that is not for the browser (a CLI, server
code, a pure TypeScript utility), use a bundler made for libraries or
publish the TypeScript output directly; the Vite guide says the same.

## The configuration

```ts
import { defineConfig } from "vite";

export default defineConfig({
  build: {
    lib: { entry: "src/index.ts", formats: ["es"] },
    rolldownOptions: { external: [/^react(-dom)?(\/.*)?$/] },
  },
});
```

1. `build.lib.entry` (or the top-level `input`) is required: a library has
   no HTML entry.
2. Several entries are an object: `{ index: "src/index.ts", hooks: "src/hooks.ts" }`.
   Each becomes its own file and its own `exports` path.
3. In library mode `build.assetsInlineLimit` is ignored and every asset
   is inlined, `build.cssCodeSplit` is `false`, and the module preload
   polyfill is not added.
4. `import.meta.env.*` is replaced at build time; `process.env.*` is left
   for the consumer's bundler.

## Externals

**Everything the consumer provides is external.** Declare it in
`peerDependencies` and in `rolldownOptions.external`.

1. Checked: without the external, a 0.2 kB component library became
   44 kB, because `react/jsx-runtime` was bundled into it. A second copy
   of React in the consumer breaks hooks.
2. Match subpaths too: `react/jsx-runtime` is a separate import. A
   pattern such as `/^react(-dom)?(\/.*)?$/` covers them.
3. Regular `dependencies` of the library may stay external as well; the
   consumer's install brings them. Bundle a dependency only when it must
   not be shared.

## Formats and file names

| Entries | Default `formats` | Default for this skill |
| --- | --- | --- |
| One | `["es", "umd"]` | `["es"]` |
| Several | `["es", "cjs"]` | `["es"]` |

1. **Publish ESM only** unless a consumer needs CommonJS or a script tag.
   ESM is what every current bundler, Bun and Node load, and one format
   avoids a dual package with two copies of module state.
2. `umd` and `iife` need `build.lib.name`, the global variable. Without
   it the build fails:
   `Option "build.lib.name" is required when output formats include "umd" or "iife"`.
3. The file name defaults to the `name` in `package.json`
   (`dist/subject-lib.js`); `build.lib.fileName` changes it. Without
   `"type": "module"` in `package.json` the ESM file gets `.mjs`.
4. `build.minify` does not remove whitespace in the `es` format of a
   library, so that pure annotations survive for the consumer's
   tree-shaking. Do not fight it; the consumer minifies.

## CSS

1. All CSS of the library becomes one file (`dist/subject-lib.css`;
   `build.lib.cssFileName` changes the name).
2. **The JavaScript does not import its CSS** (checked: the built module
   had no CSS import). The consumer imports it once:
   `import "subject-lib/style.css"`. Export that path and say so in the
   README.
3. Mark CSS as a side effect in `package.json` (`"sideEffects": ["**/*.css"]`),
   or a consumer's bundler may drop the import.
4. CSS Module class names are hashed at the library's build. The consumer
   cannot target them; expose custom properties and `data-` attributes
   for theming instead.

## Type declarations

Vite emits no `.d.ts` files. Emit them with the compiler from a second
tsconfig:

```json
{
  "extends": "./tsconfig.app.json",
  "compilerOptions": {
    "noEmit": false,
    "declaration": true,
    "emitDeclarationOnly": true,
    "outDir": "dist/types",
    "rootDir": "src"
  },
  "include": ["src"]
}
```

1. Run it after `vite build`: `vite build && tsc -p tsconfig.lib.json`.
   The order matters only because `vite build` empties `dist`.
2. With `allowImportingTsExtensions` the declarations keep `./Badge.tsx`
   in their imports. A consumer on TypeScript 7.1 with `bundler` or
   `nodenext` resolution type checked against them without error.
3. Exclude stories, tests and demo files from this tsconfig, or their
   declarations get published.

## `package.json`

```json
{
  "name": "subject-lib",
  "type": "module",
  "files": ["dist"],
  "exports": {
    ".": { "types": "./dist/types/index.d.ts", "default": "./dist/subject-lib.js" },
    "./style.css": "./dist/subject-lib.css"
  },
  "sideEffects": ["**/*.css"],
  "peerDependencies": { "react": ">=19" }
}
```

1. `types` comes first inside each `exports` entry.
2. `files` limits the package to `dist`, which also holds the source maps
   (`build.sourcemap`) and a copy of `public/`: set
   `build.copyPublicDir: false` and read the list of `bun pm pack --dry-run`.
3. Check the package as a consumer sees it: `bun pm pack`, install the
   `.tgz` into an empty project (`bun add ../subject-lib/subject-lib-1.0.0.tgz`)
   and type check an import there. `bun add <folder>` ignores `files`, and a
   test inside the library proves nothing about its `exports`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Option "build.lib.name" is required ...` | `umd` or `iife` in `formats` (the single-entry default) | `formats: ["es"]`, or set `name` |
| Library is large, consumer reports `Invalid hook call` | React bundled into the library | `external` with subpaths, `peerDependencies` |
| Components render without styles in the consumer | CSS file not imported | Export `./style.css` and import it in the consumer |
| Consumer gets `any` for every import | No declarations, or `types` missing in `exports` | `tsconfig.lib.json`, `exports[...].types` |
| `.d.ts` files of tests in the package | Declaration tsconfig includes them | Narrow `include` |
| `dist/types` vanished after a build | `vite build` emptied `dist` | Emit declarations after `vite build` |
