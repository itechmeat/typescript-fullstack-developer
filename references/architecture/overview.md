# Architecture: overview and workflow

Read this file first for any work in this topic. It says when a task has an
architectural question, the rules that always hold, and which file answers
which question.

## Contents

- When this topic applies
- The default in one page
- Rules that always hold
- The workflow
- Vocabulary
- Which file for what
- Tools of this topic
- What other topics own

## When this topic applies

It applies when a task decides or changes one of these:

1. the parts that are deployed, and what runs in which process;
2. the packages and folders, and what may import what;
3. who owns a piece of data, and where a value lives;
4. what the front end and the API promise each other;
5. whether work happens inside the request or after it;
6. a second way to do something the project already does.

It does not apply to a change inside one slice that adds no edge, no
dependency and no new kind of file. Then follow the slice that is there.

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

## The workflow

```
- [ ] 1. Read docs/architecture.md, architecture.json and the records of the part
- [ ] 2. Name the question: which of the six above is it?
- [ ] 3. Write the force as a fact, with a number where there is one
- [ ] 4. Take the default, or name the fact that rules it out
- [ ] 5. Ask whether the choice can be undone in a day. If not: a record
- [ ] 6. Change the declared edges first, with the owner, then the code
- [ ] 7. Run the structure checks, and see the new one fail on a seeded violation
- [ ] 8. Update docs/architecture.md if the shape, an owner or a slice changed
```

A new repository starts with `scripts/architecture/scaffold.ts`; an existing
one with [review.md](review.md).

## Vocabulary

- **Deployable**: something that is started or served on its own. An app
  package.
- **Slice**: a folder with everything one feature or context needs on one
  side, server or client.
- **Context**: a part of the domain in which each word has one meaning. On
  the server a slice is a context or a part of one, never of two.
- **Door**: the one file of a slice or package that others may import.
- **Edge**: an allowed dependency from one part to another.
- **Port** and **adapter**: a need in the words of the one who needs it, and
  the code that meets it with a real technology.
- **Composition root**: the place that creates adapters and passes them on.
- **Contract**: what two parts that are deployed or changed apart promise
  each other.
- **Fitness check**: a program that fails when the shape is broken.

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
| Which checks guard the shape, and how they are wired | [fitness-checks.md](fitness-checks.md) |
| What agents do to a structure and what stops it | [agents.md](agents.md) |
| Reading an existing codebase for its shape | [review.md](review.md) |

## Tools of this topic

Paths are from the root of the skill. Scripts print their usage with
`--help`.

| File | Use |
| --- | --- |
| `scripts/architecture/scaffold.ts` | Creates the workspace: API, front end, contract package, configuration and checks. `--list` shows each file and its source |
| `scripts/architecture/workspace-check.ts` | Packages: allowed edges, apps nobody imports, deep imports, undeclared dependencies, one version per dependency, packages that no test run or type check reaches |
| `scripts/architecture/slice-graph.ts` | Slices: prints who uses whom, refuses undeclared edges and rings |
| `scripts/architecture/decision-check.ts` | Decision records: form, links, and that the check each one names exists and runs in the gate |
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
