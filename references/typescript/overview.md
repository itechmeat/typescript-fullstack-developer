# TypeScript: overview and workflow

Read this file first for any work that writes, changes or reviews
TypeScript. It gives the rules that always hold and says which other file
of the folder a task needs.

This topic is the language: types, compiler options, modules, errors, async
code, naming. Runtimes, frameworks, linters and test runners are topics of
their own.

## Contents

- What good TypeScript is here
- Versions
- Rules that always apply
- The workflow
- Where to read more
- Vocabulary
- Tools of this topic

## What good TypeScript is here

The type checker is the first reviewer: it reads every line on every edit.
Code is written so that the checker can refuse the wrong program, and
nothing is done to make the checker look away. Three consequences run
through every file of this topic:

1. **Types say what is true.** A type that is wider than the truth
   (`string` for five known words, optional fields for states that exclude
   each other) moves the check from the compiler to the reader.
2. **Borders are explicit.** Data from outside is `unknown` until it is
   parsed. Inside, code trusts its types and does not check again.
3. **An escape is a debt.** `any`, a cast, `!` and a suppression comment
   each switch the checker off for one place. Each needs a reason that a
   reviewer can check, and the count of them does not grow by accident.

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
  [compiler-config.md](compiler-config.md).
- Before using an API of a library, read its installed declarations in
  `node_modules`. Memory of an API is often one major version old.

## Rules that always apply

1. The project compiles with no error under its own configuration before
   and after the change. Run the type check of the project,
   `bun run typecheck` ([compiler-config.md](compiler-config.md), "The
   type check command"), not only the tests: Bun and bundlers run
   TypeScript without checking it.
2. No compiler option is relaxed to make code compile. A changed option is
   a change of policy for the whole project and is decided as one.
3. No new `any`. A value of unknown shape has the type `unknown` and is
   narrowed where it is used.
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

## The workflow

1. **Read the ground.** The `tsconfig` in force for the files of the task
   (`tsc --showConfig`), the conventions of the nearest files, the
   installed versions. For a project not seen before, run
   `scripts/typescript/tsconfig-audit.ts` and report what it finds; do not
   fix options that the task did not ask to fix.
2. **Design the types first.** Write the types of the inputs, the outputs
   and the failures before the bodies. Illegal states that can be made
   impossible to write are made so here ([type-design.md](type-design.md)).
3. **Write the code against those types.** When the compiler objects, the
   first question is which of the two is wrong, the code or the type. The
   answer is never a cast.
4. **Check.** The type check, then the tests of the project. A statement
   that the compiler should enforce gets a type test with a negative
   control, as described in
   [../formal-verification/type-level.md](../formal-verification/type-level.md).
5. **Count the escapes.** Run `scripts/typescript/escape-hatch-scan.ts` on
   the changed folders. Every new escape is either removed or named in the
   report with its reason.
6. **Review your own change** with [review.md](review.md) before calling it
   done.

## Where to read more

| Read | When |
| --- | --- |
| [compiler-config.md](compiler-config.md) | Creating or changing a `tsconfig`, an error about an option, several projects in one repository |
| [upgrading.md](upgrading.md) | Upgrading TypeScript, an option reported as removed |
| [type-design.md](type-design.md) | Modelling data: unions, closed sets, optional fields, readonly, brands, `satisfies`, interface or type |
| [escape-hatches.md](escape-hatches.md) | `any`, `unknown`, casts, `!`, suppression comments, narrowing, a compile error that seems to need a cast |
| [functions-and-generics.md](functions-and-generics.md) | Signatures, overloads, generic parameters, inference, type-level code |
| [modules.md](modules.md) | Imports and exports, file extensions, type-only imports, the public entry of a package, layers and cycles |
| [errors.md](errors.md) | Returning a failure, throwing, catching, wrapping, error classes |
| [async.md](async.md) | Promises, cancellation, timeouts, concurrency, resources that must be released |
| [style.md](style.md) | Names, files, comments, constants |
| [review.md](review.md) | Reviewing a change, refactoring, the mistakes agents make in TypeScript |

## Vocabulary

- **Border**: a place where data enters the program from outside its type
  system: the network, a file, the environment, a database row, the result
  of `JSON.parse`, a message from another process, the output of a model.
- **Parser**: a function that takes `unknown` and returns a precise type or
  a failure. The only place where a border value gets its type.
- **Guard**: a function whose return type is `value is T`.
- **Closed set**: a fixed list of allowed values known when the code is
  written.
- **Escape**: `any`, a cast, a non-null assertion, a suppression comment.
- **Contract**: what other modules or other packages rely on: an exported
  name, its type, an error code, an option key.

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
