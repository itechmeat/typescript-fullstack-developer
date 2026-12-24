# Project setup and the type check

Read this when creating a Vite project, laying out its TypeScript
configuration, writing its `package.json` scripts, or deciding how types
are checked. Checked against Vite 8.4.6, `create-vite` 9.4.2, Vitest 5.1.2,
`@vitejs/plugin-react` 6.4.0, TypeScript 7.1.2 and Bun 1.5.0.

## Contents

- Creating the project
- Layout
- The TypeScript configuration
- Client types
- Vite does not check types
- Scripts
- Errors and fixes

## Creating the project

```bash
bunx create-vite@9.4.2 web --template react-ts --no-interactive
cd web && bun install
```

1. `--no-interactive` is required for an agent: without it the command
   waits for answers. `.` as the name scaffolds into the current folder.
2. The template is a starting point, not a standard. In 9.4.2 it lists
   only some strict checks and adds `@types/node`; replace its tsconfig
   files with the ones of `templates/vite/` and the project then compiles
   under the strict set of the topic `typescript`.
3. Without a template: `bun add -d vite@~8.4.6 @vitejs/plugin-react vitest
   @vitest/browser-playwright playwright typescript @types/node @types/react
   @types/react-dom` and `bun add react react-dom zod`, then copy
   `templates/vite/`. No `@types/bun` until a file runs on Bun (below).
4. Pin the minor of Vite in a TypeScript project (`"vite": "~8.4.6"`).
   The Vite documentation allows incompatible changes to its type
   definitions in a minor release; a caret range lets them arrive with an
   unrelated install.

## Layout

```
index.html              the entry: Vite starts from the HTML, not from a script
public/                 copied to the output unchanged (see assets-and-workers.md)
src/main.tsx            the script named in index.html
src/vite-env.d.ts       the public environment variables, typed
src/test/               helpers that only tests import
plugins/                project plugins and their tests
vite.config.ts          the configuration (see config.md)
tsconfig.json           references only
tsconfig.app.json       the code that runs in the browser
tsconfig.test.json      the tests of src/, run by Vitest
tsconfig.node.json      the root *.ts and *.mts files and plugins, on Node
```

`index.html` is source code. Vite resolves the `<script type="module">`
and `<link>` in it and rewrites their URLs; there is no `%PUBLIC_URL%`
placeholder. Paths in it that start with `/` resolve from the project
root.

## The TypeScript configuration

Three programs live in one Vite project and need different settings:

