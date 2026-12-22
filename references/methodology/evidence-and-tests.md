# Evidence, and how many tests to write

Read this when deciding what proves a requirement, before writing any
test, when a suite has grown slow or noisy, and when reviewing tests that
someone else or an agent wrote.

## Contents

- The principle
- From a requirement to its evidence
- What example tests are still for
- What not to write
- A test must be able to fail
- The size of a suite
- Pruning
- Mocks and fakes
- Speed and determinism
- Reviewing tests
- When the evidence is enough

## The principle

Tests are not the goal and their number is not a measure of quality. The
goal is that each requirement is shown to hold by evidence that could
have shown the opposite. Evidence is chosen from the strongest and
cheapest kind down:

| Order | Evidence | Covers | Cost to keep |
| --- | --- | --- | --- |
| 1 | Types | Every call, on every edit | None |
| 2 | A law (property test) | Every generated input of pure code, every sequence of operations of a component | One test per law |
| 3 | A model check | Every reachable state of a protocol, within stated bounds | One model per protocol |
| 4 | An example test | One named case | One test per case, for ever |

How each of the first three is written is the subject of
[../formal-verification/overview.md](../formal-verification/overview.md).

An example test is written **only for what the first three leave
uncovered**. This is the rule that keeps a suite small. It is the
opposite of the habit of writing an example for every function, branch
and input class: that habit produces suites where forty tests restate one
law badly, the run takes minutes, and a real failure is lost among the
ones caused by refactoring.

Authors and agents overproduce tests because writing one more feels like
diligence and costs nothing at the moment. The cost comes later and falls
on everyone: each test is read at review, run on every change, and fixed
whenever the code it mirrors moves.

## From a requirement to its evidence

Before writing a check, fill in `templates/methodology/evidence-plan.md`:
one row per requirement. Ask in this order and stop at the first yes.

1. **Can the wrong case be made impossible to write?** A state that
   cannot hold foreign data, ids that cannot be swapped, a case that
   cannot be forgotten. Evidence: types, with a negative control. No
   runtime test of this requirement is owed.
2. **Does the requirement say "for every"?** Round trips, totals,
   ordering, idempotence, "never below zero", "the same result as the
   simple version", "invariants hold after any sequence of operations"
   **of one actor**. Evidence: a law with a seeded fault. No list of
   examples is owed. When the sequence mixes the steps of several actors, or
   one of them can fail between two steps, the answer here is no: go on to 3.
3. **Does it depend on the order of events between actors, or survive a
   crash, a retry, a duplicate?** "In every interleaving" says "for every"
   and belongs here all the same: a generated sequence of calls in one process has no
   second actor and no crash. Evidence: a model, plus the tie from
   the model to the code.
4. **What is left?** Usually: the exact outcome of the cases the
   specification names, the wiring between parts, and the behaviour at
   the real borders. Evidence: example tests, as few as cover it.

The plan states for each requirement which evidence was chosen and why
the stronger kind does not apply. "Example tests, because a law seemed
hard" is not a reason; a requirement with "every" in it is a law.

## What example tests are still for

1. **The pair of a requirement.** The case the specification names and
   the near miss it refuses: 50.00 ships free, 49.99 does not. A law
   says that totals add up; only the pair says where the edge is.
2. **Wiring.** That the parts are connected: the route calls the use
   case, the use case saves, the right status comes back. One test per
   path through the wiring, with real parts, not one per branch of the
   logic behind it.
3. **Real borders.** The queries against a real database of the same
   engine, the serialisation that crosses the network, the parser against
   real samples. Data and schema drift is found here and nowhere else.
4. **A few end-to-end journeys.** The handful of paths whose failure
   would wake someone at night, and their main failure. They are the
   ground truth that the pieces add up. A handful, not a suite.
5. **Regressions** that no stronger evidence covers. A failing example is
   enough to reproduce a bug. When a law or a type then covers the
   statement, the example goes into the law as a named seed that runs
   first (`examples` in fast-check), and the separate test is deleted. It stays
   a test of its own when no law covers it, or when the contract names the
   case.
6. **Code that no stronger evidence reaches.** Formatting for display,
   glue around a library, a one-off script worth keeping.

## What not to write

- **A runtime test of what the types guarantee.** A test that a function
  rejects a wrong tag, when the tag is a union and the call does not
  compile.
- **Examples that restate a law.** Twelve inputs to a parser next to the
  round-trip law. Keep the law and the pair.
- **One test per branch of the implementation.** Tests follow the
  requirements, not the control flow. Such tests break on every
  refactoring and prove only that the code is the code.
- **A test of a mock.** The test sets up a fake to return a value and
  then asserts that value came back.
- **Tests of the framework or the library.** That the router routes and
  the schema library validates.
- **Getters, constants, trivial mappers.** Nothing there can be wrong in a
  way a test would notice and the compiler would not.
- **The same behaviour at three levels.** A rule proven by a law is not
  proven again through the handler and again through the browser.
- **Snapshots of large outputs.** They assert everything and therefore
  nothing: the diff is accepted without being read. A snapshot is
  acceptable for a small, stable, human-reviewed artefact.
