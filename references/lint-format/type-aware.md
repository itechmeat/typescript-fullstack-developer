# Type-aware linting

Read this when turning type-aware linting on, when it fails to start,
when it is slow, or when choosing which type-aware rules to enable.
Checked against Oxlint 1.100.0, `oxlint-tsgolint` 7.1.2000, `tsrs` 7.1.0
and TypeScript 7.1.2.

## Contents

- Why it is on
- What it needs
- Choosing the backend
- What TypeScript 7 requires of the tsconfig
- Type errors in the lint run
- The type-aware rules to enable
- Speed and memory
- Troubleshooting

## Why it is on

Rules such as `typescript/no-floating-promises`,
`typescript/no-misused-promises` and the `no-unsafe-*` family read the
types of expressions. They find a promise nobody awaits, an async
callback passed where a plain function is expected, and an `any` that
flows into typed code. Without type information these rules do not run,
and those are among the most expensive bugs in TypeScript code.

## What it needs

1. `options.typeAware: true` in the root `.oxlintrc.json`. The flag
   `--type-aware` does the same, but the editor does not see a flag.
2. A backend in `devDependencies`. Without one, Oxlint 1.100.0 stops with
   `Failed to find type-aware linter executable` and exit code 1.
3. A `tsconfig.json` that TypeScript 7 accepts (next section).
4. The `typescript` package is not needed by the backend. It is needed by
   the type check of the gate.

The backend discovers the `tsconfig.json` of each file by itself. The
`--tsconfig` flag of Oxlint affects import resolution only and is ignored
by the type-aware backend; do not use it.

## Choosing the backend

Default: `oxlint-tsgolint`. It is the installation that the Oxlint
type-aware page and the configuration reference describe, and its version
names the TypeScript release it ports (7.1.2000 for TypeScript 7.1).

Use `tsrs` instead when the type-aware run of a large repository is too
slow or runs out of memory: the Oxlint documentation reports it up to
five times as fast with about 70% less memory. It is a Rust port of
TypeScript 7.1 whose first stable release, 7.1.0, came out in
December 2026.

Never install both. With both present Oxlint 1.100.0 used `tsrs`.

## What TypeScript 7 requires of the tsconfig

Both backends follow the configuration rules of TypeScript 7. An option
that TypeScript 7 removed makes the tsconfig invalid. With `baseUrl` in
`compilerOptions`, Oxlint 1.100.0 reported:

```
tsconfig.json:16:21: Invalid tsconfig [Error/typescript(tsconfig-error)]
```

and the type-aware rules reported nothing for that program. The exit
code was 1, so the gate failed; a run that only looked at the list of
findings would miss that the type-aware rules had stopped.

Removed in TypeScript 7: `baseUrl`, `moduleResolution: node10`,
`target: es5`, `esModuleInterop: false`, among others. The compiler
options themselves are the subject of the topic about the TypeScript
language.

## Type errors in the lint run

`options.typeCheck: true` (or `--type-check`) adds TypeScript compiler
errors to the lint output, as `typescript(TS2322)` and so on, from the
same analysis.

Default: leave it off, and keep `bun run typecheck` as the type check of
the gate ([../typescript/compiler-config.md](../typescript/compiler-config.md),
"The type check command"). Reasons:

1. `--type-check` reports errors only in files that Oxlint lints. A file
   in `ignorePatterns` or in a folder `.gitignore` hides is not checked.
   The type check reads every file the tsconfig selects.
2. One home for type errors: the type check step. The same error twice
   in one gate is noise.

## The type-aware rules to enable

The `correctness` category already holds 15 type-aware rules, among them
`no-floating-promises`, `await-thenable`, `no-implied-eval`,
`no-base-to-string`, `unbound-method` and `restrict-template-expressions`.
The templates of this topic add these from other categories:

| Rule | Category | Finds |
| --- | --- | --- |
| `typescript/no-misused-promises` | pedantic | An async function passed where a void callback is expected |
| `typescript/switch-exhaustiveness-check` | pedantic | A `switch` over a union that misses a member |
| `typescript/only-throw-error` | pedantic | `throw` of a value that is not an `Error` |
| `typescript/prefer-promise-reject-errors` | pedantic | A promise rejected with a non-error |
| `typescript/return-await` with `"in-try-catch"` | pedantic | A promise returned unawaited from a `try`, so its rejection skips the `catch` |
| `typescript/no-unsafe-argument`, `-assignment`, `-call`, `-member-access`, `-return` | pedantic | An `any` that flows into typed code |
| `typescript/no-deprecated` | pedantic | Use of an API marked `@deprecated` |

Each of them reported its seeded fault in a scratch project under 1.100.0.
The rules accept the options of their typescript-eslint counterparts.

Type-aware rules are not covered by semver: their behaviour can change in
a minor release. That is one more reason to pin exact versions.

## Speed and memory

1. The time of a type-aware run is mostly the time to build the
   TypeScript programs. `bunx oxlint --type-aware --debug timings` lists
   the cost of each rule; `native` rules run inside Oxlint, `type-aware`
   ones in the backend.
2. A root `tsconfig.json` whose `include` is `["**/*"]` pulls build
   output and everything else into the program. Scope `include` to the
   source folders. In a monorepo the root tsconfig has `"files": []` and
   references the packages.
3. `OXC_LOG=debug bunx oxlint --type-aware` prints, for the tsgolint
   backend, how many programs were built and how many files each holds.
   A program with tens of thousands of files is a tsconfig that includes
   too much.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Failed to find type-aware linter executable` | No backend installed | `bun add -d --exact oxlint-tsgolint@7.1.2000` |
| `Invalid tsconfig` and no type-aware findings | An option TypeScript 7 removed | Migrate the tsconfig, see the topic about the TypeScript language |
| `options.typeAware option is only supported in the root config` | Set in a nested file | Move it to the root `.oxlintrc.json` |
| Unsafe-`any` findings on imports from a sibling package | Its declaration files are not built | Build the package first |
| The editor shows no type-aware findings | `options.typeAware` missing in the file, or `oxc.typeAware` set to `false` in the editor settings | Set it in the root configuration |
