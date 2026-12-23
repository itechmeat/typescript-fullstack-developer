<!--
Template: the evidence plan of one change. Fill it in before any check or
code is written. One row per requirement of the specification. Delete
this comment and the example rows.
Reading: references/methodology/evidence-and-tests.md
The levels types, law and protocol are described in
references/formal-verification/overview.md
-->

## Evidence plan

| #   | Requirement                                                            | Evidence | The check                                                  | Shown to fail by                       | Left for examples                                                |
| --- | ---------------------------------------------------------------------- | -------- | ---------------------------------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| R1  | A placed order carries the time it was placed                          | types    | `Order` is a union; the placed variant requires `placedAt` | a line under `@ts-expect-error`        | nothing                                                          |
| R2  | For every sequence of operations the total equals the sum of the lines | law      | `invariantsHold` over generated commands                   | seeded fault: remove forgets the total | the pair for a repeated sku: quantity adds up, first price stays |
| R3  | Two workers never process the same job                                 | protocol | model `claim`, invariant `atMostOneOwner`                  | control with the lease check removed   | one regression test from the counterexample                      |
| R4  | The response of `POST /orders` has status 201 and the id               | example  | one test through the real route                            | seen red before the handler existed    | -                                                                |

Order of choice, stop at the first that applies: types, law, protocol,
example. When a row ends at "example" although the requirement says "for
every", write here why a law does not apply:

- <requirement>: <reason>

## Budget

- Example tests planned: <number>, which is <rows ending at example> x 2
  for the pairs, plus <tests named under "Left for examples">, plus <wiring
  and border tests>.
- Existing tests this change makes redundant: <list, or none>.

## After the change

- Mutation sample: `<command>` - <edits tried>, <survived>, each survivor
  answered below.
- Survivors: <line>: <added a check | removed the code | no observable change, because ...>
- Not covered: <what no evidence reaches, or "nothing known">
