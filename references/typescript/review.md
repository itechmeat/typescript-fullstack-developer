# Review, refactoring and the mistakes agents make

Read this before calling a TypeScript change done, when reviewing someone
else's change, and when moving or renaming code.

## Contents

- Before the review
- The checklist
- Mistakes agents make
- Refactoring
- Reporting

## Before the review

Run, in this order, and read the output of each:

1. The formatter and the linter of the project.
2. The type check of the project. Not the tests alone: a runtime that
   strips types runs code that does not type-check.
3. The tests that cover the change.
4. `scripts/typescript/escape-hatch-scan.ts` on the changed folders.
5. When the change touched a `tsconfig`:
   `scripts/typescript/tsconfig-audit.ts`.

A check that was not run is reported as not run. "Should pass" is not a
result.

## The checklist

Types

- No new `any`, cast, `!` or suppression comment. Each one that stays has
  a reason on its line that a reviewer can test.
- No compiler option was relaxed and no file left the type check.
- States that exclude each other are a union with a tag, not optional
  fields.
- Closed sets are declared once; no literal of the set is typed again by
  hand.
- A table or a `switch` over a union fails to compile when a member is
  added.
- Exported functions state their return types.

Borders

- Every value from outside passes a parser before it has a type.
- Keys from outside are read with `Object.hasOwn` or from a `Map`.
- Numbers from text are parsed strictly: no `Number("")`, no `parseInt`
  that accepts a suffix.

Failures

- Expected failures are in the return type with a closed reason.
- Every `throw` throws an `Error` subclass; wraps pass `cause`.
- No empty `catch`, no log-and-continue, no default in place of an error.
- No fallback that the specification did not ask for.

Async

- No floating promise: no async callback handed to `forEach`, a listener
  or a timer without handling.
- Network calls have a time limit, and the limit stops the work.
- Resources are released on every path.
- No read, `await`, write on shared state.

Modules

- Types are imported with `import type`.
- No export without an importer, and none for a test.
- No import against the direction of the layers, type imports included.
- No new cycle.
- No `export *`, no leftover re-export after a move.

Text

- Names use the words of the domain, one word per concept.
- Comments say why. None narrates the change or the session.
- No commented-out code, no stub, no placeholder return.

Proof

- A statement the compiler should enforce has a type test with a negative
  control.
- Each new test was seen to fail once: with the fix reverted, or with the
  invariant broken on purpose.
- No runtime test repeats a guarantee the types already give.

## Mistakes agents make

Each of these has been observed often enough to check for by name.

1. **Writing an API from memory.** The remembered signature is from an
   older major version. Read the installed declarations first.
2. **Silencing the compiler.** A cast, a `!`, a suppression or a relaxed
   option in the same change that introduced the error. The error was the
   review.
3. **Defensive code for impossible states.** A check for a case that the
   type excludes, "to be safe". It cannot be tested and it teaches the
   reader to distrust the types.
4. **Speculative generality.** An option, a generic parameter, a plugin
   point or a configuration key that no caller uses.
5. **Stubs presented as work.** A function that returns a fixed value, a
   fallback to a fake, a `TODO` in place of a branch, reported as done.
6. **Swallowed errors.** A `catch` that returns an empty result, a `?.`
   that quietly skips required work, a promise nobody awaits.
7. **Parallel versions.** A `parseV2` next to `parse`, a new helper beside
   an existing one that did the same. Reshape the existing code.
8. **Bridges left behind.** Re-exports at old paths and exports added for
   tests.
9. **Synonyms.** A new word for a concept that already has one in the
   codebase, and literals of a closed set typed again by hand.
10. **Comments about the work.** References to the task, the plan, the
    earlier attempt or the conversation. They mean nothing to the next
    reader.
11. **Tests of what types guarantee**, and tests that pass with the code
    under test removed.
12. **`satisfies` where an annotation is needed**, so that a value meant
    to change keeps the narrow type of its first content.
13. **`String(value)` or a template literal on `unknown`.**
14. **A spread of defaults under `exactOptionalPropertyTypes`** that
    copies `undefined` over a default.
15. **A type-only import that crosses a layer**, because it "costs
    nothing".
16. **Reformatting or re-sorting files the task did not touch.** The diff
    hides the change, and it collides with other work in progress.
17. **Working around a tool failure that was never reproduced.** Read the
    error and reproduce it before changing configuration.
18. **Trusting a green run.** Tests and the type check prove what they
    cover. A boundary nobody checks is not proven by silence.

## Refactoring

- A move and a change of behaviour are two changes. Mixed in one, neither
  can be reviewed.
- Rename with the tools of the language where possible, then search the
  repository for the old name in strings, documentation, configuration and
  comments. A rename is done when the old word is gone from every surface.
- Change the existing code. Do not add a parallel new path and leave the
  old one "until later".
- When a defect is found, look for the same defect in the sibling places.
  One fix of one instance leaves the class of defect in the code.
- A stricter option or a new rule lands with a dated list of the files or
  packages still exempt. The list only gets shorter, and a check refuses
  additions to it.
- The compiler is the refactoring tool: change the type first, then
  follow the errors. A cast added on the way cuts that thread.

## Reporting

A report on a TypeScript change says:

- what was run and what each run printed (type check, tests, scans);
- every new escape with its reason, or "none";
- every rule of this topic that was not followed and why, including the
  case that a rule of the project took precedence;
- what was not verified.
