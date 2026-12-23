# Writing statements: invariants, examples, controls, witnesses

Read this when writing down what must hold: for a task, for a protocol
folder, or before any check is written.

## Contents

- Where a statement comes from
- The shape of a good statement
- Common shapes
- The example pair
- The seeded fault and the negative control
- The witness
- The verification note of a task
- The invariants page of a protocol
- Statuses

## Where a statement comes from

From the contract: a specification, an API document, a decision record, a
ticket, a regulation, the words of the person who owns the behaviour. Write
the source next to the statement.

Not from the code. When the only source is the implementation, write the
statement as `candidate`, name the person who can confirm it, and ask. A
statement nobody confirmed is a guess about intent.

When two sources disagree, that is a finding. Record both, do not pick one.

## The shape of a good statement

One sentence, present tense, that an observation could prove wrong.

| Weak | Why | Strong |
| --- | --- | --- |
| The cache works correctly. | Nothing can refute it. | A read returns the value of the latest write of that key, or nothing. |
| Payments are safe. | No subject, no observable. | An order is charged at most once, whatever number of times the request is repeated. |
| The parser handles bad input. | "Handles" is undefined. | For every input, the parser returns a value or a typed error, and never throws. |
| Sync should be fast. | A wish, not an invariant. | A sync of N changed records sends at most N + 1 requests. |

Checklist for one statement:

- It names the subject and what is observed.
- It says "always", "never", "at most", "for every" or "exactly".
- It can be read without the code.
- It does not say how the code does it.
- A single counterexample would refute it.

One to three statements per task is the usual number. Ten statements mean
the task is several tasks.

## Common shapes

| Shape | Template sentence | Usual level |
| --- | --- | --- |
| Round trip | Decoding an encoded value gives the value back. | law |
| Idempotence | Applying it twice gives the same result as once. | law |
| Determinism | The same input always gives the same output. | law |
| Order independence | The result does not depend on the order of the inputs. | law |
| Conservation | The total before equals the total after. | law or protocol |
| Bound | The value never exceeds the limit. | law or protocol |
| Agreement with a reference | The fast version agrees with the obvious version. | law |
| No crash | Every input gives a value or a typed error. | law |
| Mutual exclusion | At most one actor holds it at a time. | protocol |
| At most once | The effect happens at most once per request id. | protocol |
| No loss | Every accepted item is eventually stored or reported as failed. | protocol |
| Monotonic progress | The version never goes down. | protocol |
| Isolation | An action of one tenant never changes the data of another. | law or protocol |
| Legal transitions | The state changes only along the listed transitions. | types or protocol |

## The example pair

An example alone shows that something works. The pair shows where the
border is:

- **the case that must pass**: the named input and its exact output;
- **the near miss that must be refused**: the closest input that is
  outside the contract, with the exact refusal.

For "a slug is 1 to 40 lowercase letters, digits or hyphens": the pair is a
40 character slug that is accepted and a 41 character slug that is refused
with the length error. An example without its near miss cannot detect a
check that accepts everything.

## The seeded fault and the negative control

Both answer one question: can this check fail.

- **Seeded fault** (law and example level): a copy of the subject with the
  smallest plausible mistake: an off by one, a missing escape, a missing
  refresh, a check after the await. The check must fail on it. Keep the
  fault and the run that catches it next to the law.
- **Negative control** (protocol level): the model with the rule under test
  removed, and nothing else changed. The invariant must be violated there.

Choose the fault that a tired programmer would really write, not an absurd
one. A check that only catches absurd faults is weak.

**One fault per rule, and it breaks only that rule.** With several
statements about one subject, run every check on every fault. The check of
the broken rule fails and the others pass. When a fault turns several
checks red, nobody knows which of them would notice the rule alone: make
the fault smaller. When it cannot be made smaller, one statement follows
from the other: say so next to them, or drop the weaker one.

When the fault survives, the check is too weak. The usual causes: the
generator never builds the interesting input, the sequence is too short,
the bound is too small, the assertion compares too little.

## The witness

An invariant holds trivially in a model where nothing happens. The witness
rules that out. Write the interesting situation as "this never happens" and
expect the checker to refute it:

- invariant: at most one worker holds the lease;
- witness: "the lease is never handed from one worker to another",
  expected to be violated, and the counterexample is a trace of a handover.

For laws the same idea is a coverage question: are the interesting inputs
generated. Count them or assert that some run reaches them.

## The verification note of a task

Every task that changes behaviour carries a short note. The template is
`templates/formal-verification/verification-note.md`. Its lines:

- `level`: `types`, `law`, `protocol`, `example`, or `none (<reason>)`:
  the first that applies, in this order (the questions of
  [overview.md](overview.md));
- `state`: `firm`, or `preliminary (settle before implementation: <open question>)`;
- `must hold`: one to three statements, each with its source in brackets;
- `pair`: the passing case and the near miss;
- `fault`: the seeded fault or the control;
- `touches`: existing statements, models and tests the change may affect;
- `done when`: only for `none`, the observable outcome.

When the work is finished, the report repeats each statement with the check
that proves it and says whether the check was seen failing first.

## The invariants page of a protocol

One page per protocol folder holds its statements. The template is
`templates/formal-verification/invariants.md`. It keeps, per statement: an
id, the sentence, the source, the level, the check that covers it and the
status. Decisions that change a statement are recorded under "Decisions",
newest first, with a date and the name of the person who decided.

## Statuses

| Status | Meaning |
| --- | --- |
| `candidate` | Written down, not confirmed by the owner of the contract. |
| `accepted` | Confirmed as part of the contract. No check yet. |
| `checked` | A check exists and has been seen failing on its fault or control. |
| `conformant` | Protocol level: the code is tied to the model by trace replay. |
| `gated` | The check runs in the build and blocks a merge. |

A status goes down only with a recorded decision.
