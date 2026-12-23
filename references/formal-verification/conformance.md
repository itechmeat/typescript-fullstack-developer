# Conformance: tying the code to the model

Read this after a protocol model passes its checks and before the work is
called done. A model that is not tied to the code proves something about
the model only.

Template that runs as copied:
`templates/formal-verification/trace-replay.test.ts`. It replays the traces
saved by `scripts/formal-verification/verify-models.ts --save-traces`.

## Contents

- The three links
- The mapping
- Trace replay
- Writing the adapter
- Keeping traces current
- Seeded faults in the code
- Model-based tests from the model
- What conformance does not give

## The three links

| Link | Question it answers | Artifact |
| --- | --- | --- |
| Mapping | Which code is each part of the model | A table in `invariants.md` or `mapping.md` |
| Trace replay | Does the code do what the model does on known traces | A test that replays saved traces |
| Seeded faults | Would the tests notice if the code lost the rule | A test per rule that removes it |

All three are owed before a statement gets the status `conformant`.

## The mapping

A table with one row per element of the model:

| Model | Code | Note |
| --- | --- | --- |
| variable `holders` | `Lease.holders` in `src/lease.ts` | Read from storage, not cached |
| action `acquire(worker)` | `Lease.acquire(worker)` | Returns `false` when refused |
| guard `holders.size() == 0` | The conditional write in `acquire` | One storage call, atomic |
| failure action `crash` | Process exit between the two writes | Simulated in tests by a thrown error |

The mapping also lists what the model leaves out, so a reader knows where
the proof stops. Each guard of the model must point at one place in the
code. A guard that maps to "several places" or "the caller checks it" is a
finding: the rule is not enforced where the model says.

A change that touches a mapped file touches the protocol. Run its checks.

## Trace replay

The checker produces two kinds of traces for free:

- a **witness trace** is a behaviour the specification allows. The code
  must follow every step, show the same state after each one, and reach
  what the witness was written for (`GOALS` in the template);
- a **control trace** is a behaviour the specification forbids. Its last
  step is the forbidden one, because the checker stops at the first state
  that breaks the invariant. The code must follow the steps before it,
  refuse that step, and show the **same state after the refusal** as before
  it. A refusal at an earlier step is a fault too: the code is stricter than
  the model there, and the forbidden step was never tried.

The replay test loads each saved trace, turns every model step into one
call of the real code, and compares. Passing both kinds shows that on these
paths the code is not stricter than the model and not looser. "It said no"
is not enough for the second: an `acquire` that answers `false` and replaces
the holder all the same breaks the rule it reports. A trace without a step
is an error, not a pass.

A trace is a file in the Informal Trace Format: a list of states, each a
record of the model variables. Sets, maps, tuples and big integers are
wrapped (`{"#set": [...]}`, `{"#map": [[key, value]]}`, `{"#tup": [...]}`,
`{"#bigint": "1"}`). Variable names carry their module path
(`model::lease::holders`). The template has a decoder for all of this.

## Writing the adapter

The adapter is the only part to rewrite per protocol. It has two functions
and the table `GOALS`:

```ts
/** Applies the action that led to `state`. Returns false when the code refuses it. */
function applyStep(subject: Subject, state: ModelState): boolean {
  switch (state.last.op) {
    case "acquire":
      return subject.acquire(state.last.worker);
    case "release":
      return subject.release(state.last.worker);
    default:
      throw new Error(`the adapter does not know the action ${state.last.op}`);
  }
}

/** What both sides must agree on after every accepted step, and what a refusal must not change. */
function observe(subject: Subject): string[] {
  return subject.holders.toSorted();
}
```

Rules for the adapter:

- It reads the action from the `last` variable of the model. A model
  without it cannot be replayed: add it.
- It calls the public interface of the code, the same one production uses.
- It is thin. Logic in the adapter hides differences.
- An unknown action is an error, never a skipped step.
- It compares what the statement is about, not every internal field.
- A refusal is whatever the contract says it is: `false`, a typed error, a
  status code. Map it in one place.

Use real dependencies where they are cheap (a temporary folder, an
in-memory database of the same engine). A fake that implements the rule
under test defeats the purpose.

## Keeping traces current

Saved traces are generated files that are committed.

- Never edit a trace by hand. Regenerate it with `--save-traces`.
- The runner removes the creation time from the file, so a regenerated
  trace changes in git only when its states change.
- After every change of the model, regenerate and read the diff. A changed
  trace is a changed behaviour: explain it in the change.
- In the build: regenerate, run `git add -N` on the `traces/` folders, so
  that a trace nobody committed counts, and fail when `git diff --exit-code`
  reports a difference.

## Seeded faults in the code

A replay test is a check, so it needs its own proof that it can fail. For
each rule of the protocol, make the smallest change to the real code that
removes the rule and see the replay or the laws fail:

- remove the guard;
- swap two writes;
- drop the retry key;
- read before the lock instead of after.

Keep each fault as a small patch or a test double with a test that applies
it and expects a failure. A fault that no test notices is a hole in the
conformance. Fix the tests before the code.

In the template, changing the first line of `acquire` so that it accepts a
second holder makes the control replay fail. The template also keeps a
second fault as a class: a lease that refuses and changes its holder. Do the
same for every guard of the real protocol.

## Model-based tests from the model

For a single process, the model also gives a stronger test than fixed
traces: the commands of [stateful-and-races.md](stateful-and-races.md)
with the model rewritten as the plain data structure of the test. Random
sequences then explore more than the saved traces. Use both when the
protocol lives in one process, and replay alone when it spans several.

## What conformance does not give

- Replay covers the saved traces, not every trace. It shows agreement on
  the paths the checker chose.
- The adapter is trusted code. Review it as carefully as the model.
- Timing, memory and real network failures stay outside. Name them in the
  report.
