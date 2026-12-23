# TypeScript: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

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
