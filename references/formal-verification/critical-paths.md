# Critical paths: a registry, proofs that stay with the code, one journey

Read this when a system has a few flows that must never break (sign-up,
payment, the core loop of the product), when asked to "lock" such flows
against future changes, and when a model or a law has drifted away from
the code it describes.

## Contents

- The idea
- Finding the paths
- One owner per path
- What each path gets
- The registry
- The drift lock
- Running only what a change touches
- Input borders
- Making it hold
- The order of the work
- Limits to state honestly

## The idea

Most of a codebase can break and be fixed the next day. A few paths
cannot: the ones through which users get in, pay, and do the one thing
the product is for. For those paths the evidence is collected in one
place and tied to the code, so that:

- a change that breaks a critical path fails the build by itself, without
  anyone remembering to look;
- a change that touches none of them stays fast.

Both halves matter. Evidence that makes every change slow is switched
off within a month.

## Finding the paths

List the flows that must always work. For each one write down, from the
code and not from memory:

| Question | Answer in the registry |
| --- | --- |
| What does a user do, and what must be true afterwards? | The title, one sentence in the words of the domain |
| Where does it start? | The entry point: a route, a command, a message |
| Which state does it change? | Tables, files, messages sent, money moved |
| Which files carry it? | The owners |
| What proves it today? | The existing checks, honestly: often one example test or nothing |

Keep the list short. Five to ten paths for a product. A registry that
names every feature protects none of them, because the cost of keeping
it true exceeds what a team will pay.

Report the gaps before building anything: which paths have no statement,
no law, no journey. The person who owns the product decides which paths
are on the list.

## One owner per path

A critical path that is implemented twice is broken twice as easily, and
a proof covers only one of the two copies.

Before writing proofs, find on each path every duplicate: a second
function that computes the same total, a second place that writes the
same row, a helper copied into another module, two sources of truth for
one fact. Move the callers onto one owner and delete what it replaces.
Do this as its own change, with no change of behaviour, before the
proofs are written against the single owner.

## What each path gets

| Piece | What it is | Reference |
| --- | --- | --- |
| Statements | What must hold on this path, each with its source | [invariants.md](invariants.md) |
| Types | The illegal states of the path made impossible to write | [type-level.md](type-level.md) |
| Laws | Statements over every input and every sequence of operations of the owner | [property-testing.md](property-testing.md), [stateful-and-races.md](stateful-and-races.md) |
| A model | When the path has several actors, crashes, retries or duplicates: its state machine with an invariant, a control and a witness | [protocol-models.md](protocol-models.md) |
| The tie to the code | The traces of the model replayed against the code; where the path writes to a database, the real writes recorded in a test and checked against the model | [conformance.md](conformance.md) |
| One journey | One end-to-end test through the real entry point on seeded data | [end-to-end-proof.md](end-to-end-proof.md) |

Each proof is shown to fail: the control of the model, the seeded fault
of the law, the near miss of the example. A proof that was never red
does not count towards "this path is locked".

Not every path needs a model. A path with one actor and no failure
between its steps is covered by types, a law and the journey. Say for
each path which pieces apply and why the others do not.

## The registry

One file, `verification/paths.json`, copied from
`templates/formal-verification/paths.json` (schema:
`assets/formal-verification/paths.schema.json`). Per path:

- `id` and `title`;
- `owners`: the files and folders that carry the path;
- `proofs`: the statements, models and tests that prove it;
- `journey`: the one end-to-end test;
- `run`: the command that runs all of the above;
- `confirmed`: a digest of the owner files, written by the script.

The registry is the map a reader and an agent start from. It answers
"what must not break, where is it, how do I check it" in one file.

## The drift lock

A model describes the code as it was when the model was written. The
code moves on, the model stays green, and after a few months it proves
things about a system that no longer exists. The lock makes that
impossible to do quietly.

```bash
bun <skill>/scripts/formal-verification/drift-lock.ts            # check
bun <skill>/scripts/formal-verification/drift-lock.ts --confirm checkout
```

