<!--
Template: the specification of one capability or one change.
Keep it to one to three pages. Delete this comment and every hint in angle
brackets. Reading: references/methodology/spec-driven.md
-->

# <Capability or change, in the words of the domain>

## Purpose

<Two or three sentences. Who needs this, and what changes for them.>

## Requirements

### Requirement: <one behaviour, as a short title>

The system must <what holds, observable from outside, with the exact
numbers and edges>.

#### Scenario: <the case that must work>

- Given <the starting state>
- When <one action>
- Then <the exact outcome>

#### Scenario: <the near miss that must be refused>

- Given <the starting state>
- When <the action that is just outside the rule>
- Then <the exact refusal, with its reason>
- And <what stays unchanged>

### Requirement: <a rule that holds for every case>

For every <input, sequence of operations or order of events>, <what must
hold>.

<A "for every" requirement becomes a law or an invariant. It needs no
list of scenarios beyond one illustration.>

## Out of scope

- <What a reader might expect here and will not get, with one line of why.>

## Open questions

- <Question> - decided by <who>, needed before <which step>.

<No question may stay open when the implementation starts.>

## Decisions

- <Date>: <what was decided>, instead of <what was rejected>, because <why>.
