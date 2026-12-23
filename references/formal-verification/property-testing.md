# Laws with fast-check

Read this when a statement says "for every input": pure functions, parsers,
codecs, reducers, validators, formatters, sorting and merging code.

Template that runs as copied: `templates/formal-verification/property.test.ts`.
For stateful components and async interleavings, read
[stateful-and-races.md](stateful-and-races.md).

How to build the inputs is in [generators.md](generators.md).

## Contents

- Setup
- The shape of a property test
- Which law to write
- The seeded fault
- Reading a failure and replaying it
- Run counts and seeds
- Mistakes that make a property worthless
- Version notes

## Setup

```bash
bun add -d fast-check
```

Import the namespace and always await the assertion:

```ts
import { expect, test } from "bun:test";
import * as fc from "fast-check";

test("sorting is idempotent", async () => {
  await fc.assert(
    fc.property(fc.array(fc.integer()), (input) => {
      const once = sortNumbers(input);
      expect(sortNumbers(once)).toEqual(once);
    }),
  );
});
```

A property fails when its body throws or returns `false`. Use the
assertions of the test runner inside the body: the report then shows the
difference.

## The shape of a property test

Write each law as a factory that takes the implementation:

```ts
const roundTrip = (subject: Codec) =>
  fc.property(fields, (input) => {
    expect(subject.decode(subject.encode(input))).toEqual(input);
  });

test("round trip holds", async () => {
  await fc.assert(roundTrip(codec));
});
```

The same law then runs on the real subject, where it must hold, and on the
seeded fault, where it must fail. One law per factory, named after the
statement it checks.

## Which law to write

Start from the statement, not from the function. These shapes cover most
cases:

| Law | Body of the property |
| --- | --- |
| Round trip | `decode(encode(x))` equals `x` |
| Idempotence | `f(f(x))` equals `f(x)` |
| Determinism | two calls with equal input give equal output |
| Order independence | `f(shuffle(xs))` equals `f(xs)` |
| Invariant of the output | the output is sorted, unique, within the limit, well formed |
| Conservation | a total, a count or a set of ids is the same before and after |
| Agreement with a reference | `fast(x)` equals `obvious(x)` |
| Inverse pair | `undo(apply(state, change))` equals `state` |
| Metamorphic | a known change of the input gives a known change of the output |
| No crash | for every input the result is a value or a typed error |

Do not rebuild the subject inside the test. A property that computes the
expected value with the same algorithm proves that the code equals itself.
The reference in "agreement with a reference" must be the obvious slow
version, written independently.

A single law rarely pins a function down. Sorting is idempotent, and so is
a function that returns an empty list. Combine an invariant of the output
(sorted) with conservation (same elements).

## The seeded fault

Next to each law, keep a copy of the subject with the smallest plausible
mistake and a test that the law catches it:

```ts
test("round trip catches the codec that does not escape", async () => {
  let report = "";
  try {
    await fc.assert(roundTrip(codecWithoutEscaping), { seed: 1 });
  } catch (error) {
    report = String(error);
  }
  expect(report).toContain("Counterexample");
});
```

The fault test uses a fixed seed so that it is the same on every run.
Before fixing the seed, try about twenty seeds. When some of them miss the
fault, the generator is too weak: strengthen it instead of picking a lucky
seed.

Both template files in this skill needed a stronger generator before their
faults were caught. Expect the same in real code. That is the purpose of
the fault.

## Reading a failure and replaying it

A failure report looks like this:

```
Error: Property failed after 2 tests
{ seed: 42, path: "1:1:2:3", endOnFailure: true }
Counterexample: [[0,-1]]
Shrunk 32 time(s)
```

- **Counterexample** is the input after shrinking: the smallest input the
  library found that still fails. Read it first.
- **seed** and **path** replay exactly that input:

  ```ts
  await fc.assert(property, { seed: 42, path: "1:1:2:3", endOnFailure: true });
  ```

Order of work on a failure:

1. Read the counterexample and decide what is wrong: the code, the
   statement or the generator (it built an input outside the contract).
2. Add the counterexample to the law as `{ examples: [[input]] }`, so it
   runs first on every run whatever the seed. Make it a named example test
   when no law covers it or the contract names the case.
3. Fix what was wrong. Never fix a failure by narrowing the generator
   unless the input really is outside the contract, and then say so in the
   statement.

## Run counts and seeds

- The default is 100 runs per property with a new seed on every run. Keep
  the random seed, locally and in the build: new seeds find new bugs, and
  every failure prints what is needed to replay it.
- Raise the count where the input space is large and the code is cheap:
  `{ numRuns: 1000 }`. Set a project default once in the test setup file
  with `fc.configureGlobal({ numRuns: 300 })`.
- Do not pin the seed of a law to make an occasional failure go away. An
  occasional failure is a real counterexample: replay it and read it.
- Lowering `numRuns` is a weakening.

## Mistakes that make a property worthless

- The body has no assertion, or it catches the error it should report.
- The expected value is computed with the code under test.
- The generator cannot build the input the statement is about.
- The property is not awaited, so the test ends before it fails.
- The subject reads the clock, random numbers or global state. Pass them
  in as parameters and generate them.
- State leaks between runs. Create the subject inside the body.
- The law is so weak that a constant function satisfies it.

## Version notes

- Since fast-check 5, `fc.assert` always returns a promise and the package
  has no default export. Awaiting `fc.assert` and importing the namespace
  works in older versions too, so write it that way everywhere.
- Since fast-check 5, `fc.property` takes an async predicate too, and
  `fc.asyncProperty` is a deprecated name for it: the linter of
  `lint-format` reports it (`typescript/no-deprecated`). Older versions
  need `fc.asyncProperty`.
- In fast-check 5, a run time limit and a timeout are plugins, passed as
  `{ plugins: [fc.timeout(1000)] }`. The run parameters of the same names
  are gone.
- When an API here does not match the installed version, read the type
  declarations of the installed package before guessing.
