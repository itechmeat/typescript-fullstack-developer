# Architecture: overview and workflow

Read this file first for any work in this topic. It says when a task has an
architectural question, the rules that always hold, and which file answers
which question.

## Contents

- Which file for what
- Rules that always hold
- The default in one page
- Tools of this topic
- What other topics own

## Which file for what

| Question | File |
| --- | --- |
| One deployable or several, and when to split | [shape.md](shape.md) |
| Folders, packages, what a shared package may hold | [repository-layout.md](repository-layout.md) |
| What each file of the workspace template is for | [workspace.md](workspace.md) |
| Where the files of `database`, `auth`, `observability` and `routing` go in it | [merging-topics.md](merging-topics.md) |
| What is inside a slice and what it may import from another | [slices.md](slices.md) |
| Paths, schemas, errors and versions between front end and API | [contract.md](contract.md) |
| Where a value lives, who may cache it and who invalidates it | [state.md](state.md) |
| Jobs, outbox, idempotency keys, retries | [async-work.md](async-work.md) |
| Settings, secrets, environments, feature flags | [configuration.md](configuration.md) |
| Wiring, and things that hold for every request | [composition.md](composition.md) |
| When a record is owed, its form, how it is replaced | [decisions.md](decisions.md) |
| Moving a boundary, replacing a part, deleting code | [evolution.md](evolution.md) |
| Leftovers of a change, dead code, copies | [clean-up.md](clean-up.md) |
| Which checks guard the shape, and how they are wired | [fitness-checks.md](fitness-checks.md) |
| What agents do to a structure and what stops it | [agents.md](agents.md) |
| Reading an existing codebase for its shape | [review.md](review.md) |
| A whole feature or review, step by step; the meaning of a word | [workflow.md](workflow.md) |

## Rules that always hold

1. **Name the force before the shape.** Every split, layer and package
   answers a fact: a load, a team, a rule that must not leak. A structure
   without such a fact is a cost with no return. Say the fact or do not
   build it.
2. **One owner per fact.** One slice writes a table, one module reads the
   environment, one package holds the contract. A second writer is where
   the two copies start to differ.
3. **Dependencies are declared, then checked.** An allowed edge is a line in
   `architecture.json` or `layers.json`. A program refuses the rest. An edge
   that exists only in a diagram is broken within weeks and nobody notices.
4. **One way to do one thing.** A second library, a second folder kind or a
   second pattern for a solved problem needs a decision that also says how
   the first one goes away.
5. **The reversible choice is made now, the other one is recorded.** Moving
   a file is cheap: decide and go on. A public contract, a stored format, a
   split into services and a paid platform are not: write the record first.
6. **A boundary is widened by its owner.** A change that trips a structure
   check is changed, or the question goes to the owner. The author does not
   add the edge that makes the check green.
7. **Moving and changing are two changes.** One moves code and changes no
   behaviour, the other changes behaviour in place. Together they cannot be
   reviewed.

## The default in one page

| Question | Default | Look again when |
| --- | --- | --- |
| How many deployables | One API process and one front end in the browser: a modular monolith | A part needs another scale, another way to fail or another team ([shape.md](shape.md)) |
| First folder | The slice (a feature or a context), layers inside it | Never the other way round |
| Repository | A workspace: `apps/*` are deployed, `packages/*` are shared | One package is enough while there is no front end |
| Contract | A shared package of Zod schemas | One client deployed with the API, or a client that is not TypeScript ([contract.md](contract.md)) |
| Between slices | No import, or one declared edge through the door | Two slices always change together: join them |
| State | The database for facts, the address for what a link must reproduce, the query cache for copies | [state.md](state.md) |
| Work after the request | Inside the request until it is too slow or must survive a crash; then a job table | [async-work.md](async-work.md) |
| Configuration | One module reads the environment once | [configuration.md](configuration.md) |
| Decisions | A short record with the check that keeps it true | [decisions.md](decisions.md) |

## Tools of this topic

Paths are from the root of the skill. Scripts print their usage with
`--help`.

| File | Use |
| --- | --- |
| `scripts/architecture/scaffold.ts` | Creates the workspace: API, front end, contract package, configuration and checks. `--list` shows each file and its source |
| `scripts/architecture/workspace-check.ts` | Packages: allowed edges, apps nobody imports, deep imports, undeclared dependencies, one version per dependency, packages that no test run or type check reaches |
| `scripts/architecture/slice-graph.ts` | Slices: prints who uses whom, refuses undeclared edges and rings. Follows relative paths, `imports` and the `paths` of tsconfig |
| `scripts/architecture/decision-check.ts` | Decision records: form, links, that the check each one names exists, and that a named script runs in the gate |
| `scripts/architecture/duplicate-exports.ts` | The same function written twice, one exported name declared twice |
| `scripts/architecture/source.ts` | What the four checks share. Copy it with them |
| `assets/architecture/architecture.schema.json` | The schema of `architecture.json` |
| `templates/architecture/workspace/` | The files of the workspace: three packages with one slice on each side, and two filled records. Create it with `scaffold.ts`: manifests are stored as `package.template.json` |
| `templates/architecture/decision-record.md` | An empty decision record |
| `templates/architecture/architecture-overview.md` | The architecture page of a repository |
| `templates/architecture/agents-section.md` | The section for the instruction file of the project's agents |

The slice with port, adapter, use case and tests is in the workspace, at
`templates/architecture/workspace/apps/api/src/features/subjects/`.

## What other topics own

This topic decides; the mechanics are elsewhere and are not repeated here.

1. Layers, ports, doors and the layer check:
   [../quality-gates/boundaries.md](../quality-gates/boundaries.md).
2. Where the borders of the domain are:
   [../methodology/domain-modeling.md](../methodology/domain-modeling.md).
3. Workspaces, catalogs and linkers: [../bun/packages.md](../bun/packages.md).
4. Exceptions with an owner and a date:
   [../quality-gates/exceptions-and-ratchets.md](../quality-gates/exceptions-and-ratchets.md).
