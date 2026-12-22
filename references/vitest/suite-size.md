# How many tests to write

Read this before writing tests for a change, when reviewing tests that
someone or an agent wrote, and when a Vitest suite has grown slow or
noisy. The principle and the evidence plan are the topic `methodology`;
types, laws and models are the topic `formal-verification`. This file
shows how the principle looks in Vitest code: what to write, what not,
and how to remove what should not be there.

## Contents

- The rule
- Deciding, statement by statement
- Redundant tests
- Implementation-coupled tests
- Tautological tests
- Recognising them in a suite
- Removing a test
- What a good small suite looks like
- Before reporting

## The rule

Tests must not multiply without control. Each statement the code must
satisfy is covered first by the strongest cheap evidence, and an example
test is written only for what that evidence leaves uncovered:

1. **Types**: the wrong call does not compile. Cost: none per run.
2. **A law** (a property test with generated inputs): the statement holds
   for every input. One test replaces a table of examples.
3. **A model** of a protocol, checked in every reachable state.
4. **An example test** in Vitest: one named case. It costs a run on every
   change and a fix whenever the code it touches moves, for as long as it
   exists.

Each test must be able to fail: it was seen red before the code existed,
or with the fix reverted, or against a seeded fault. A test that has never
been seen to fail is not evidence.

## Deciding, statement by statement

Before writing a test, write the statement it protects in one sentence,
from the requirement, not from the code. Then:

| The statement | Evidence | Vitest tests owed |
| --- | --- | --- |
| "An order id cannot be passed where a user id is expected" | Types, with one `@ts-expect-error` line | None at run time |
| "Parsing a formatted duration gives back the same value, for any value" | A law | One property test, no table of examples |
| "Totals of 50.00 or more ship free, 49.99 does not" | The pair the requirement names | Two cases, in one `test.for` |
| "POST /orders saves the order and answers 201 with its id" | Wiring | One test through the route, real parts |
| "The toggle reports the new state once when clicked" | Component behaviour | One browser test |
| "Two workers never process the same job" | A model, tied to the code by trace replay | The replay test only |

The count of example tests for a change is close to the number of
statements that ended at "example", times two for the pairs. Three
statements and thirty new tests means the tests restate each other.

## Redundant tests

A redundant test checks a statement that other evidence already checks.
It cannot fail alone: every edit that breaks it also breaks the stronger
check.

```ts
// Redundant: a table that restates the round-trip law next to it.
test.for(["1h", "30m", "1h30m", "2h5m", "0m", "90m"])("parses %s", (input) => {
  expect(format(parse(input))).toBe(normalise(input));
});
```

Keep the law and the pair at the edge (`"0m"` and the first invalid
input); delete the table.

Other forms in Vitest suites:

1. **The same rule at three levels**: a pricing rule tested in a unit
   test, again through the Hono route, again in the browser. Keep it at
   the lowest level that proves it; the route test proves only the wiring,
   the browser test only what the user sees.
2. **A runtime test of a type**: `expect(() => cancel("shipped" as
   never)).toThrow()` for a union the compiler already refuses.
3. **A test per prop or per variant** of a component, each checking a
   class name.
4. **A second test of the same bug** after a regression: one regression
   test at the place the bug lived, not one per layer it crossed.
5. **Testing the library**: that Zod refuses a wrong type, that a Base UI
   switch toggles, that Hono returns 404 for an unknown path. Test what
   your code adds: the schema's own rules, your label and callback, your
   error shape.

## Implementation-coupled tests

An implementation-coupled test fails when the code changes without any
change of behaviour. It reads like documentation of the current code, and
every refactoring breaks it.

```ts
// Coupled: asserts how the result is computed, not what it is.
test("total uses the tax helper", () => {
  const spy = vi.spyOn(tax, "rateFor");
  total(cart);
  expect(spy).toHaveBeenCalledWith("DE");
});
```

Assert the outcome instead: `expect(total(cartInGermany)).toBe(119_00)`.

Forms in Vitest suites:

1. **Call assertions on your own collaborators** (`toHaveBeenCalledWith`
   on a function of your own module). A call assertion belongs at a real
   border, where the call is the contract: the request sent to a mail
   service, the event published to a queue.
2. **Module mocks of your own modules** to reach a branch. The test now
   checks the code against a copy of your assumptions. Pass the
   collaborator in, or test through the public function.
3. **Snapshots of rendered markup or whole objects**: they fail on every
   change of structure ([snapshots.md](snapshots.md)).
