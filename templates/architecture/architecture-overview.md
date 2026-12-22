<!--
Template: the architecture page of a repository. Copy to
`docs/architecture.md`, replace every SUBJECT and delete this comment.

One page. It holds what a newcomer cannot read from the folders: the shape,
the reasons, who owns which data. It does not list files, versions or
allowed edges: `architecture.json` and the manifests hold those, and a copy
here would go out of date.
Reading: references/architecture/overview.md
-->

# Architecture

## What the system does

SUBJECT: two sentences on who uses it and for what.

## Shape

SUBJECT: for example, one API deployed as one process, one front end in the
browser, one database.

| Part                | Runs where  | Owns                        | Talks to                                |
| ------------------- | ----------- | --------------------------- | --------------------------------------- |
| `apps/api`          | SUBJECT     | every table, every rule     | SUBJECT: database, mail                 |
| `apps/web`          | the browser | what is on the screen       | `apps/api`, through `packages/contract` |
| `packages/contract` | inside both | paths, schemas, error codes | nothing                                 |

The allowed edges are in `architecture.json`. The layers inside a part are in
its `layers.json`.

## Slices

| Slice      | What it is about                                | Data it alone writes | Uses    |
| ---------- | ----------------------------------------------- | -------------------- | ------- |
| `subjects` | SUBJECT: one sentence in the words of the users | SUBJECT: tables      | nothing |

## Where a thing goes

| New thing                      | Its place                                      |
| ------------------------------ | ---------------------------------------------- |
| A rule of the business         | `domain/` of the slice that owns the data      |
| Something a user can do        | `application/` of the slice, one function      |
| A call of another system       | a port in the slice, an adapter in `adapters/` |
| A field or an error of the API | `packages/contract` first, then both sides     |
| A setting                      | `platform/config.ts`, passed on as a value     |
| Something for every request    | `app.ts`, once                                 |

## Rules that a program holds

| Rule                             | Check                                            |
| -------------------------------- | ------------------------------------------------ |
| Layers and doors inside a part   | `bun run structure:api`, `bun run structure:web` |
| Edges between packages           | `bun run structure:packages`                     |
| Edges between slices             | `bun run structure:slices`                       |
| Nothing is written twice         | `bun run structure:duplicates`                   |
| Decisions name a check that runs | `bun run structure:decisions`                    |

## Decisions

The records are in `docs/decisions/`. Read the ones about the part you change.
Those that shape everything:

1. [SUBJECT: the title of the first record](decisions/0001-SUBJECT.md)

## Known debts

SUBJECT: what is not as this page says, and the condition under which it is
repaired. Write "none" when there is none.
