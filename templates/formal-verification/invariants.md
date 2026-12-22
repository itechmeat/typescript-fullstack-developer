<!--
Template: the invariants page of one protocol. Lives in
verification/<protocol>/invariants.md. Delete this comment.
Reading: references/formal-verification/invariants.md
-->

# Invariants: <protocol>

**Scope:** <what the protocol covers, in two lines>

**Out of scope:** <what the model leaves out, one line each>

**Sources:** <specification, API document, decision record, ticket, owner>

**Bounds:** <actors, values and steps of the model, for example "2 workers, up to 6 steps">

## Statements

| id         | must hold                                         | source   | level                           | check                                                         | status                                            |
| ---------- | ------------------------------------------------- | -------- | ------------------------------- | ------------------------------------------------------------- | ------------------------------------------------- |
| one-holder | At most one worker holds the lease at any moment. | <source> | protocol                        | checks.json: one-holder, one-holder-control, handover-witness | checked                                           |
| <id>       | <sentence>                                        | <source> | <types, law, protocol, example> | <test or check id>                                            | <candidate, accepted, checked, conformant, gated> |

## Failures in scope

| failure                                                                        | how the model shows it    |
| ------------------------------------------------------------------------------ | ------------------------- |
| <crash between two writes, lost message, duplicate, retry, two actors at once> | <the action of the model> |

## Assumptions

What the model takes for granted about a dependency although its contract does not promise it.

| assumption                                        | source                              | what breaks when it is false |
| ------------------------------------------------- | ----------------------------------- | ---------------------------- |
| <the queue never delivers a message out of order> | <document, setting, or who said it> | <statement id>               |

## Mapping

| model                | code                             | note |
| -------------------- | -------------------------------- | ---- |
| variable `<name>`    | <file and symbol>                |      |
| action `<name>`      | <file and symbol>                |      |
| guard `<expression>` | <the one place that enforces it> |      |

## Open questions

- <question for the owner of the contract> (asked: <date>, of: <name>)

## Decisions

Newest first. Every change of a statement, a bound or a status is recorded here.

- <date>, <who decided>: <what changed, before and after, and why>
