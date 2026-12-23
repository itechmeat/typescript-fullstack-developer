# Protocol models with Quint

Read this when a statement depends on the order of events between actors,
or must survive a crash, a retry or a duplicate: locks and leases, queues,
migrations, synchronisation, payments, cache invalidation, multi-step
workflows.

Template that passes the checker as copied:
`templates/formal-verification/model.qnt` with
`templates/formal-verification/checks.json`. Run the checks with
`scripts/formal-verification/verify-models.ts`. Install the tools first:
[tooling.md](tooling.md).

The parts of the file and the notes on the language are in
[model-file.md](model-file.md): read it before writing a model.

## Contents

- What a model is
- Before writing: the source packet
- Invariant, control, witness
- Bounds
- Running the checks
- Result words
- Reading a counterexample
- Simulation and scripted runs
- Mistakes that make a model worthless

## What a model is

A model is a small program that describes the protocol and nothing else:
the state that matters, the actions that change it, and who may take which
action when. A model checker then explores every order of actions up to a
bound and reports a trace when a statement fails.

**Where it lives.** A project that keeps models, or an owner who wants
one, gets the files next to the code. In any other project the model is a tool
of the work: write and check it in a folder outside the repository, and
report the statement, the bounds, the result and what the model changed in the
design. Offer to add it, in one line. A folder in a language that nobody there
reads or runs goes stale, and the owner has to maintain it.

A model is worth writing because it is small. Twenty lines of state and
five actions cover what no test suite can enumerate. Leave out everything
the statements do not mention: payload contents, formats, performance.

## Before writing: the source packet

Collect, in the protocol folder, what the model is built from:

- the statements, each with its source (`invariants.md`);
- the actors, and what each one can do and observe;
- the failures in scope: crash between two writes, lost message, duplicate
  message, retry, timeout, two actors at once, stale read;
- what is out of scope, in one line each.

When the sources do not say what happens in a failure, that is an open
question for the owner of the contract, not a choice for the modeller.

### A dependency is modelled by its contract

A queue, a database, a browser or a library that the protocol relies on is
an actor too. Model everything its documentation permits, not what it was
seen doing:

- "at least once" means the duplicate is an action of the model, also when
  no duplicate was ever observed;
- no promise about order means every order is allowed;
- a callback "may be called" more than once, late, or never.

A model of the convenient behaviour passes, and the code breaks on the day
the dependency uses its freedom. When the model does exclude something the
contract permits, or the documentation is silent, that is an assumption.
Write each one in the table "Assumptions" of `invariants.md` with its
source and with what breaks when it is false, and name them in the report
next to the bounds. An assumption without a source is an open question.

## Invariant, control, witness

Every statement at this level is three checks, listed in `checks.json`:

| Kind | What is checked | Expected word | What it proves |
| --- | --- | --- | --- |
| `invariant` | The statement on the model | PASS | The protocol keeps the statement within the bounds |
| `control` | The same statement on the control | FAIL | The statement can fail, and it is the rule that prevents it |
| `witness` | A "never happens" statement on the model | FAIL | The model reaches the situation the invariant is about |

```json
{ "id": "one-holder", "kind": "invariant", "file": "model.qnt",
  "main": "model", "name": "atMostOneHolder", "maxSteps": 6 }
```

A control and a witness name their invariant in `guards`. The runner
refuses a file where an invariant has no control or no witness. The full
format is `assets/formal-verification/checks.schema.json`.

Write the witness about the hard situation, not about the first step.
"Nobody ever holds the lease" is refuted after one step and proves little.
"The lease is never handed over" needs acquire, release, acquire.

## Bounds

The checker explores every execution up to `maxSteps` steps in a world of
the declared size. Choose the smallest world that can show the problem:

- two or three actors (most concurrency bugs need two, some need three);
- two or three values of each kind;
- enough steps for the longest witness plus a few.

State the bounds in the report: "holds for 2 workers and up to 6 steps".
Raise the bounds when a witness needs more steps than the bound allows:
the witness then passes, and the runner reports it as unexpected.

Lowering a bound is a weakening.

## Running the checks

Run the script, do not read it:

```bash
bun <skill>/scripts/formal-verification/verify-models.ts            # every protocol
bun <skill>/scripts/formal-verification/verify-models.ts --only lease
bun <skill>/scripts/formal-verification/verify-models.ts --save-traces
```

`<skill>` is the folder of this skill. The script reads
`verification/<protocol>/checks.json` under the current directory
(`--root` and `--dir` change that). Output for the template:

```
PASS         lease/one-holder (invariant, 3.4s) as expected
FAIL         lease/one-holder-control (control, 3.4s) as expected
FAIL         lease/handover-witness (witness, 3.4s) as expected

all 3 checks have their expected word
```

Exit code 0: every check has its expected word. 1: some check has another
word. 2: the input is wrong and nothing ran. `--json` prints the same as
data. `--save-traces` writes the counterexample of each control and
witness to `verification/<protocol>/traces/<check id>.itf.json`.

Loop: change the model, run, read every line that says `EXPECTED`, fix,
run again. Go on only when the exit code is 0.

## Result words

| Word | Meaning | When it is not the expected word |
| --- | --- | --- |
| PASS | No violation within the bounds | A control or witness that passes: the rule is not what protects the statement, or the bound is too small |
| FAIL | A counterexample was found | An invariant that fails: read the trace first |
| INCONCLUSIVE | The checker gave no answer: timeout, tool error, wrong name, or a deadlock (no execution can take another step before `maxSteps`) | Always a problem. Never report it as PASS |

## Reading a counterexample

```
[State 0] { holders: Set(), last: { op: "init", worker: "" }, served: Set() }
[State 1] { holders: Set("a"), last: { op: "acquire", worker: "a" }, served: Set("a") }
[State 2] { holders: Set("a", "b"), last: { op: "acquire", worker: "b" }, served: Set("a", "b") }
```

(Variable names are printed with their module path, such as
`control::lease::holders`. It is left out here.)

1. Read the trace as a story, step by step, using `last`.
2. Decide which is wrong: the protocol (a real design bug), the statement
   (too strong, or not what the owner meant), or the model (it allows a
   step that cannot happen, or forbids one that can).
3. Only then change something. A model edited until the trace disappears
   proves nothing.

A real design bug found here, before any code exists, is the best outcome
this method has.

## Simulation and scripted runs

Two faster tools for the time of writing. Neither replaces the checker.

```bash
bunx --bun quint typecheck model.qnt
bunx --bun quint run --main model --invariant atMostOneHolder --max-samples 1000 model.qnt
bunx --bun quint test --main model model.qnt
```

- `quint run` executes random traces. It finds shallow violations in
  milliseconds and proves nothing when it finds none.
- `quint test` executes the `run` definitions whose name ends with `Test`,
  which script one scenario. It skips any other name without a word:

  ```quint
  run handoverTest =
    init.then(acquire("a")).then(release("a")).then(acquire("b")).expect(served == Set("a", "b"))
  ```

  A scripted run must name the arguments. A run built from steps that pick
  them with `nondet` fails at random.

## Mistakes that make a model worthless

- The model is derived from the code, so it repeats the bug.
- No control: nobody knows whether the invariant can fail.
- No witness: the invariant holds because a guard is never true.
- The failure the protocol must survive is not an action of the model.
- The world is so small that the interesting state cannot exist (one
  worker for a mutual exclusion rule).
- A dependency behaves better in the model than its contract promises, and
  no assumption says so.
- The invariant restates a guard, so it cannot be violated in any design.
- The model is never tied to the code. See [conformance.md](conformance.md).