| Config | Checks | Needs |
| --- | --- | --- |
| `tsconfig.app.json` | `src/` without the tests | the DOM library, `vite/client` types, `jsx: react-jsx` |
| `tsconfig.test.json` | `*.test.ts`, `*.test.tsx`, `*.test-d.ts` and `src/test/` | as the app, plus `node` types and `@vitest/browser-playwright` (the types of `cdp()` and of the provider's user events); no `bun` types, Vitest runs on Node |
| `tsconfig.node.json` | every `*.ts` and `*.mts` at the root (`vite.config.ts`, `vitest.config.ts`, `bun-test-guard.ts`), `plugins/` | `node` types, no DOM: `vite` and `vitest` start on Node even under `bun run` |

The types follow the runtime that runs the files. `bun run build` starts
`vite build` on Node (the shebang of its binary; checked with Bun 1.5.0
and Node 26.15.1), and Vitest runs the plugin tests on Node, so the node
program has `node` types and a `Bun.*` call in a plugin or a config is a
type error (TS2868), not a crash at build time. The preload
`bun-test-guard.ts` runs under `bun test` but calls no runtime API.

A script that Bun runs (`bun scripts/<name>.ts`) gets a fourth program
when the first one is written: `tsconfig.bun.json`, a copy of
`tsconfig.node.json` with `"types": ["bun"]`, `"include": ["scripts"]` and
its own `tsBuildInfoFile`, added to `references` and with `@types/bun` in
the dev dependencies. Not before: a referenced program with no file fails
the check (TS18003).

`tsconfig.json` only lists them under `references`. Start from
`templates/vite/tsconfig.json`, `templates/vite/tsconfig.app.json`,
`templates/vite/tsconfig.test.json` and `templates/vite/tsconfig.node.json`.
The general strict options and their reasons are in the topic
`typescript`; the lines below are the ones Vite itself depends on.

1. **`isolatedModules` and `verbatimModuleSyntax` stay on.** Vite
   transpiles each file alone with Oxc and knows no types. `const enum`
   and an import that is only a type but not marked `import type` break
   there; these two options make the compiler refuse them first.
2. **`erasableSyntaxOnly` stays on.** Oxc supports TypeScript namespaces
   only partly (Vite 8 migration guide), and enums and parameter
   properties are code that a type stripper must invent.
3. **`target` in tsconfig is ignored by Vite.** The output syntax comes
   from `build.target` (see build.md). Keep `target: esnext` so the
   compiler does not report syntax the build will lower anyway.
4. **`allowImportingTsExtensions` with `noEmit`.** Write `./App.tsx`, not
   `./App`: every omitted extension costs Vite up to six file system
   checks per import (performance.md).
5. **`tsBuildInfoFile` under `node_modules/.tmp/`.** `tsc -b` writes a
   `.tsbuildinfo` file per project; without this line it lands next to the
   tsconfig and gets committed.
6. **`types` is a closed list.** Only the packages named there add
   globals. The app gets `vite/client`, the tests `vite/client` and
   `node`, the node config `node`; a DOM global in config code, `process`
   in browser code or `Bun` in a test is then a type error (checked).
7. **Every file is in a program's `include`.** A file in none is never
   checked and `bun check` still prints "No type errors". With the earlier
   two-program layout (tests excluded from the app, only `*.test.ts` in the
   node config), a type error in `src/App.test.tsx`,
   `src/App.browser.test.tsx` and `vitest.config.ts` passed. With the
   three programs, an error in each kind of file (unit, browser and type
   test, a helper in `src/test/`, a plugin test, `vite.config.ts`,
   `vitest.config.ts`) is reported. A root file that is not a config, the
   `bun-test-guard.ts` preload of the topic `vitest`, passed a seeded type
   error while the node program held only `*.config.ts`; it holds every
   root `*.ts` now. The app's `exclude` and the test
   program's `include` name the same patterns; change both together.
8. **`allowArbitraryExtensions` in the app and the tests.** It lets the
   compiler read a generated `card.module.d.css.ts`, so a misspelt class
   name is an error; how to generate the files is in
   `references/css/tooling.md`.

## Client types

`vite/client` declares what Vite adds to the browser code:

1. Asset imports: `import logo from "./logo.svg"` is a `string` URL, and
   the queries `?url`, `?raw`, `?inline`, `?worker`, `?sharedworker`.
2. `import.meta.env` with `MODE`, `BASE_URL`, `DEV`, `PROD`, `SSR`.
3. `import.meta.hot` for the HMR API.
4. CSS Modules: `import styles from "./x.module.css"` gives a read-only
   record of strings. Under `noUncheckedIndexedAccess` a class is
   `string | undefined`, which `className` accepts; a misspelt class name
   is not a type error, it renders no class.

Without `vite/client` every asset or CSS import is an error "Cannot find
module". Add it to `types` of the app tsconfig; a triple-slash
reference in `vite-env.d.ts` is the alternative when `types` cannot be
changed.

To make unknown keys of `import.meta.env` an error, see
[env-and-modes.md](env-and-modes.md) "Typing the variables".

## Vite does not check types

Vite and Oxc remove types and never read them. A file with a type error
runs in the dev server and builds without a warning. The check is the
`typecheck` script, and the build runs it first. What the script holds,
and why `tsc --noEmit` at this root checks zero files and exits 0, is in
`references/typescript/compiler-config.md`, "The type check command".
`scripts/vite/vite-audit.ts` reports a type check script that checks
nothing.

During development run `bun run typecheck` again in a second terminal. A
plugin that shows type errors in the browser overlay exists; it is not
needed when the editor and the build gate both run the compiler.

## Scripts

Merge `templates/vite/package-scripts.json` into `package.json`:

```json
{
  "scripts": {
    "dev": "vite",
    "typecheck": "bun check",
    "build": "bun run typecheck && vite build",
    "preview": "vite preview",
    "test": "vitest run"
  }
}
```

1. The build runs the type check first, so a type error fails the build
   locally and in CI.
2. Name the script `typecheck`, never `check`: see
   `references/typescript/compiler-config.md`.
3. `test` runs Vitest; the other test scripts are in
   `templates/vitest/package-scripts.json`. Run it as `bun run test`: bare
   `bun test` starts Bun's runner (`references/vitest/overview.md`).
4. Call the build as `bun run build`. Bare `bun build` is Bun's own
   bundler and ignores this script (see [bun.md](bun.md)).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Cannot find module './logo.svg'` or `'./x.module.css'` in the editor | `vite/client` missing from `types` | Add it to `tsconfig.app.json` |
| Type errors appear in the editor, the build passes | No type check in `build`, or `tsc --noEmit` at the solution root | `"build": "bun run typecheck && vite build"`, `typecheck` as in `references/typescript/compiler-config.md` |
| A type error in a test or in `vitest.config.ts` passes the check | The file is in no program's `include` | `tsconfig.test.json` for tests, `*.config.ts` in `tsconfig.node.json` |
| `.tsbuildinfo` files in `git status` | `tsc -b` without `tsBuildInfoFile` | Point it into `node_modules/.tmp/` |
| `bun create vite` hangs | Interactive prompts | `--template <name> --no-interactive` |
| `Cannot use JSX unless the '--jsx' flag is provided` | `jsx` missing in the app tsconfig | `"jsx": "react-jsx"` |
