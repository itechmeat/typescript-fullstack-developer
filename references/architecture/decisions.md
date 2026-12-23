# Decision records

Read this when a choice will bind later work, when a recorded decision no longer
fits, or when nobody knows why something is as it is.

## Contents

- What a record is for
- When a record is owed
- When it is not
- The form
- The check
- Changing a decision
- Records and agents
- Running the check
- Mistakes

## What a record is for

Code shows what was chosen. It does not show what was rejected and why, so the
next person, or the next session of an agent, proposes the rejected thing again,
or removes the odd line that held it. A record costs ten minutes and saves that
discussion each time.

## When a record is owed

When undoing the choice would take more than a day, or when somebody competent
would choose differently without knowing a certain fact. In practice:

1. a deployable, a package kind or a layer is added or removed;
2. a contract, a stored format or an identifier scheme is fixed;
3. a library or platform is taken for a job that touches many files;
4. a rule of this skill, or a default of the project, is not followed;
5. two ways existed and one was chosen to be the only one;
6. a quality is traded for another: consistency for speed, safety for effort.

Write it before the code, as `proposed`. A record written afterwards describes the
result and forgets the alternatives.

## When it is not

A choice inside one slice, a name, a bug fix, something a linter setting says with
its reason. Too many records hide the ones that matter. If the reason fits in a
comment at the one place it concerns, it belongs there.

## The form

Copy `templates/architecture/decision-record.md` to
`docs/decisions/NNNN-short-title.md`. One or two pages at most.

```
---
status: accepted
date: 2026-12-22
check: bun run structure:packages
---

# The contract of the API is a package of Zod schemas

## Context        facts and limits, no solution
## Decision       one decision, and what ruled out each alternative
## Consequences   what gets easier, what gets harder, when to look again
```

- **One decision per record.** Two decisions cannot be replaced one by one.
- **The title is the decision**, not the area: "Jobs live in a table of the main
  database", not "Queue".
- **Context is true for somebody who disagrees.** An argument belongs to the
  decision.
- **Consequences have a bad one.** Without it the record is an advertisement.
- **"Look again when"** is an observation: "more than 50 jobs per second", not
  "when it does not scale".
- Numbers are used once and never again.

## The check

`check` names what fails when somebody breaks the decision:

| Value | Must be true |
| --- | --- |
| `bun run structure:packages` | The script exists in the root manifest and the gate runs it |
| `lint node/no-process-env` | `.oxlintrc.json` sets the rule to `error` and names its plugin in `plugins` |
| `apps/api/src/features/subjects/test/subjects.test.ts` | The file exists |
| `none: <reason>` | Nothing can check it, and the reason says why |

An accepted record without this line is refused. The question "how would we notice"
is the most useful one in the whole form: a decision that nothing checks is a wish,
and it is broken by the first change whose author did not read it. When the answer
is a new check, that check is part of the change.

## Changing a decision

The text of an accepted record stays as it was. It says what was known then.

1. Write a new record with `supersedes: 0002`. Its context says what has changed
   since.
2. In the old record change the front matter only: `status: superseded` and
   `superseded-by: 0007`.
3. Change the code and the check, or name the slice of work that does.

Correcting a decision in place looks tidier and removes the only trace of the
reason: two years later the old way is proposed again as a new idea. A wrong link
or a typing error in an accepted record is left: `--base` refuses every change of
the text.

## Records and agents

- An agent reads the records of the part it changes before it plans. The page
  `docs/architecture.md` links the few that shape everything.
- An agent may write a record as `proposed`. The owner of the system accepts it.
- A task that contradicts an accepted record stops with a question. It does not
  quietly follow either of them.
- The front matter is for programs, so the list of open and accepted decisions is
  a search, not a document to maintain.

## Running the check

```bash
bun scripts/structure/decision-check.ts                    # in the gate
bun scripts/structure/decision-check.ts --base origin/main # in CI: no rewritten records
```

It reports a wrong form, links that do not point at each other, a check that does
not exist, and one that the gate never runs (`unwired-check`). The last one is
common: the script was written with the decision and forgotten in the gate.

It follows `bun run a && bun run b` through the scripts of the root manifest, and
does not count a script beside `||`, after `cd` or with a filter. Whether the gate
runs the linter or a named test is not checked. It does not follow a script that is
started from a TypeScript file or a CI workflow; name the script in the gate instead.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A record for each task | Nobody reads any | The six cases above |
| "We use X" without the rejected ways | It answers no question | One sentence per alternative, with its fact |
| `check: none` for something a scan can see | The rule is broken in silence | Write the check |
| Status `accepted` on the day it was written by its own author | No second look | `proposed` until the owner agrees |
