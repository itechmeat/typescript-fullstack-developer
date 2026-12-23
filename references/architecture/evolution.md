# Changing the shape of a running system

Read this when a boundary moves, a part is replaced, a slice becomes a package or
code is removed.

## Contents

- Two kinds of change
- Moving a boundary
- A slice becomes a package
- Replacing a part: strangle it
- A library everywhere
- Data moves last
- Deleting code
- Stopping halfway
- Mistakes

## Two kinds of change

**A move** changes where code is and nothing it does. Tests stay as they are,
except for import paths. **A change** alters behaviour where the code stands.

One of them per pull request. In a mixed one the reviewer sees 40 moved files and
not the condition that changed in the ninth. Move first when the new place makes
the change smaller, and say in the description which of the two it is.

A test that must be rewritten because code moved was a test of the structure.

## Moving a boundary

1. Write down what is wrong today as an observation: "the last six changes to
   invitations also changed teams".
2. Declare the new edge or slice in `architecture.json`, with the owner. The check
   is now red. A finding names an edge once, with its first import.
3. Work the edges down in small moves. When it takes longer than a few days, keep the old
   edge declared and write it into the debts of `docs/architecture.md`, with an owner
   and an end. Findings of the layer check go into its `allow` list
   ([../quality-gates/exceptions-and-ratchets.md](../quality-gates/exceptions-and-ratchets.md)).
4. Delete the old door in the same series. A door that forwards to the new place
   is used again by the next author.

Order inside a move: first the types and pure functions, then the port, then the
adapters, the wiring last.

## A slice becomes a package

Reasons are in [repository-layout.md](repository-layout.md). The steps, each
releasable:

1. The slice is imported only through its door. Run the layer check.
2. Its inside imports nothing of the app except through parameters and ports. What
   it uses from `platform/` is passed in, or moves with it.
3. Create the package: a manifest with `exports` on the door, a tsconfig, the
   reference in the root tsconfig, a `test` script, the entry in
   `architecture.json`.
4. Move the folder, change the imports to the package name.
5. Run `workspace-check`. It reports what is usually forgotten: a dependency that
   only the app declared, a missing reference, a missing `test` script.

## Replacing a part: strangle it

A part that is too big for one change is replaced piece by piece while it runs. A
rewrite beside it, switched on one day, meets all differences on that day.

1. **Find the seam**: a place where every use passes. No seam: build one first, a
   port in front of the old part, with no change of behaviour.
2. **Pin what it does** with tests at the seam, including the odd things users
   depend on. Decide for each whether it stays.
3. **Replace one use** behind the seam, the smallest that goes through the whole
   path.
4. **Compare** where it is possible: run both on the same input, answer with the
   old one, log differences.
5. **Continue until the old part has no caller**, then delete it with the switch
   and the comparison.

The switch and the adapters between old and new are temporary code. They get an
owner and an end when they are written, like a flag
([configuration.md](configuration.md)).

## A library everywhere

Replacing a library that is imported in 80 files:

1. Forbid the old import for new files on the first day: the rule
   `eslint/no-restricted-imports` as an error with `"paths": ["old"]` and
   `"patterns": ["old/**"]` for its subpaths, and an override that lists the
   files that still have it. It does not see `require()`.
2. Convert file by file. The list only gets shorter.
3. When it is empty, remove the override and the dependency. Keep the rule while
   agents and habits still know the old library.

Without step 1 new uses appear as fast as old ones go.

## Data moves last

Code can be moved back, data cannot. Change the owner of a table first (one slice
writes it), then its form. The steps for a running system, add, write both, fill,
read the new one, remove, are in
[../database/zero-downtime.md](../database/zero-downtime.md).

## Deleting code

Code without a user is read, updated and copied like the rest. Delete it in a
change of its own.

1. **Prove that it has no caller.** `bunx knip` lists files, exports and
   dependencies that nothing reaches ([fitness-checks.md](fitness-checks.md)). It
   does not see a route that a client calls, a job that is stored, a name built
   from strings. For those ask the logs, over a period longer than the rarest use:
   a month end, a year end.
2. **A public route**: announce, count its calls, answer 410 for a while, then
   delete.
3. Delete the tests, the settings, the contract and the page in the documentation
   with it. A table goes one release later.
4. Do not comment it out and do not keep `old-`. The history has it.

Unused and unfinished are different. Code that was never connected may be a
feature that somebody is waiting for: ask its owner whether to finish or to delete.

## Stopping halfway

The most expensive state is two ways that are both half used, because each reader
must learn both and each agent copies the one it sees first. Before starting, ask
whether the end will be paid for. If the work must stop, decide which way wins for
new code, make a check say so, and put the rest into the list of debts in
`docs/architecture.md` with the condition for finishing it.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| "Refactoring" that also fixes three things | Nobody can say which change broke it | One kind per change |
| A new layer above the old mess | Two structures to understand | Move a boundary, delete the old one |
| A rewrite until it can do everything | It never can, the old one moves on | Strangle, use by use |
| Compatibility exports kept "for safety" | The old path lives for ever | Change all callers in the workspace; the compiler finds them |
