# Types and modules: type checking, tsconfig for Bun, resolution

Read this when setting up type checking in a Bun project, writing the
`tsconfig.json`, adding `@types/bun`, or when an import resolves to the
wrong file or does not run. The meaning of compiler options and the rules
of the language belong to the topic `typescript`; this file covers what
Bun does with them. Facts checked on Bun 1.5.0, TypeScript 7.1.2 and
`@types/bun` 1.5.0.

## Contents

- What the runtime does with TypeScript
- Type checking with `bun check`
- `tsconfig.json` and `@types/bun`
- Module resolution
- Import attributes and file types
- `import.meta` and the entry file
- Errors and fixes

## What the runtime does with TypeScript

1. **Bun strips types and never checks them.** `const n: number = "x"`
   runs and exits 0. The only gate is a type check step.
2. **Bun runs syntax that is not erasable**: `enum`, `const enum`,
   `namespace`, constructor parameter properties, `import x = require()`
   and `export =`. `erasableSyntaxOnly` in tsconfig is a type-check option
   only: Bun still runs that syntax, `bun check` and `tsc` report TS1294.
   When the project sets it, the type check in the build is what enforces
   it.
3. **Decorators**: standard decorators run without a flag. Legacy
   decorators need `"experimentalDecorators": true`;
   `"emitDecoratorMetadata": true` emits metadata that only takes effect
   when `reflect-metadata` is loaded.
4. **An import whose names are never used is dropped in a `.ts` file**,
   also with `verbatimModuleSyntax`, and the imported module then does not
   run. Write an import that is needed for its side effects as
   `import "./register.ts"`. Otherwise the side effect silently vanishes.
5. **No syntax lowering.** Bun emits modern JavaScript; `target` in
   tsconfig does not make it older.
6. JSX options come from the tsconfig in the working directory (or
   `bunfig.toml`, or `--jsx-*` flags). Running from a monorepo root whose
   tsconfig lacks `jsxImportSource` falls back to React and fails with
   `Cannot find module 'react/jsx-dev-runtime'`, although the package's own
   tsconfig sets it. Run from the package folder, set it in the root
   config, or add a `/** @jsxImportSource x */` pragma.

## Type checking with `bun check`

`bun check` is Bun's built-in checker. It reports the same errors as
TypeScript 7.1 whatever `typescript` version is installed, needs no
`typescript` package, and uses all cores.

1. **Gate the build on it**: the `typecheck` script holds `bun check`,
   and the gate and CI run `bun run typecheck`
   ([../typescript/compiler-config.md](../typescript/compiler-config.md),
   "The type check command"); `bun test --check` or
   `bun run --check <script>` locally. `bun --check file.ts` checks a file
   and its static imports, then runs it only when clean.
2. **Exit codes**: 0 clean, 1 on type errors, and also 1 when there is
   nothing to check. `tsc` exits 2 on the same errors. Scripts that test for
   a specific code must not assume `tsc`'s value.
3. **Configuration**: it uses the nearest `tsconfig.json` from the working
   directory upward and checks what `files`, `include` and `exclude`
   select. `-p <path>` picks another one. Project references, measured
   with Bun 1.5.0:
   - at a root with `"files": []` and `references` (the Vite layout) it
     checks the referenced projects without a flag and says so: "tsconfig.json
     has no files of its own. Checked the projects it references, like
     tsc -b.";
   - at a root with files of its own it checks only those, and an error in
     a referenced project passes; `-b` checks the references too.
4. **Output**: pretty in a terminal, one line per error when piped. When
   `AGENT=1`, `CLAUDECODE=1` or `REPL_ID=1` is set it prints tagged
   `<error ...>` blocks; `--no-pretty` gives one line per error. In GitHub
   Actions it writes `::error` annotations by itself.
5. **Not covered by `--check`**: worker files, computed `import()`,
   `require()` in TypeScript, spawned processes and preloads. `bun check`
   on the whole project covers them.
