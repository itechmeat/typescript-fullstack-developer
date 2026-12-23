# Keeping a test suite small

Read this when a suite has grown slow or noisy, before deleting tests, and
when reviewing tests that someone else or an agent wrote. What proves a
requirement is in [evidence-and-tests.md](evidence-and-tests.md).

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
flags are candidates to read, not verdicts. Exit code 2 also means that a file
does not parse or that no test was found: that is no clean result.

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
