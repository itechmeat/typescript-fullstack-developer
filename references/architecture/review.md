# Reading an existing codebase for its shape

Read this when asked to review or take over a codebase, or before proposing a larger
change to it. The result is a page with facts and a short list, not a redesign.

## Contents

- What the review answers
- The order
- Step 1: what runs
- Step 2: the graph
- Step 3: who owns the data
- Step 4: one feature from click to row
- Step 5: how many ways
- Step 6: what changes together
- Judging
- The report
- Mistakes

## What the review answers

1. Where would a new feature go, and how many places would it touch?
2. What can break what?
3. Which rule about the structure is believed and not true?

Read the code before the documents. Documents say what was meant; compare afterwards.

## The order

```
- [ ] 1. What runs: deployables, entry points, stores, outside systems
- [ ] 2. The graph of packages and slices, from the imports
- [ ] 3. Who writes each table
- [ ] 4. One feature followed from click to row and back
- [ ] 5. How many ways there are for the same job
- [ ] 6. What changes together, from the history
- [ ] 7. Findings, ranked by what they cost
```

Nothing is changed during the review.

## Step 1: what runs

Read the manifests, the container files and the CI workflow, not the folder names. List
each process with what starts it, its stores and the systems it calls. Two entry points
that nobody mentioned are a normal result: a script in a schedule, a second worker.

## Step 2: the graph

1. Write a first `architecture.json` with every package, `uses` empty, and the slice
   roots. It stands at the root of the workspace, where the scripts read it. Do not commit
   it during the review.
2. Run `workspace-check.ts` and `slice-graph.ts` with `--root`. The edges they print and
   the findings are the map. Read the lines "not checked" too: they are imports whose file
   the scripts did not find.
3. If there are no slices, the first folders are layers. Then the graph of slices is in
   the names: group files by subject and count how many folders one subject has.
4. Look at rings first, then at what everybody imports. A package that all use and that
   changes every week stops everybody every week.

`scripts/architecture/duplicate-exports.ts` on the same file shows functions that were
written twice.

## Step 3: who owns the data

For each table find the code that writes it. One writer: good. Several: this is the real
coupling, whatever the folders say. List also facts that are stored twice, and caches
with nobody who invalidates them ([state.md](state.md)).

## Step 4: one feature from click to row

Take one feature that changed recently. Follow it from the button to the statement and
back to the screen, and write down each file. Mark where

- data enters without a check;
- a rule is decided: how many places decide the same one;
- an error disappears;
- a file only forwards.

One feature read to the end says more than ten folders skimmed.

## Step 5: how many ways

Count the ways for each solved problem: HTTP requests, validation, dates, forms, server
state, errors, access to the database, tests. For each with more than one: which is the
newest, which has the most uses, is there a record.

## Step 6: what changes together

The history knows the borders better than the folders. Which files were changed in the
same commits over the last months (name the source folders of this repository):

```bash
git log --since=6.months --name-only --pretty=format:'--' -- src
```

Files of different slices that always change together are one slice. A folder whose files
never change together is no unit. In a repository where agents commit large changes at
once this signal is weak; say so.

## Judging

Compare with the needs of this system, not with the default of this skill. A difference
from the default is a finding only if it costs something: name the cost with an example
from steps 3 to 6.

| Rank | Is |
| --- | --- |
| 1 | Can lose or show wrong data: two writers, a promise in memory, no check at the border |
| 2 | Stops change: rings, a contract without a check, no door |
| 3 | Costs every reader: two ways for one job, duplicates, layers that forward |
| 4 | Taste. Leave it out |

## The report

One or two pages:

1. The map: what runs, the slices, who owns which data. It becomes
   `docs/architecture.md`.
2. What is good and must stay. Somebody will otherwise "improve" it.
3. At most seven findings: place, what it costs with an example, the smallest step that
   helps, and the check that keeps it.
4. What was not looked at.

Propose an order in which the first step is small and useful alone: usually the declared
edges as they are, in the gate. A plan whose first result comes after three months is
stopped after two.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A proposal to rewrite | It is refused, or accepted, which is worse | Steps that pay one by one |
| Judging by the folder tree | A tidy tree with three writers per table | Follow the data |
| Fifty findings | None is repaired | Seven, ranked |
| "Not best practice" | No reason to act | The cost, with a commit or an incident |