6. `--incremental` writes `tsconfig.bun-check.tsbuildinfo` with absolute
   paths: add `*.tsbuildinfo` to `.gitignore`. `--threads <n>` limits cores
   on shared runners.
7. `bun check` writes no JavaScript and no declarations. Keep `tsc` (or
   `bun build --dts`) only to emit `.d.ts` files.
8. Checking `.vue`, `.svelte` or `.astro` files needs `contentMappers` in
   tsconfig and `--runExternalCode` typed on the command line. That runs
   programs named by the project: use it only in a trusted project.
9. For editor parity install the same TypeScript: `bun add -d
   typescript@$(bun -p process.versions.typescript)`.

TypeScript 7 removed options that now stop `bun check` and `tsc` before
any file is checked: `baseUrl`, `moduleResolution` `node`/`node10`/`classic`,
`target: es5`, `esModuleInterop: false`, `outFile`, `downlevelIteration`.
The Bun runtime still accepts `baseUrl`-style imports, so a project can run
fine and fail its first type check. Move such imports to `paths` entries
that start with `./`.

## `tsconfig.json` and `@types/bun`

1. **Install `@types/bun` and list it**: `bun add -d @types/bun` and
   `"types": ["bun"]`. Since TypeScript 6 the default `types` is empty.
   Without the entry a file that uses only globals (`Bun`, `process`,
   `console`) fails with TS2868 or TS2584, while a file that imports from
   `"bun"` passes: do not rely on that accident.
2. **Pin `@types/bun` to the Bun version you run.** `bun init` writes
   `"latest"`, which changes the types under the code on the next install.
3. **The DOM library hides Bun-only options.** With `"DOM"` in `lib`, the
   DOM declarations win for shared globals: `new WebSocket(url, { headers
   })` becomes a type error. A `/// <reference lib="dom" />` in one file
   has the same effect on every file checked together with it. When server
   code needs such an option, check browser code under its own tsconfig;
   otherwise one config with DOM for a full-stack project is fine.
4. **Timers**: `setTimeout` returns a `Timeout` object, with or without
   DOM. Type a handle as `ReturnType<typeof setTimeout>`.
5. **Asset imports need declarations** for the type check:
   `declare module "*.svg"`, `"*.css"`, `"*.module.css"`. `@types/bun`
   already declares `.txt`, `.toml` and `.html`, and types `with { type:
   "text" }` imports as `string`.
6. **Test globals without imports**: add `"bun-types/test-globals"` to
   `types`. Explicit `import { test, expect } from "bun:test"` needs
   nothing extra.

The strict application configuration belongs to the topic `typescript`.
What Bun needs in it: `"types": ["bun"]`, `"module": "preserve"`,
`"moduleResolution": "bundler"`, `"moduleDetection": "force"`,
`"allowImportingTsExtensions": true` and `"noEmit": true`. The code
templates of this topic pass `bun check` and
`bunx --bun tsc --noEmit` (TypeScript 7.1.2) under that configuration, with
`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
`verbatimModuleSyntax` and `erasableSyntaxOnly` on.

In a root `tsconfig.json` that only has `references` (the Vite layout),
`"bun"` belongs in `types` of the referenced configuration whose files run
on Bun, such as a `tsconfig.bun.json` for `scripts/`. Not in
`tsconfig.node.json`: Vite and Vitest run its files on Node
(`references/vite/project-setup.md`). A front end with no file that Bun
runs needs no `@types/bun`; the audit then warns BUN010, which does not
apply to it. `scripts/bun/audit-project.ts` follows the references and the
`extends` chains and accepts the Bun types in any configuration of that set.

## Module resolution

1. **Extensionless relative imports** try, in order: `.tsx`, `.jsx`,
   `.mts`, `.ts`, `.mjs`, `.js`, `.cts`, `.cjs`, `.json`, then the same
   with `/index`. Two files that differ only by extension are ambiguous to
   a reader: write the extension.
2. `import "./x.js"` loads `x.ts` when no `x.js` exists. When both exist,
   `x.js` wins: a stale build output next to the source shadows it.
3. **Export conditions** Bun matches: `bun`, `node-addons`, `module-sync`,
   `node`, `require` or `import`, `default`. The **first matching key in
   the package's object wins**, so a package that lists `node` before `bun`
   resolves to its Node file under Bun. A workspace package can point the
   `bun` condition (listed first) at its `.ts` source and skip a build
   step. `--conditions=<name>` adds a condition.
4. `tsconfig` `paths` and `package.json` `imports` (`#name`) apply at run
   time, also in tests.
