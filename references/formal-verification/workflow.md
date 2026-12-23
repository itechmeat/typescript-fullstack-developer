# Formal verification: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## What this means in a TypeScript project

Formal verification here is a working habit, not a proof assistant:

1. Say what must hold before writing the code, as a sentence that an
   observation could prove wrong.
2. Pick the cheapest kind of check that could prove it wrong.
3. Show that the check can fail, by running it against a deliberate mistake.
4. Keep the check in the build so the statement stays true.

Tests written after the code confirm what the code does. A statement written
before the code says what it must do. The whole method follows from that
difference.

## The workflow

Copy this list into the working notes and tick it.

```
- [ ] 1. Write the statements: one to three "must hold" sentences, each with its source
- [ ] 2. Choose the level of each statement (the questions of the topic `methodology`)
- [ ] 3. Record them in the task: templates/formal-verification/verification-note.md
- [ ] 4. Write the check before the code and watch it fail for the right reason
- [ ] 5. Write the seeded fault (or the control) and watch the check catch it
- [ ] 6. Write the code until the check passes
- [ ] 7. Protocol level only: tie the code to the model by trace replay
- [ ] 8. Run the weakening scan against the base branch and answer every candidate
- [ ] 9. Report each statement with the check that proves it and the words it got
```

Step 4 and step 5 are the feedback loop: when a check passes on the first
run, or the seeded fault survives, the check is wrong, not the code. Fix the
check (usually the generator or the bounds), run again, and only then go on.

When a statement cannot be made precise yet, do not skip it. Mark it
`preliminary`, write the open question next to it, and settle it before the
implementation starts. A preliminary statement that reaches the code review
unchanged is a defect of the task.

Files of this method (notes, statements, models, `checks.json`) go into a
project that keeps them or whose owner wants them. Elsewhere the steps are the
same, the notes stay outside the repository, and the report carries the
statements and results.

## Vocabulary

Use these words with these meanings only.

- **Statement** or **invariant**: a sentence that must hold. "Invariant" is
  used when it must hold in every state.
- **Law**: a statement over every input of a function or component.
- **Seeded fault**: the smallest plausible mistake, written on purpose to
  see the check catch it.
- **Negative control**: the model with the rule under test removed. The
  invariant must be violated there.
- **Witness**: a statement of the form "this never happens" that is
  expected to be violated. Its counterexample shows the state is reachable.
- **Counterexample**: the input or trace on which a statement fails.
- **Trace**: a sequence of states of the model.
- **Conformance**: evidence that the implementation behaves as the model.
- **Bound**: a limit of the explored world: number of actors, values, steps.
