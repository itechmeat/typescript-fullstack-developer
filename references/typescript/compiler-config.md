# Compiler configuration

Read this when creating or changing a `tsconfig`, upgrading TypeScript,
reading an error about an option, or setting up several projects in one
repository.

Every fact here was checked against TypeScript 7.1.

## Contents

- The two starting points
- The type check command
- Required options and why
- Advised options
- Options that only the linter should own
- Resolution: bundler or nodenext
- What TypeScript 7 removed
- Upgrading
- Several configurations in one repository
- Path aliases
- Auditing a project
- Weakening signs

## The two starting points

Copy one and edit the block it marks. Do not write a `tsconfig` from
memory: option names and defaults change between major versions.

| Project | Template | The compiler |
| --- | --- | --- |
| An application or a service that Bun or a bundler runs | `templates/typescript/tsconfig.app.json` | checks only (`noEmit`) |
| A library that is published | `templates/typescript/tsconfig.lib.json` | emits JavaScript and declarations |

Bun and bundlers remove the types and run the code. They never check it. A
project whose only check is "it runs" has no type check.

## The type check command

The entry point is the `typecheck` script of `package.json`. People, the
hook, the build and the gate run `bun run typecheck` and nothing else, so
the command lives in one place. Every topic of this skill calls the script,
never a compiler command of its own.

| Layout of the root `tsconfig.json` | `typecheck` holds | Same files without Bun | Checks nothing |
| --- | --- | --- | --- |
| One configuration with its own `include` | `bun check` | `tsc --noEmit` | - |
| Only `references`, with `"files": []` (the Vite and PWA layout) | `bun check` | `tsc -b` | `tsc --noEmit`: zero files, exit 0 |

1. `bun check` reads the nearest `tsconfig.json` and follows `references`
   like `tsc -b`, so one command fits both layouts.
2. **`tsc --noEmit` at a root that only has `references` is the trap.**
   The root holds no file, the compiler checks nothing and exits 0.
3. `tsc -b` on a single configuration works but writes
   `tsconfig.tsbuildinfo` next to it; use `tsc --noEmit` there.
4. Never name the script `check`: Bun 1.5 runs a script named `check`,
   `lint` or `fmt` in place of its built-in command (the topic `bun`,
   `references/bun/runtime.md`).
5. A published library keeps `typecheck` as above and emits in its
   `build` script with `tsc -p tsconfig.lib.json`.

Checked with TypeScript 7.1.2 and Bun 1.5.0, a type error in `src/` and
one in a second file of each layout. One configuration: `bun check` found
2 errors in 2 files (exit 1), `tsc --noEmit` the same 2 (exit 2), `tsc -b`
the same 2 and wrote `tsconfig.tsbuildinfo`. References with `"files": []`:
`bun check` found 2 errors "across 2 projects" (exit 1), `tsc -b` the same
2 (exit 2), `tsc --noEmit` and `bunx --bun tsc --noEmit` printed nothing
and exited 0.

## Required options and why

| Option | Value | What it gives |
| --- | --- | --- |
| `strict` | `true` | No implicit `any`, null checks, `unknown` in `catch`, checked `bind` and `call`, checked class fields |
| `noUncheckedIndexedAccess` | `true` | `items[0]` and `record[key]` have the type `T \| undefined`, because the element may be missing |
| `exactOptionalPropertyTypes` | `true` | `{ name?: string }` cannot hold `name: undefined`. Absent and undefined are different |
| `noImplicitOverride` | `true` | A method that overrides must say `override`, so a renamed base method is an error and not a silent new method |
| `noFallthroughCasesInSwitch` | `true` | A case that falls into the next one is an error |
| `verbatimModuleSyntax` | `true` | An import of a type must be written `import type`. What is written is what is emitted |
| `erasableSyntaxOnly` | `true` | `enum`, `namespace` with code, parameter properties and `import =` are errors |
| `noUncheckedSideEffectImports` | `true` | `import "./setup.ts"` of a file that does not exist is an error |
| `moduleDetection` | `"force"` | Every file is a module. Two scripts cannot collide on a global name |

`strict` is the default since TypeScript 6. Write it anyway: a reader should
not need to know the default of the installed version.

`skipLibCheck: true` is set in both templates. It skips the checking of
declaration files, which a project cannot fix in its dependencies. It does
not skip the checking of the project against those declarations.

## Advised options

- `noImplicitReturns`: a function with a return type where one path
  returns nothing is an error. In both templates.
- `isolatedDeclarations` for a library: every export needs an explicit
  type, so the declarations of a file can be written without reading other
  files, by any tool. It also keeps inferred, unreadable types out of a
  published contract. In the library template.
- `isolatedModules`: in both templates. `verbatimModuleSyntax` covers most
  of it; it stays for the tools that look for it by name.

## Options that only the linter should own

`noUnusedLocals` and `noUnusedParameters` turn unused names into compile
errors. That blocks the type check while code is half written, and a linter
reports the same with a fix. Leave them off when the project has a linter
that reports unused names. Turn them on when it has none.

`noPropertyAccessFromIndexSignature` forces `record["key"]` for a key that
comes from an index signature. It is a style choice with little safety on
top of `noUncheckedIndexedAccess`. Follow the project; the templates leave
it off.

## Resolution: bundler or nodenext

