# Formal verification: overview and workflow

Read this file first for any work in this topic. It says what to verify, at
which level, and in what order. The other files of the folder are the details
of one level each.

## Contents

- What this means in a TypeScript project
- The four levels
- Choosing the level
- The workflow
- Rules that always apply
- Which file to read
- Vocabulary
- Default layout in a project
- Limits to state honestly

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

## The four levels

Each level is a different kind of evidence. They are listed in the order
in which they are tried: the strongest cheap evidence first, an example
last. This is the same order as `references/methodology/overview.md` and
`references/methodology/evidence-and-tests.md`.

| Level | Evidence | Tool | Covers | Reference |
| --- | --- | --- | --- | --- |
| types | The wrong program does not compile | `tsc` under `strict`, run by `bun run typecheck` | Shapes, units, allowed transitions, exhaustive handling | [type-level.md](type-level.md) |
| law | The statement holds for every generated input | fast-check | Pure code, parsers, codecs, reducers, stateful components, interleavings of async code | [property-testing.md](property-testing.md), [stateful-and-races.md](stateful-and-races.md) |
| protocol | The statement holds in every reachable state of a model, and the code follows the model | Quint with a model checker | Several actors, shared state, crashes, retries, ordering | [protocol-models.md](protocol-models.md), [conformance.md](conformance.md) |
| example | A named input gives a named output, and a near miss is refused | the runner of the package | What the three above leave: a case the contract names, wiring, a real border | [invariants.md](invariants.md) |

Two more files are about the system as a whole and not about one level:
[critical-paths.md](critical-paths.md) keeps the few flows that must never
break in one registry and ties their proofs to the code, and
[end-to-end-proof.md](end-to-end-proof.md) says how the one journey of
such a flow is built so that it can be trusted.

## Choosing the level

The topic `methodology` owns this decision: which kind of evidence a statement
gets, and what is left for examples
([../methodology/evidence-and-tests.md](../methodology/evidence-and-tests.md),
"From a requirement to its evidence"). Come here when the answer is types, a
law or a model. In the words of this topic: a wrong value that cannot be written is the
level types; "for every" input, or every sequence of operations of **one** actor, is a
law; several actors, crashes, retries or duplicates are a protocol; the rest is an
example, as a pair of the case that passes and the near miss that is refused.

Signs that a law is not enough and a model is owed: the bug needs three or
more steps by two actors, the state lives in more than one place, an
operation cannot be undone, or the team has already fixed the "same" race
twice.

Signs that verification is not applicable: documentation only, a
measurement or a decision whose deliverable is a verdict, packaging and
release chores, a change with no behaviour. Say so in one line with the
reason and state what observable outcome means done.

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

## Rules that always apply

1. **Statements come from the contract, not from the code.** The source is
   a specification, an API document, a decision record, a ticket, the
   words of the owner. A statement read off the implementation only
   repeats its bugs.
2. **Every check is shown to fail.** A law has a seeded fault, an invariant
   has a negative control, an example has a near miss, a type guarantee has
   an `@ts-expect-error` line.
3. **Every invariant has a witness.** Something shows that the interesting
   state is reached, so the invariant does not hold only because nothing
   happens.
4. **Three result words.** PASS, FAIL, INCONCLUSIVE. A timeout, a tool
   error or a skipped run is INCONCLUSIVE and is never reported as PASS.
5. **A counterexample is read before anything is changed.** First decide
   which of the three is wrong: the code, the statement or the model.
6. **The statement changes first.** When the behaviour is meant to change,
   edit the statement and its model, see the check fail, then change the
   code.
7. **Weakening a check is a change of the contract.** It needs a recorded
   decision of the person who owns the contract. See
   [change-control.md](change-control.md).
8. **Bounds are stated.** A model check is a proof up to its bounds. The
   report names them.

## Which file to read

| Task | File |
| --- | --- |
| A flow that must never break or run twice: sign-up, payment | [critical-paths.md](critical-paths.md) |
| A proof must notice that its code changed; run only what a change touches | [drift-lock.md](drift-lock.md) |
| Write down what must hold, with a seeded fault for each statement | [invariants.md](invariants.md) |
| Make the wrong program fail to compile | [type-level.md](type-level.md) |
| A statement "for every input" | [property-testing.md](property-testing.md) |
| Build the inputs of a law; a seeded fault survives | [generators.md](generators.md) |
| A sequence of operations, answers that arrive in another order | [stateful-and-races.md](stateful-and-races.md) |
| Rewritten code must behave as before | [rewrites.md](rewrites.md) |
| Several actors, retries, crashes, duplicates: a model in Quint | [protocol-models.md](protocol-models.md) |
| Write or change a `.qnt` file | [model-file.md](model-file.md) |
| Tie the code to its model | [conformance.md](conformance.md) |
| Show that a feature works as a whole | [end-to-end-proof.md](end-to-end-proof.md) |
| A check fails, or a change touches a statement or a test | [change-control.md](change-control.md) |
| Install the tools, run them, find out why one fails | [tooling.md](tooling.md) |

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

## Default layout in a project

Follow the layout the project already has. When it has none, use this one;
the scripts of this skill assume it by default.

```
verification/<protocol>/
  invariants.md     statements, their sources and statuses
  model.qnt         the model, its control and its witnesses
  checks.json       the list of model checks
  traces/           saved counterexamples of controls and witnesses
tests/verification/<protocol>/
  trace-replay.test.ts   the model traces replayed against the code
```

Laws and examples live with the other tests of the code they cover.

## Limits to state honestly

- A model check explores the model, not the code. Without conformance the
  two can drift apart.
- A bounded check says nothing beyond its bounds.
- A law is as strong as its generator. Inputs the generator never builds
  are not covered.
- A type guarantee ends at every cast and at every untyped boundary.

Name these limits in the report instead of the word "verified" alone.
