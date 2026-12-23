# The loop of one change

Read this when carrying out a change step by step, when handing work to
an agent or receiving it back, and when writing the report.

## Contents

- The steps
- Red first, and read the red
- The smallest step
- Refactoring inside the loop
- A bug
- Working with agents
- Review by someone else
- The report
- When to stop and ask

## The steps

1. **Requirement.** Find the requirement in the specification. If it is
   missing or unclear, write or fix it first and get the owner's word on
   what it says: [spec-driven.md](spec-driven.md).
2. **Language.** Check the words against the glossary. Add a missing word
   before naming anything in code:
   [domain-modeling.md](domain-modeling.md).
3. **Model.** Change the types first. Make the new rule expressible and
   the illegal case impossible to write. Let the compiler list every
   place that must follow.
4. **Evidence plan.** One row per requirement: the strongest cheap
   evidence, and what is left for examples:
   [evidence-and-tests.md](evidence-and-tests.md).
5. **Evidence first.** Write the check. Run it. Read the failure.
6. **Code.** The least code that makes the checks pass. Nothing the
   requirement does not ask for.
7. **Refactor.** With everything green, remove duplication and improve
   names. Behaviour does not change in this step.
8. **Challenge.** The seeded fault of each law, and a mutation sample
   over the changed lines.
9. **Prune.** Delete what the new evidence made redundant.
10. **Report.**

Steps 5 to 7 repeat per requirement, in small rounds. Steps 1 to 4 are
done once for the change, before the first line of code.

## Red first, and read the red

Evidence written after the code confirms what the code does. Evidence
written before it says what the code must do. So the check comes first,
whatever kind it is: the line that must not compile, the law, the model,
the example.

A red run is evidence only when it is red for the reason the requirement
names:

- The failure message is read. "Expected 90.90, received 91.00" is the
  right red for a pricing rule. "Cannot find module" is not; fix that and
  run again.
- A check that passes on its first run, before the code exists, is wrong.
  It tests something else, or nothing. Fix the check.
- For a law, the first red comes from the missing implementation, and
  then the seeded fault must also turn it red.
- For a type guarantee, the "red" is the negative control: the line under
  `@ts-expect-error` really is an error, which the compiler confirms by
  not complaining about an unused directive. Any error satisfies the
  directive, a misspelt name too: remove it once and read that the message
  is about the guarantee.

Give expected values that come from the specification, not from running
the code. An expected value copied from the output of the implementation
makes the test agree with whatever the implementation does, including
its bug.

## The smallest step

- One requirement, one round. Do not write the evidence for five
  requirements and then the code for all of them: when something fails,
  the cause is one of five.
- Each round ends green and can be committed.
- When a step turns out larger than expected, stop, revert to green and
  split it. Pushing through a long red phase is where unplanned design
  and stray edits come from.

## Refactoring inside the loop

- Only on green.
- A move and a change of behaviour are separate steps, separate commits.
- The checks do not change during a refactoring. If a check must change,
  the step is changing behaviour, or the check was tied to the
  implementation and should be rewritten against the requirement first.
- A rewrite of a whole component is compared with the old version on
  generated input. What is compared, every published state or only the
  last one, is decided first:
  [../formal-verification/rewrites.md](../formal-verification/rewrites.md).
- Refactoring is also where the types get better: after the behaviour
  works, ask which of the example tests could become a type or a law, and
  replace them.

## A bug

1. Write down the requirement the bug breaks, in one sentence. If the
   specification does not have it, add it: the bug existed because nobody
   wrote that down.
2. Reproduce it with a check that fails. No fix before a red check. A
   failing test that exists already is the reproduction: do not write a second one.
3. Find the layer that causes the defect and fix it there. A patch in
   another layer, where the symptom shows, is a workaround: call it that
   and get a decision before shipping it.
4. Ask why the stronger evidence let it through. Could a type have
   refused it? Does a law's generator never produce this input? Fix that
   first when the answer is yes: it removes the class of bug, not the
   instance.