One question decides: who resolves the imports when the code runs?

| Who runs the code | `module` | Resolution | Relative imports |
| --- | --- | --- | --- |
| Bun, or a bundler (applications, front ends, services run with Bun) | `preserve` | `bundler` | With the `.ts` extension, allowed by `allowImportingTsExtensions` together with `noEmit` |
| Node, from emitted JavaScript (a published library) | `nodenext` | follows `module` | With the `.ts` extension, rewritten to `.js` on emit by `rewriteRelativeImportExtensions` |

Write the real extension of the source file in every relative import. It
works under both rows, it is what Bun and Node expect when they run
TypeScript directly, and an import without an extension is refused under
`nodenext`.

Use one convention per package. A package whose build uses `nodenext` and
whose tests run through a type-stripping runtime with another convention
ends with import paths that satisfy only one of the two.

## What TypeScript 7 removed

The compiler refuses these with error TS5102 or TS5108. Remove them; do
not look for a flag that brings them back.

| Removed | Use instead |
| --- | --- |
| `baseUrl` | `paths` written relative to the `tsconfig`, or the `imports` field of `package.json` |
| `moduleResolution`: `node`, `node10`, `classic` | `bundler` or `nodenext` |
| `target`: `es3`, `es5` | `es2022` or newer. The oldest accepted target is ES2015 |
| `module`: `amd`, `umd`, `system`, `none` | `preserve` or `nodenext` |
| `downlevelIteration` | Nothing. It only applied to the removed targets |
| `outFile` | A bundler |
| `esModuleInterop: false`, `allowSyntheticDefaultImports: false`, `alwaysStrict: false` | Nothing. The behaviour is always on |
| `importsNotUsedAsValues`, `preserveValueImports`, `suppressImplicitAnyIndexErrors` | `verbatimModuleSyntax`; for the last one, a typed index |

The JavaScript API of the old compiler is gone as well: in TypeScript 7.1
`import ts from "typescript"` gives no `createProgram` and no
`transpileModule`. Tools that used it need a release that supports
TypeScript 7.

## Upgrading

1. Read the release notes of every major version between the two.
2. Run `scripts/typescript/tsconfig-audit.ts`. It names removed options.
3. List the tools of the project that import the compiler: framework
   checkers, lint with type information, declaration bundlers,
   documentation generators, test runners with a type check mode. For each
   one, find the first release that supports the new major. One tool
   without support holds the whole project back; report it by name.
4. Upgrade on a branch, run the type check, and sort the new errors:
   stricter checks that found real defects (fix the code), changed
   inference (annotate), removed options (replace).
5. Fix what a stricter check reports with honest declarations and guards.
   A cast added during an upgrade hides the defect the upgrade found.
6. Pin the exact new version.

## Several configurations in one repository

- Every TypeScript file belongs to some configuration that is checked:
  sources, tests, scripts, tool configuration files. A file outside every
  `include` is not checked by anyone. After adding a folder, confirm with
  `tsc --showConfig` or `tsc --listFilesOnly` that its files appear.
- A shared base file holds the checks; each package extends it and adds
  only its own `include`, `types` and output paths. A package never turns a
  check of the base off.
- `extends` replaces arrays and maps, it does not merge them: an `include`,
  a `types` or a `paths` in the child replaces the one of the base
  completely.
- List `types` explicitly (`["bun"]`, `["node"]`, `[]`). Then a package
  sees only the globals of the environment it runs in, and a browser
  package cannot use a server global by accident.
- Emit declarations from a configuration that excludes tests.
- Project references (`composite`, `tsc --build`) pay off when a
  repository has several packages that build on each other and the full
  check is slow. For a single package they add files and no value.

## Path aliases

Prefer no alias: a relative import with its extension works in every tool
with no configuration. When deep relative paths hurt, use the `imports`
field of `package.json` (`"#core/*": "./src/core/*"`): the runtime, the
bundler and the compiler all read it, so there is one definition. `paths`
in a `tsconfig` is read by the compiler only, and every other tool needs
the same map again.

## Auditing a project

```bash
bun <skill>/scripts/typescript/tsconfig-audit.ts --project <folder or tsconfig>
bun <skill>/scripts/typescript/tsconfig-audit.ts --project packages/core --library --json
```

It asks the compiler of the project for the options after `extends`, and
compares them with `assets/typescript/compiler-options.json`. Exit 0 means
no finding, 1 means findings, 2 means it could not read the project. At a
root that only has `references` and `"files": []` it audits every
referenced configuration and names the one each finding is in.

A finding in a project that the task did not ask to configure is reported,
not fixed: turning on `noUncheckedIndexedAccess` in a large codebase can
produce hundreds of errors, and that is a piece of work with its own plan.
To adopt a check in such a codebase, turn it on, fix by honest narrowing
package by package, and keep a dated list of the packages still exempt
that only gets shorter.

## Weakening signs

Each of these in a change needs a decision recorded by the owner of the
project, not by the author of the change:

- a check from the tables above set to `false` or removed;
- `strict: false`, or one member of the strict family turned off
  (`strictNullChecks`, `noImplicitAny`, `useUnknownInCatchVariables` and
  the others);
- `noCheck: true`, or `skipLibCheck` used to hide an error in the
  project's own declaration files;
- a file or a folder moved out of every `include`;
- a new `exclude` that covers source files.
