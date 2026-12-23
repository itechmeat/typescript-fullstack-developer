# TypeScript: overview and workflow

Read this file first for any work that writes, changes or reviews
TypeScript. It gives the rules that always hold and says which other file
of the folder a task needs.

This topic is the language: types, compiler options, modules, errors, async
code, naming. Runtimes, frameworks, linters and test runners are topics of
their own.

## Where to read more

| Read | When |
| --- | --- |
| [compiler-config.md](compiler-config.md) | Creating or changing a `tsconfig`, an error about an option, several projects in one repository |
| [upgrading.md](upgrading.md) | Upgrading TypeScript, an option reported as removed |
| [type-design.md](type-design.md) | Modelling data: unions, closed sets, optional fields, readonly, `satisfies`, interface or type; it leads to brands and type-level patterns |
| [escape-hatches.md](escape-hatches.md) | `any`, `unknown`, casts, `!`, suppression comments, narrowing, a compile error that seems to need a cast |
| [functions-and-generics.md](functions-and-generics.md) | Signatures, overloads, generic parameters, inference, type-level code |
| [modules.md](modules.md) | Imports and exports, file extensions, type-only imports, the public entry of a package, layers and cycles |
| [errors.md](errors.md) | Returning a failure, throwing, catching, wrapping, error classes |
| [async.md](async.md) | Promises, cancellation, timeouts, concurrency, resources that must be released |
| [style.md](style.md) | Names, files, comments, constants |
| [review.md](review.md) | Reviewing a change, refactoring, the mistakes agents make in TypeScript |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

1. The project compiles with no error under its own configuration before
   and after the change. Run the type check of the project,
   `bun run typecheck` ([compiler-config.md](compiler-config.md), "The
   type check command"), not only the tests: Bun and bundlers run
   TypeScript without checking it.
2. No compiler option is relaxed to make code compile. A changed option is
   a change of policy for the whole project and is decided as one.
3. No new `any`. A value of unknown shape has the type `unknown` and is
   narrowed where it is used. The one exception, a constraint on "some
   function", is in [escape-hatches.md](escape-hatches.md).
4. No cast to silence an error. Narrow with a guard, parse at the border,
   or fix the declaration that is wrong.
5. No `@ts-ignore` and no `@ts-nocheck`. `@ts-expect-error` with a reason
   is allowed for a negative control in a type test, and for a proven
   defect in the types of a dependency.
6. Expected failures are values in the return type. Thrown errors are for
   defects and broken invariants, and they carry a stable code and their
   cause.
7. Every promise is awaited, returned or given a handler.
8. A closed set of values is declared once, and its type, guard and tables
   derive from that one declaration.
9. No enum, no namespace, no parameter property: only syntax that can be
   erased. The code then runs unchanged wherever types are stripped.
10. Type imports are written as type imports.
11. Nothing speculative: no option, generic parameter, abstraction or
    defensive branch for a case that no caller has and no type allows.
12. When the rules of the project differ from this topic, the project
    wins. Say so in the report.

## Versions

The rules are written for the newest released TypeScript and checked
against TypeScript 7.1. Facts that depend on the version say so.

- Use the newest released TypeScript in a new project. Pin the exact
  version in `package.json`, taken from the registry at the time
  (`bun pm view typescript version`), never from memory.
- TypeScript 7 is a new compiler with the same language. It removed old
  options and the old JavaScript compiler API. A tool that imports the
  compiler (a framework checker, a documentation generator, a lint plugin
  with type information) must name TypeScript 7 as supported. Check before
  upgrading, and when one tool cannot follow, say so and keep the project
  on the newest version that tool accepts. Details in
  [upgrading.md](upgrading.md).
- Before using an API of a library, read its installed declarations in
  `node_modules`. Memory of an API is often one major version old.

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/typescript/tsconfig.app.json` | The configuration of an application that Bun or a bundler runs |
| `templates/typescript/tsconfig.lib.json` | The configuration of a published library |
| `templates/typescript/result.ts` | Failures as values, with its test `templates/typescript/result.test.ts` |
| `templates/typescript/errors.ts` | Error classes with code, cause and context, with `templates/typescript/errors.test.ts` |
| `templates/typescript/closed-set.ts` | One list, its union, guard and tables, with `templates/typescript/closed-set.test.ts` |
| `templates/typescript/unknown.ts` | Guards for reading `unknown` without a cast, with `templates/typescript/unknown.test.ts` |
| `templates/typescript/async.ts` | Cancellation, timeout, bounded concurrency, with `templates/typescript/async.test.ts` |
| `scripts/typescript/tsconfig-audit.ts` | Compares the resolved options of a project with `assets/typescript/compiler-options.json` |
| `scripts/typescript/escape-hatch-scan.ts` | Counts the escapes and fails when a count grew above a saved baseline |
