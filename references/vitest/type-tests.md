# Type tests

Read this when an API has computed types (generics, conditional or
mapped types, overloads, inferred return types) whose behaviour is part
of its contract, or when setting up Vitest's typecheck mode. How to make
wrong states unwritable in the first place is the topics `typescript` and
`formal-verification`; this file is about checking such types with
Vitest. Facts checked on Vitest 5.1.2 with TypeScript 7.1.2.

## Contents

- When a type test is owed
- Where type tests live and what checks them
- The matchers
- Negative cases
- The typecheck mode
- Errors and fixes

## When a type test is owed

1. **Owed**: a public generic API whose inferred types users rely on: an
   event emitter keyed by name, a typed client generated from routes, a
   `pick`-like helper, a builder whose methods narrow the type, a
   function with overloads.
2. **Not owed**: a function with plain annotated parameters and return
   type. The annotation is the check; a type test restates it.
3. **Not owed**: a runtime test of what the types already guarantee. When
   a wrong call does not compile, no runtime test of that wrong call is
   needed (see [suite-size.md](suite-size.md)).

## Where type tests live and what checks them

1. **Type tests go into `*.test-d.ts` files**, next to the code. The
   runtime `include` of Vitest does not match `.test-d.ts`, so they never
   run as code; `expectTypeOf` does nothing at run time.
2. **The default checker is the project's `bun run typecheck`**, which
   already runs in the gate (the command:
   `references/typescript/compiler-config.md`). Keep the `*.test-d.ts`
   files inside the `include` of a tsconfig it checks
   (`templates/vite/tsconfig.test.json` in a Vite project); a failing
   type test is then a compile error with a file and a line. Measured: a
   wrong `toEqualTypeOf` in `templates/vitest/types.test-d.ts` failed
   `bun run typecheck` with TS2344. No separate `test:types` script.
3. `expectTypeOf` may also appear inside a runtime test, next to the
   runtime assertions about the same value. The compiler checks it there
   too.

## The matchers

Import `expectTypeOf` and `assertType` from `vitest`.

| Matcher | Checks |
| --- | --- |
| `toEqualTypeOf<T>()` | The type is exactly `T` |
| `toExtend<T>()` | The type is assignable to `T` (`toMatchTypeOf` is deprecated) |
| `toMatchObjectType<T>()` | An object type has these properties with these types; stricter than `toExtend`, the default for objects |
| `toBeCallableWith(...args)` | A call with these arguments compiles |
| `.parameter(n)`, `.parameters`, `.returns`, `.resolves`, `.items`, `.instance` | Move to a part of the type, then assert |
| `.branded.toEqualTypeOf<T>()` | Equality that treats `{ b } & { c }` and `{ b; c }` as the same |
| `toBeString()`, `toBeBoolean()`, `toBeNever()`, `toBeAny()`, `toBeUnknown()` and similar | The type is that primitive or special type |

1. **Prefer the type argument form**: `toEqualTypeOf<{ a: string }>()`
   over `toEqualTypeOf({ a: "" })`. Its error message names the expected
   and the actual type; the value form infers a type and reports a vague
   mismatch.
2. `toEqualTypeOf` is strict about the shape: an intersection is not equal
   to the merged object type. Measured: without `.branded` the comparison
   of `{ a: { b: 1 } & { c: 1 } }` with `{ a: { b: 1; c: 1 } }` failed;
   with it, it passed. `.branded` is slow on deep types; use it only
   there.
3. Read a failure from the second line: "Type 'X' does not satisfy the
   constraint '"Expected: string, Actual: number"'" names both types.
   For `toBeString()` and the like the message is "This expression is not
   callable", and the next line names the actual type.

## Negative cases

A type test that only says "this compiles" cannot fail when the type
becomes too wide (`any` accepts everything). Every positive statement
gets a negative one:

```ts
// @ts-expect-error "user.renamed" is not an event
assertType(on("user.renamed", () => {}));
```

1. `@ts-expect-error` fails the compile when the next line has no error,
   so a type that became too permissive is caught.
2. **Keep the line minimal and write the reason after the directive.**
   The directive accepts any error, including a typo
   (`assertType<string>(answr)` "passes" because `answr` does not exist).
   One call per directive, and nothing else on the line that could fail.
3. `expectTypeOf(value).not.toBeAny()` guards an inferred type against
   silently becoming `any` (measured: it fails to compile for an `any`).

## The typecheck mode

`vitest --typecheck` runs `tsc --noEmit` and reports each `test` of a
`*.test-d.ts` file as a test with its name. It is marked experimental in
5.1. It worked with TypeScript 7.1.2 in this check.

1. **Not the default here.** The gate's `bun run typecheck` already checks the
   same files. Use the typecheck mode when type failures must appear in
   the test report by name (a library whose types are its product).
2. **With `test.projects`, the CLI flag does nothing in 5.1.2.** Measured:
   `vitest run --typecheck` ran no type tests in a config with inline
   projects; `typecheck: { enabled: true }` in the config (root or
   project) worked. Set it in the config, or rely on `bun run typecheck`.
3. The mode also reports type errors in source files as unhandled errors
   of the run (measured: a missing `vite/client` type for
   `import.meta.env` failed the run). `typecheck.ignoreSourceErrors`
   silences them; fix them instead.
4. Test names inside type test files are read statically: `test.for`
   titles are shown as written.
5. `typecheck.only` runs only the type tests. With `test.projects` the flag
   `--typecheck.only` does nothing either; set it in the config.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A wrong type test passes `bun run test` | `.test-d.ts` is never run; only the compiler checks it | Run `bun run typecheck`; keep the file in the `include` of a checked tsconfig |
| `--typecheck` reports no type tests | Inline projects in 5.1.2 | `typecheck: { enabled: true }` in the config |
| `toEqualTypeOf` fails on two types that look the same | Intersection against merged object | `.branded.toEqualTypeOf<T>()`, or rewrite the expected type |
| `@ts-expect-error` passes on a broken line | The directive accepts any error, typos too | One minimal call per directive, with the reason |
| Unhandled `TypeCheckError` from a source file | Typecheck mode reports source errors | Fix the source type error |
| `This expression is not callable` on `toBeString()` | The actual type is not a string | Read the next line of the message |
