# Tests that should not be there

Read this when reviewing or pruning a suite: the three kinds of tests that
prove nothing, with examples, and how to find them. How to decide what to
write, and how to remove a test safely, is in [suite-size.md](suite-size.md).

## Contents

- Redundant tests
- Implementation-coupled tests
- Tautological tests
- Recognising them in a suite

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