- **Tests added to raise a coverage number.** Coverage shows which lines
  ran, not which behaviour is checked.

## A test must be able to fail

A check that cannot fail is decoration. Each kind of evidence shows that
it can:

- A type guarantee has a line that must not compile.
- A law has a seeded fault it catches, and a witness that its generator
  reaches the interesting cases.
- A model has a control with the rule removed, where the invariant
  breaks.
- An example test was seen red before the code existed, or with the fix
  reverted, and the failure message was read.

After the change, challenge the evidence as a whole with a mutation
sample over the lines the change added:

```bash
bun <skill>/scripts/methodology/mutation-sample.ts --file src/pricing.ts \
  --test "bun test src/pricing.test.ts" --lines 20-64 --count 10
```

It flips a comparison, swaps a boolean, shifts a number, and runs the
checks each time. A survivor is an edit that no check noticed. For each
one decide: a behaviour is unchecked (add the pair for that edge, or
strengthen the law), or the code at that place is not needed (remove it),
or the edit changes nothing observable (say so). Do not answer a survivor
with one more test by reflex; often the right answer is a stronger law.

Restrict the sample to the code under test with `--lines`. An edit that
lands in a helper the test itself uses as its oracle tells nothing.

A sample of about ten edits separates checks that test behaviour from
checks that only run the code. A full mutation run with a dedicated tool
is for the few modules where a defect is expensive.

## The size of a suite

There is no right number of tests, but there are signs of too many:

- more lines of test than of source, in code that is not a parser or a
  protocol;
- many tests fail together for one cause;
- a refactoring with no change of behaviour breaks tests;
- titles that differ in one word, bodies that differ in one literal;
- a suite too slow to run on every change, so it is run rarely;
- nobody can say which requirement a given test protects.

```bash
bun <skill>/scripts/methodology/test-inventory.ts tests src --src src
```

It prints the counts, the ratio of test lines to source lines, the
largest test files, and the tests that prove little: no assertion, only
"something came back" assertions, snapshot only, duplicate titles,
disabled tests, tests that assert what they told a mock to return. The
flags are candidates to read, not verdicts.

For a new change, a rule of thumb: the evidence plan has one row per
requirement, and the number of example tests is close to the number of
rows that ended at example, times two for the pair. A change with three
requirements and thirty new tests needs a second look.

## Pruning

Deleting a test is part of the work, with the same care as deleting
code.

A test may go when one of these is shown:

- stronger evidence now covers the same statement (name it);
- another test states the same requirement and would fail when it is broken
  (name the test and the requirement);
- it asserts nothing that could be wrong;
- the behaviour it describes was removed from the specification.

How to do it:

1. Name what covers the statement instead.
2. Run a mutation sample over the code the test covered, before and
   after the deletion. A new survivor says: keep the test. No new survivor
   **supports** the deletion and does not justify it: about ten edits were tried, and
   the behaviour that only this test checks may be in an eleventh. The
   justification is step 1. A sample that ends inconclusive (exit 3: a
   timeout, a signal, a runner that did not start) supports nothing.
3. Delete it in a change of its own or as a named step, and say in the
   report what was deleted and why.

A test may not go because it fails, is slow, or is in the way of a
change. That is weakening a check, and it is the owner's decision:
[../formal-verification/change-control.md](../formal-verification/change-control.md).

## Mocks and fakes

- Pure domain code needs none: its inputs are values.
- At the edges, prefer the real thing run locally (the real database
  engine, the real serialiser), then a small fake that implements the
  same interface and is itself simple enough to trust.
- Mock only what cannot be run or controlled: a third-party service
  without a test mode, time, randomness.
- A fake is typed against the interface it stands for, so it fails to
  compile when the interface moves.
- A test that needs five mocks to run is reporting a design problem: the
  logic is tangled with the effects. Move the decision into a pure
  function and test that.

## Speed and determinism

- The checks an author runs on every change finish in seconds. Slow ones
  (model checks, end-to-end journeys) run in the build and before a
  merge.
- A check gives the same answer on every run. No real clock, no real
  randomness without a seed, no order dependence, no shared state between
  tests, no fixed waits.
- A flaky check is a defect with a cause: find it. A check that is
  retried until it passes teaches everyone, agents included, to ignore
  red.
- A failure says what was expected and what came instead, in one screen.

## Reviewing tests

For each test in a change, ask:

1. Which requirement does it protect? No answer: delete.
2. Is there stronger evidence for that requirement? Then this is
   redundant.
3. Does it assert an outcome the specification names, with exact
   values? Or only that something ran?
4. Would it fail if the behaviour were wrong? Was that seen?
5. Would it survive a refactoring that keeps the behaviour?
6. Did the same author write the code and this expectation from the same
   reading? Then check the expectation against the specification, not
   against the code.

## When the evidence is enough

- Every requirement of the specification has a row in the evidence plan
  with a check that was seen to fail.
- The mutation sample over the changed lines has no unexplained
  survivor.
- The inventory shows no flagged test in the change.
- What is not covered is written in the report as not covered.

More tests beyond that point add cost, not confidence. Stop.