5. Bun replaces some packages with its own code even when they are
   installed: `ws`, `undici`, `node-fetch`, `isomorphic-fetch`,
   `abort-controller`, `utf-8-validate`. Their less common APIs are partial
   (an undici `dispatcher` is ignored by `fetch`).
6. **ESM and CommonJS mix freely**: `import x from "./c.cjs"` gives
   `module.exports`, and `require("./e.mjs")` returns the namespace. One
   exception: `require()` of a module that awaits at top level throws
   `require() async module ... is unsupported`. Use `await import()`.

## Import attributes and file types

| Import | Result at run time |
| --- | --- |
| `.json`, `.jsonc`, `.json5`, `.toml`, `.yaml`, `.xml` | Parsed data; YAML, JSON5 and XML also give named exports of top-level keys |
| `.txt` | Text |
| `.html` | An `HTMLBundle` object for a route of `Bun.serve`; add `with { type: "text" }` for the source |
| `.md` | **Rendered HTML** in the bundler; add `with { type: "text" }` for the source |
| `.jsonl` | **The file path**, not the records; parse with `Bun.JSONL` |
| `with { type: "text" }` on any file | The content as a string |
| `with { type: "file" }` | The path (an embedded path inside an executable) |
| `with { type: "sqlite" }` | An open `bun:sqlite` database |

1. Do not import one file with both `type: "text"` and `type: "file"` in
   one process: both imports get the same result, and which one is not
   fixed. `text` next to `json` works.
2. Query suffixes `?raw`, `?url`, `?worker` work in `bun run` and
   `bun test` and fail in `bun build`: do not use them in code that ships
   through the bundler.

## `import.meta` and the entry file

`import.meta.dir`, `.file`, `.path`, `.url` and `.resolve()` locate files
relative to the module. Anchor paths to package files with them, not with
`process.cwd()`: the working directory differs between the root, a
workspace and a worktree. `import.meta.main` is true only in the entry
file: guard a CLI's side effects with it so tests can import the module.
Detect Bun with `process.versions.bun` (undefined on Node).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Code with type errors runs | Bun does not type check | `bun check` in the build |
| `TS5102 Option 'baseUrl' has been removed` | TypeScript 7 | `paths` entries starting with `./` |
| `TS2868 Cannot find name 'Bun'` | No `"types": ["bun"]` | Add it and install `@types/bun` |
| `TS2353 'headers' does not exist` on `WebSocket` | `DOM` in `lib` | Separate tsconfig for browser code |
| `TS2882` on `import "./x.css"` | Side-effect imports are checked | `declare module "*.css" {}` |
| A registration module never runs | Unused named import was dropped | `import "./module.ts"` |
| `Cannot find module 'react/jsx-dev-runtime'` from the root | JSX options read from the root tsconfig | Run from the package or set `jsxImportSource` at the root |
| `require() async module ... is unsupported` | `require()` of a module with top-level await | `await import()` |
| Package resolves to its Node build under Bun | `node` listed before `bun` in `exports` | Expected; use `--conditions` or fix the package |
| A `.js` file runs instead of the `.ts` source | Both exist, `.js` wins | Delete build output next to sources |
