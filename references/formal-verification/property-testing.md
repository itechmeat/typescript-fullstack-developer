# Laws with fast-check

Read this when a statement says "for every input": pure functions, parsers,
codecs, reducers, validators, formatters, sorting and merging code.

Template that runs as copied: `templates/formal-verification/property.test.ts`.
For stateful components and async interleavings, read
[stateful-and-races.md](stateful-and-races.md).

## Contents

- Setup
- The shape of a property test
- Which law to write
- Generators
- The seeded fault
- Reading a failure and replaying it
- Run counts and seeds
- Preconditions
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

## Generators

The generator decides what the law covers. An input it never builds is not
covered.

- **Cover the domain that the contract names.** `fc.string()` builds
  printable ASCII, including the empty string and characters that need
  escaping. When the contract says "any text", ask for full Unicode with
  `fc.string({ unit: "grapheme" })`.
- **Make the interesting collisions likely.** Random strings almost never
  repeat or differ only by case. When the contract is about duplicates,
  mix a small alphabet into the generator:

  ```ts
  const tag = fc.oneof(
    fc.string(),
    fc.constantFrom("a", "A", " a", "b "),
  );
  ```

  A small key space (`fc.constantFrom("a", "b", "c")`) does the same for
  keys of a cache or a map.
- **Build valid structured input, do not filter for it.** Compose with
  `fc.record`, `fc.tuple`, `.map` and `.chain`. A `.filter` that rejects
  most values slows the run and may hide a whole region.
- **Build invalid input on purpose** for "no crash" laws: `fc.anything()`,
  or a valid value with one field replaced.
- **Check what the generator builds.** Sample it and count the inputs the
  statement is about:

  ```ts
  const lists = await fc.sample(tags, { numRuns: 1000, seed: 1 });
  const withDuplicates = lists.filter((list) => new Set(list).size < list.length);
  expect(withDuplicates.length).toBeGreaterThan(100);
  ```

Useful building blocks: `fc.integer({ min, max })`, `fc.nat()`,
`fc.bigInt()`, `fc.double({ noNaN: true })`, `fc.boolean()`, `fc.string()`,
`fc.stringMatching(/regex/)`, `fc.constantFrom(...)`, `fc.option(arb)`,
`fc.array(arb, { minLength, maxLength })`,
`fc.uniqueArray(arb, { selector })`, `fc.record({ ... })`,
`fc.tuple(...)`, `fc.oneof(...)`, `fc.shuffledSubarray(list)`,
`fc.subarray(list)`, `fc.date()`, `fc.uuid()`, `fc.jsonValue()`,
`fc.anything()`.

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
2. Add the counterexample as a named example test, so it stays covered on
   every run whatever the seed.
3. Fix what was wrong. Never fix a failure by narrowing the generator
   unless the input really is outside the contract, and then say so in the
   statement.

Known cases can also ride along with every run of the property:
`{ examples: [[input]] }`.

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

## Preconditions

`fc.pre(condition)` skips a run whose input does not fit. Each use shrinks
what the law covers.

- Prefer a generator that builds only fitting inputs.
- Use `fc.pre` only for conditions that depend on several generated values
  and are cheap to state.
- Adding `fc.pre` to make a failing law pass is a weakening.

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