- The check computes a digest over the owner files of each path and
  compares it with `confirmed`. A difference is the finding `drifted`:
  the code of a critical path changed and nobody has confirmed the proofs
  against the new code.
- `--confirm <id>` runs the command of the path. Only when it passes
  does it write the new digest.
- The changed digest is a line in the diff. A reviewer sees that the
  proofs were run against this code, and can ask whether the statements
  and the model were updated where the behaviour changed.

When a path has drifted, the work is, in this order:

1. Did the behaviour change? Then the statements and the model change
   first, and the checks are seen to fail against the old expectation.
2. Did only the structure change? Then the proofs stay as they are.
3. Run `--confirm`. Never write the digest by hand, and never confirm
   proofs that were not looked at.

The check also fails on a registry that has gone wrong: an owner pattern
that matches no file, a proof that was deleted, a path without a digest.
A lock that guards a folder which was renamed last month is the classic
gate that passes on nothing.

## Running only what a change touches

```bash
bun <skill>/scripts/formal-verification/drift-lock.ts --base origin/main
bun <skill>/scripts/formal-verification/drift-lock.ts --touched src/orders/order.ts
```

Both print the ids of the paths that the changed files belong to, with
their commands. A change to the registry itself selects every path.

- While working, run the proofs of the touched paths only.
- A change that touches no critical path runs the fast checks and none of
  the slow ones.
- Before a merge and in the build, the check without options runs for
  every path, and the full set of proofs runs when something shared by
  all paths changed: the registry, the model checker, the lockfile.

Model checks are slow. This selection is what keeps them from being the
reason they are dropped.

## Input borders

A critical path starts where data from outside enters. At each such
border:

- the input is parsed by a schema before it has a type;
- a law feeds the parser generated input, including hostile input (text
  that looks like a query, a command or an instruction to a model;
  oversized and deeply nested values; wrong encodings), and states what
  must hold: it is refused, or it is carried as data and never executed;
- the same law proves that valid input still passes. A border that
  refuses everything is safe and useless, and a generator that only
  produces garbage cannot tell the difference.

## Making it hold

The registry and the proofs protect the paths only if they cannot be
stepped around.

- The build fails on a drifted or unconfirmed path, on a disabled test
  among the proofs, and on a weakened check. The scan for the last one
  is `scripts/formal-verification/weakening-scan.ts`.
- The files that define the gates (the registry, the model check list,
  the lint configuration, the build definition) are themselves protected:
  a change to them is reviewed by the owner of the rule.
- Every failure message names the fix. A gate that only says "failed"
  is worked around; one that says what to run is followed.
- What a program can check is moved out of prose. The instruction file
  of the repository stays short: what done looks like, where the registry
  is, which commands to run, where the decisions are recorded.

The general rules for gates are in
[../quality-gates/exceptions-and-ratchets.md](../quality-gates/exceptions-and-ratchets.md),
and the rules for changing a check in [change-control.md](change-control.md).

Record the few laws of the system as short decision records next to the
code: one canonical path per flow, one owner per concept, a critical path
changes only with its proofs passing, the gates cannot be bypassed. A
law that is written down and enforced by a check is kept; a law that
lives in someone's head is not.

## The order of the work

1. Audit: the list of paths with entry, state, owners and the evidence
   they have today. Report the gaps. Get the list agreed.
2. One owner: remove duplicates on each path, without changing behaviour.
3. Proofs, path by path: statements, types, laws, a model where one is
   owed, the tie to the code, the journey. Each shown to fail.
4. The registry and the first `--confirm` of each path.
5. The gates: the lock, the weakening scan and the selection in the
   build.
6. The short instruction file that points at all of it.

One path completely before the next one is started. A registry with ten
paths that each have half their proofs locks nothing.

## Limits to state honestly

- The lock shows that the proofs were run against the current code. It
  does not show that the proofs are the right ones.
- A digest over files says that something changed, not what. Deciding
  whether the behaviour changed is a person's reading of the diff.
- A model check is a proof up to its bounds, and the journey is one
  case. Say both in the report.
- Paths that are not in the registry are not protected by it.
