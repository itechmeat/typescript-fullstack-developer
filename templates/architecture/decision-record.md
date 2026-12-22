---
status: proposed
date: YYYY-MM-DD
check: bun run SUBJECT
---

# SUBJECT: the decision as a short sentence

<!--
Template: a decision record. Copy to `docs/decisions/NNNN-short-title.md`
with the next free number and delete this comment.

status      proposed, accepted, rejected or superseded
date        the day of the status
check       what fails when somebody breaks the decision, one or more of:
            `bun run <script>` (the gate must run it), `lint <rule>`, a path
            of a test, or `none: <why nothing can check it>`
supersedes, superseded-by    a number, written in both records

After the record is accepted its text stays as it is. A changed decision is
a new record. `scripts/architecture/decision-check.ts` holds you to this.
Reading: references/architecture/decisions.md
-->

## Context

The facts that force a decision: the need, the limits, what was measured.
No solution yet. Somebody who disagrees with the decision should still agree
with this section.

## Decision

One decision, in the active voice: "The API does X". Name each alternative
that was seriously considered in one sentence, with the fact that ruled it
out.

## Consequences

- What gets easier.
- What gets harder. A record without such a line hides something.
- The observation that would make us look at this again.
