<!--
Template: the verification note of a task. Put it into the task before the
work starts. Delete the lines that do not apply and this comment.
Reading: references/formal-verification/invariants.md
-->

## Verification

- level: <types | law | protocol | example | none (<reason>)>, the first that applies, in this order
- state: <firm | preliminary (settle before implementation: <open question>)>
- must hold: <one sentence that an observation could prove wrong> [<source>]
- must hold: <second statement, if any> [<source>]
- pair: <the case that must pass> / <the near miss that must be refused>
- fault: <the smallest plausible mistake the check must catch>
- touches: <existing statements, models and tests this change may affect, or "nothing">
- done when: <only for level none: the observable outcome>

<!--
Filled example:

- level: law
- state: firm
- must hold: Decoding an encoded set of fields gives the same fields back, for every key and value. [API guide, "Query format"]
- pair: {"a b": "1&2"} survives the round trip / the text "a=1=2" is refused with a format error
- fault: the encoder does not escape "&" and "="
- touches: nothing

When the work is done, the report repeats each statement:

- verified: <statement> -> <test file>::<test name> (seen failing before the code; 100 runs)
-->
