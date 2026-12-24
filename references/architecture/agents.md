# What agents do to an architecture, and what stops it

Read this before giving a larger task to an agent, when reviewing its result, or when
a codebase written with agents has become hard to change. If you are the agent: this is
the list of your own habits.

## Contents

- Why it happens
- The patterns and their answers
- Before writing code
- What an agent may decide
- The brief
- Reviewing the shape of a change
- When it has already happened
- Mistakes of the whole topic

## Why it happens

An agent sees the files it opened. What it did not find does not exist for it, and
writing is cheaper than searching. Each change is locally fine: it compiles, its tests
pass, it reads well. The damage is in the sum, and no single review shows it.

So the answer is not a longer instruction. It is a structure in which the wrong thing
fails, and a place where the right thing is easy to find.

## The patterns and their answers

| Pattern | How it looks | What stops it |
| --- | --- | --- |
| The helper written again | `formatDate` in four slices, each a little different | `duplicate-exports` in the gate fails on the same body, and lists one exported name with different bodies; named subjects instead of `utils`, so a search finds them |
| A layer per task | A manager calls a service calls a helper, each with one caller | `layers.json` knows the layers, a file in a new folder is `unassigned`; the rule that a function which only forwards is removed |
| The import across slices | `../../billing/adapters/price.ts` | Doors in the layer check, edges in `slice-graph` |
| A second way | A second HTTP client, another state library, a new folder kind | Closed `external` lists, `no-restricted-imports`, a record for each solved problem |
| The widened rule | The check failed, so `architecture.json` got a line | Rules have an owner who approves; the diff of that file is read first |
| Code for later | An interface with one implementation, options nobody passes | Question in the review: who calls this today? |
| Both ways alive | `subjects-v2.ts` beside `subjects.ts` | A replacement removes the old one in the same series; the list for your own diff is in [clean-up.md](clean-up.md) |
| The rule on the wrong side | A permission or a price computed in the front end | The contract sends outcomes; the domain is in no shared package |
| Silent repair | A fallback value where data is missing | Refusals are types; parse at the border |

An interface with one implementation is not always waste: a port at a real border (the
database, the network, the clock) has the test as its second one.

## Before writing code

1. Read `docs/architecture.md`, `architecture.json` and the records that concern the
   part.
2. Find the nearest thing of the same kind and do it the same way, even if another way is
   nicer. Improving the way is a separate task for all places.
3. Search before writing any helper, by what it does and not only by the name you would
   give it. Say in the report what was searched and found.
4. State the place of each new file before creating it: which slice, which layer.
5. If no place fits, stop. That is the architectural question, and it goes to the owner.

## What an agent may decide

| Alone | With the owner |
| --- | --- |
| Files and functions inside a slice | A new slice, package or deployable |
| A use case on existing ports | An edge between slices or packages |
| An optional field in the contract | A removal or a new meaning in the contract |
| Deleting code it made unused | Deleting code that somebody may call from outside |
| A proposed record | An accepted record, an exception, a new dependency |

## The brief

A task for an agent names the structure, not only the goal: the slice it belongs to, the
door it may change, the files it must not touch, the check that decides that it is done.
Two agents at the same time get two slices. If their work meets in one file, the wiring
or the contract, one of them owns that file, or it is prepared first. More on briefs:
[../methodology/delegation.md](../methodology/delegation.md).

## Reviewing the shape of a change

Read in this order; stop and ask at the first surprise.

1. `architecture.json`, `layers.json`, the manifests, the records. Did a rule change?
2. The doors and the contract. What became public?
3. New files. Is each in the slice that owns its data? Is there an older one like it?
4. What was removed? A replacement that removes nothing is an addition.
5. Then the code.

## When it has already happened

Do not start a rewrite. Print the graph, close the edges as they are
([fitness-checks.md](fitness-checks.md)), join duplicates one subject at a time, and
choose one winner for each solved problem. [review.md](review.md) has the order.

## Mistakes of the whole topic

The ones that cost most, each with the file that explains it:

1. Services before slices ([shape.md](shape.md)).
2. Layers as the first folder ([slices.md](slices.md)).
3. A shared package without a subject ([repository-layout.md](repository-layout.md)).
4. The server's types or rows as the contract ([contract.md](contract.md)).
5. A fact with two homes, a cache without an owner ([state.md](state.md)).
6. A promise that lives only in memory ([async-work.md](async-work.md)).
7. The environment read everywhere, flags without an end
   ([configuration.md](configuration.md)).
8. Connections opened by an import ([composition.md](composition.md)).
9. Decisions without a check, or rewritten in place ([decisions.md](decisions.md)).
10. Moving and changing at once, replacements that stop halfway
    ([evolution.md](evolution.md)).
