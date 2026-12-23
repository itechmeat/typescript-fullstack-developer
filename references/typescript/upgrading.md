# Upgrading TypeScript

Read this when moving a project to a newer TypeScript, or when an option is
reported as removed. Every fact here was checked against TypeScript 7.1.

## What TypeScript 7 removed

The compiler refuses these with error TS5102 or TS5108, or, for names and
values it no longer knows, TS5023 or TS6046. Remove them; do not look for a
flag that brings them back.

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