4. **Queries by class name or DOM structure** in component tests; find
   elements by role and name ([browser-mode.md](browser-mode.md)).
5. **Exports, flags or parameters that exist only for tests**: a
   `__resetForTests()`, an `export` of an internal helper, a `testMode`
   option. Production code carries the seam forever. Test through the
   public API, or move the logic into a pure function that the public API
   uses.
6. **One test per branch of the implementation.** Tests follow the
   statements of the requirement, not the `if`s of the code.

## Tautological tests

A tautological test cannot fail, because its expected value comes from
the same place as the actual value.

```ts
// Tautology: the test tells the double what to return, then checks it.
const repo = { find: vi.fn().mockResolvedValue(order) };
expect(await repo.find("o1")).toBe(order);

// Tautology: the expected value is computed by the code under test.
expect(price(item)).toBe(price(item));
expect(slugify(title)).toBe(title.toLowerCase().replaceAll(" ", "-")); // a copy of the implementation
```

Other forms:

1. **No assertion** at all; Vitest fails these when
   `expect.requireAssertions` is on, as in the template config.
2. **Only "something came back"**: `toBeDefined()`, `toBeTruthy()`,
   `not.toThrow()` on a function that cannot throw.
3. **An expected value written by running the code**: a snapshot or a
   literal pasted from the first run of new code, never checked against
   the requirement.
4. **A test that passes with the code removed**: a test written with a
   `done` callback (measured: such a test passed in 5.1.2 although its
   assertion was false), or a `.skip` forgotten in place.

## Recognising them in a suite

Signs that a suite has too many tests:

1. Many tests fail together for one cause.
2. A refactoring with no change of behaviour breaks tests.
3. Titles differ in one word, bodies in one literal.
4. More lines of test than of code outside parsers and protocols.
5. Nobody can name the requirement a given test protects.

Tools:

```bash
bun <skill>/scripts/methodology/test-inventory.ts src --src src   # counts, weak and mock-echo tests
bun <skill>/scripts/vitest/test-smells.ts src                     # Vitest-specific passes-when-it-should-fail
bun <skill>/scripts/methodology/mutation-sample.ts --file src/pricing.ts \
  --test "bunx vitest run src/pricing" --lines 10-60 --count 10   # do the tests catch edits?
```

Both scanners list candidates; read each before acting. The mutation
sample answers the question that matters: when a line of the code
changes, does any test notice? A survivor is an unchecked behaviour (add
the pair or strengthen the law) or unneeded code (delete it), not a
reason to add tests by reflex.

## Removing a test

A test may be deleted when one of these is shown:

1. Stronger evidence covers the same statement; name it.
2. Another test fails for the same reason on the same edits.
3. It cannot fail (a tautology).
4. The behaviour it describes was removed from the requirement.

Procedure:

1. Name what covers the statement instead.
2. Run the mutation sample over the code the test covered, before and
   after deleting it. No new survivor: the test was redundant.
3. Delete in a change of its own or as a named step, with the reason in
   the report.
4. Delete the test-only seam that the test needed, in the same change.

A test is never deleted because it fails, is slow or is in the way.
That is weakening a check, and it is the owner's decision (the topic
`formal-verification`). A test that fails may have found a bug.

## What a good small suite looks like

For a feature in the stack of this skill (a Hono route with a Zod schema,
a pure core, a React component):

| Part | Evidence | Count |
| --- | --- | --- |
| The schema at the border | Types from the schema; examples only for the rules the schema adds (a refine, a transform) | One pair per added rule |
| The pure core (pricing, a state machine) | Laws with fast-check under Vitest (the predicate asserts with `expect`, which `requireAssertions` counts), plus the pairs the requirement names | One property per law, two examples per named edge |
| The route | One test per path through the wiring: success, refused input, a missing resource | Three to five |
| The component | One browser test per behaviour the user sees | Two to four |
| The whole journey | One end-to-end path for the feature's main use, if it is critical | Zero or one |

Such a suite:

1. Runs in seconds while editing (`--since-last-run`), so it is run on
   every change.
2. Fails in one place for one bug, with a message that names the
   statement.
3. Survives a refactoring that keeps the behaviour.
4. Maps every test to a statement; a reader can say what each protects.
5. Catches the seeded faults of a mutation sample over the changed lines.

## Before reporting

1. Every new test names its statement in its title.
2. Every new test was seen to fail.
3. No new test restates types, a law or another test.
4. Tests deleted in the change are listed with what covers them now.
5. What is not covered is written in the report as not covered.
