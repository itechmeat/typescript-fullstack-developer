# How many tests to write

Read this before writing tests for a change, when reviewing tests that
someone or an agent wrote, and when a Vitest suite has grown slow or
noisy. The principle and the evidence plan are the topic `methodology`;
types, laws and models are the topic `formal-verification`. This file
shows how the principle looks in Vitest code: what to write, what not,
and how to remove what should not be there.

The kinds of tests to remove, with examples, are in
[tests-to-remove.md](tests-to-remove.md).

## Contents

- The rule
- Deciding, statement by statement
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
