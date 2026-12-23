# Checks that keep the shape

Read this when setting up the structure checks of a repository, when one of them
fails, or when a rule about the architecture is written down.

## Contents

- Why a program
- The checks and what each one sees
- Wiring
- Adopting them in an existing repository
- Reading the findings
- Size limits
- A new dependency
- Dead code
- Rules of the project
- Mistakes

## Why a program

A rule in a document is followed by those who read it that day. Most code here is
written by agents, and each session starts without the memory of the last. A check
in the gate is the only reader that is always there.

So a rule about the shape is finished when it fails on a seeded violation in the
gate. Before that it is an intention.

## The checks and what each one sees

| Check | Unit | Sees | Does not see |
| --- | --- | --- | --- |
| `layer-check` (topic `quality-gates`) | Files in one package | Upward imports, imports past a door, rings of files | Packages; rings of slices through different files |
| `workspace-check` | Packages | Forbidden edges, used apps, deep and undeclared imports, unwired packages | What happens inside a package, a computed path |
| `slice-graph` | Slices | Undeclared edges, rings of slices | Edges through the database, a computed path or a value passed in. Between slices of two roots it prints the edge and does not judge it |
| `decision-check` | Records | A decision without a living check | Whether the check checks the right thing, and whether the gate runs the linter or a named test |
| `duplicate-exports` | Functions | The same body twice; one exported name twice, which fails with `--strict` only | The same idea written differently |

No program sees a slice that reads the tables of another one with its own SQL. Make
it visible: the schema of a table stands in the slice that owns it, so that using it
needs an import, and that import is an edge.

## Wiring

The workspace of this topic has them as scripts. `verify:structure` runs all, and
`verify` runs that one:

```json
{
  "structure:api": "bun scripts/structure/layer-check.ts --config apps/api/layers.json",
  "structure:packages": "bun scripts/structure/workspace-check.ts",
  "structure:slices": "bun scripts/structure/slice-graph.ts",
  "structure:decisions": "bun scripts/structure/decision-check.ts",
  "structure:duplicates": "bun scripts/structure/duplicate-exports.ts"
}
```

Copied into the repository, they run in CI without this skill, and a change of a check
is reviewed like other code. `source.ts` is copied with them.

`architecture.json` and `layers.json` are the rules, so their owner approves a change
of them. Where the platform has required reviewers per path, name these two files, the
records and the folder of the copied scripts there.

## Adopting them in an existing repository

1. Write `architecture.json` as the system is: every package, every slice, `uses` as
   the scripts print it.
2. Remove the rings and the uses of an app: they stay errors when they are declared, and
   they are why nothing can be moved. Then the check enters the gate, and nothing new gets in.
3. Mark the edges that should not exist in the debts of `docs/architecture.md`.
4. Remove one edge at a time. The check then reports it as stale until the line is
   removed too, so the file cannot stay wider than the code.

## Reading the findings

| Finding | Wrong answer | Right question |
| --- | --- | --- |
| `undeclared-use`, `forbidden-edge` | Add the line | Which of the two owns this? Can the caller pass the value? |
| `slice-cycle` | Move a file into `shared` | Are these one slice? |
| `app-used` | Copy the file | Is it a contract, or a rule that belongs to one side? |
| `external` | Extend the list | Why does the contract need this? |
| `same-body` | An entry in `allow` | Who owns this function? |
| `same-name` (candidate) | Rename one | Do they mean the same? Then join them; if not, both may stay |

An entry in `duplicates.allow` is for two contexts that agree today by chance. Its
reason says why they will differ.

An entry in `developmentPrograms` is a file under `src/` that a developer starts and
production never does, such as the seed of a database. It may use a devDependency. The
check prints the list, and reports a runtime file that imports such a program.

## Size limits

Length is a poor measure and a good alarm. A long file is a question: does it hold
two things? The default is one limit that is an error, for code that is no test:

```json
"eslint/max-lines": ["error", { "max": 400, "skipBlankLines": true, "skipComments": true }]
```

The number is a judgement; what matters is that it is one number, and that the answer
is a split by subject. `subject-part-2.ts` is not an answer. In an existing repository
list the longer files in an override and only shorten the list. A generated file is
left out by its pattern. (The rule runs in Oxlint 1.99.0 and is off by default.)

No limit on the number of files in a slice, of slices or of packages: a limit there is
met by merging things that do not belong together.

## A new dependency

A package is code of strangers that runs with the rights of the system, and a second
way to do something if one is there. Before adding one:

1. Does the runtime or a package that is already here do it?
   `scripts/bun/builtin-scan.ts` knows the common cases.
2. Would twenty lines do it? Then write them, with a law.
3. Is it for one slice? Then it is imported in one adapter, and the rest of the system
   does not know its types.
4. Is it alive: releases, open reports, who maintains it, what it brings along?
5. Does it replace something? Then the change says when the old one goes.

It arrives as a change that a person reads: the manifest and the lockfile. For the
packages where it matters most the list is closed (`external` in `architecture.json`).
Installing safely is in [../bun/supply-chain.md](../bun/supply-chain.md).

## Dead code

`bunx knip@6.58.0 --include files,dependencies,unlisted` lists files nothing imports and
dependencies nothing uses, and exits 1 when it finds some. It needed no configuration for
the workspace of this topic. Unused exports are in its full report; there it also names
exports that are used only inside their own file, so read that list instead of gating on
it.

## Rules of the project

A rule the scripts do not know ("only the slice `mail` imports the mail library") is
first a lint rule: `eslint/no-restricted-imports` with an override for the one place. The
override replaces the whole list: repeat in it what stays forbidden there. When that cannot say it, a scanner: how to write one that cannot be fooled by a comment is in
[../quality-gates/source-scanners.md](../quality-gates/source-scanners.md).

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A check that exists and is not in the gate | It is broken for months, and everybody believes in it | `decision-check` reports it for records |
| A warning | Three hundred of them, read by nobody | Error, or a dated list |
| The diagram as the source | It shows the plan of last year | `slice-graph` prints the graph from the code |
| A score for "architecture quality" | The score improves | One rule, one finding, one fix |