5. Fix the code. The check turns green.
6. Look for the same mistake in the sibling places. The reported case is
   an example of a class.
7. Give the reproduction its place: a named seed of the law that now covers
   the statement, or a named regression example where no law does
   ([evidence-and-tests.md](evidence-and-tests.md), "What example tests are still
   for").

**Stop when** these four are true: the cause is understood and named; the
broken requirement is covered at the strongest level that fits; that check was
red before the fix and is green after it; the sibling places were looked at. One more
example then needs a requirement of its own, stated in a sentence. "To be safe"
is none.

## Working with agents

The method holds unchanged when an agent writes the code; three points
need more care because an agent is fast, obliging and reads prose
loosely.

- **Checks in code, not in prose.** A rule that matters is a type, a lint
  rule, a failing check or a hook. A sentence in an instruction file is
  followed most of the time, and "most of the time" at the speed of an
  agent is a steady stream of violations. Push every rule as far towards
  the compiler as it can go.
- **A check the agent can run in one step.** One command, a clear pass or
  fail, a failure that shows expected against actual, the same answer
  every time, fast enough to run after every edit. An agent with such a
  check corrects itself; without one it reports success.
- **The author does not grade.** The agent that wrote the code does not
  decide that it works, and where it matters does not write the
  expectations either. Expected values come from the specification.
  Acceptance comes from a check in code or from a reviewer in a fresh
  context that has not seen the author's reasoning.
- **The specification and the checks are protected.** A task says
  explicitly that the specification, the model of a protocol and the
  existing checks are not to be edited to get a pass. A change to one of
  them is reported as a question.
- **Small tasks.** A task names the requirements it covers, the files it
  may touch, the evidence it owes and the command that shows it is done.
  It is small enough that its result can be read.
- **Ask for the plan of evidence before the code.** An agent that first
  lists, per requirement, what it will prove and how, writes fewer and
  better tests than one told to "add tests".
- **State the budget.** Tell the agent that example tests are written
  only for what types, laws and models do not cover, and that redundant
  tests will be deleted. Without this it writes a test for every branch.

## Review by someone else

A reviewer reads in this order:

1. The specification change. Is this the behaviour that was wanted?
2. The evidence plan. Does every requirement have evidence of the right
   kind?
3. The checks. Do the expected values come from the specification? Could
   each check fail?
4. The model and the types.
5. The code.

Most of what can go wrong is visible in the first three, and they are
short. Code that satisfies good evidence for the right specification is
rarely the problem.

Bound the cycle of review and repair: an initial review and two repair
rounds as a default, then stop and report what is open. How to hand work
out and take it back is in [delegation.md](delegation.md).

## The report

```
Requirements
- R1 an order cannot be changed after it is placed
  evidence: law (every step keeps the invariants and has the effect of the model),
  seen failing before the code, catches the seeded fault "remove forgets the total"
- R2 an empty order cannot be placed
  evidence: example pair (one line is placed / no line is refused "empty-order")

Run
- type check: no errors
- bun test src/order: 5 pass
- mutation sample, src/order.ts lines 40-92, 12 edits: 0 survived

Tests removed
- 6 examples of addLine, covered by the law of R1

Not verified
- concurrent placement by two sessions (no model yet)
```

- Each requirement with its evidence and the fact that it was seen red.
- What was run, with the result as printed. A check that was not run is
  listed as not run.
- What was deleted and why.
- What is not verified. The word "verified" is used only next to a named
  check.

## When to stop and ask

- The requirement is missing, or two requirements contradict.
- The specification and the existing behaviour disagree and it is not
  clear which is intended.
- A check can only pass by weakening another check.
- A counterexample looks like intended behaviour.
- The change needs a word, a state or a border that the model does not
  have and the specification does not mention.

Each of these is a decision about what the system should do. It belongs
to the person who owns the outcome.
