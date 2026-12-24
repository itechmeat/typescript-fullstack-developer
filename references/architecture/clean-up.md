# Cleaning up: leftovers, dead code, copies

Read this at the end of a change that replaced or moved something, when code of an
agent is reviewed, or when a project is to be freed of unused and repeated code.
Checked with Knip 6.58.0 and jscpd 5.4.4 on the workspace of this topic with seeded
leftovers.

## Contents

- After every change that replaced something
- Dead code
- Copies
- Cleaning an old project
- Before you delete
- Mistakes

## After every change that replaced something

The author adds the new way and forgets the old one: it compiles, its tests pass, and
nothing complains. So read your own diff (`git diff`, and `git status` for new files)
with this list:

1. **The old way**: the function, file, route or component that the new one replaces,
   with its tests, settings and texts.
2. **Bridges**: an export under the old name, a parameter with a default for callers
   that no longer exist, a wrapper that only calls another function.
3. **Traces of the search**: `console.log`, a script for one try, a commented block, a
   second attempt beside the first.
4. **Packages** that only the old way used.
5. **Comments that tell the history** ("now uses", "no longer"). The history has it.

Remove what your change made unneeded, in the same change. What was unneeded before
you came is another change: name it in the report.

## Dead code

`bunx knip@6.58.0 --include files,dependencies,unlisted` lists files nothing imports and
dependencies nothing uses, and exits 1 when it finds some. It needed no configuration for
the workspace of this topic. Unused exports are in its full report; there it also names
exports that are used only inside their own file, so read that list instead of gating on
it, or set `ignoreExportsUsedInFile`:

```json
{
  "$schema": "https://unpkg.com/knip@6/schema.json",
  "ignoreExportsUsedInFile": true,
  "workspaces": { "apps/web": { "entry": ["bun-test-guard.ts"] } }
}
```

1. **A file that something else loads goes into `entry`**: a `preload` of
   `bunfig.toml`, a file named only in a string. It is not solved with `ignore`, which
   hides later findings too.
2. **Install the dependencies first.** Without `node_modules` it reports nearly every
   file.
3. **It runs the configuration files of the project** (`vite.config.ts` did run). Do
   not start it in a repository you do not trust.
4. **Code that only a test uses counts as used.** `bunx knip --production` shows it,
   together with helpers for tests and scripts. Read that list, do not gate on it.
5. `--fix` changes and `--allow-remove-files` deletes. Both only on a clean tree, and
   the difference is read.

## Copies

In a workspace with `architecture.json`, `scripts/architecture/duplicate-exports.ts`
stands in the gate and finds the same function under two names. Elsewhere, and for
copies inside larger functions:

```bash
bunx jscpd@5.4.4 --changed --new-only --similarity=0.8 --format "typescript,tsx" .
```

It compares the changed files with the whole project and lists only new copies, also
with other names in them. It exits 0 with findings; `--fail-on-new-clones` makes that
1. It writes `.jscpd-baseline.json` into the folder: ignore the file in Git.

**`--changed` sees only what is not committed.** After the commit the same copy gave "No
duplicates found". For a branch, and in CI, put `--baseline-from-ref origin/main` in its
place.

**A copy is a question.** Two pieces that change for the same reason become one. Two
that only look alike today stay two: a table schema beside another, two forms, two
slices with their own types. Over four open projects the list without `--changed` had
35 to 486 entries, many of them such schemas. Do not turn it into a gate over old code.

## Cleaning an old project

1. Write the configuration until every finding that is left is true.
2. `bunx knip --suppress-all` writes the present findings to
   `.knip-suppressions.json`, and from then on only new ones fail. The file holds no
   reason, owner or date: write those beside it, by the rules for a baseline in
   [../quality-gates/exceptions-and-ratchets.md](../quality-gates/exceptions-and-ratchets.md).
   In the gate run `knip --check-suppressions`: it exits 1 when an entry no longer
   applies, where plain `knip` only prints a line and exits 0.
3. Delete in small changes, one subject each, the unused packages first: they are the
   easiest to prove.
4. `bunx knip --prune-suppressions` after each. The file only gets shorter.

## Before you delete

A tool sees imports. It does not see a route that a client calls, a job that is stored,
a name built from strings, a package that only a command line uses. How to prove that
code has no caller, and the order for a public route and a table, is in
[evolution.md](evolution.md), "Deleting code".

After it: the type check, the tests, the build, and one start of the application. An
import by a string fails only there.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| "Cleaned up" in a change that also fixes something | Nobody can review either | Two changes |
| Everything on the list deleted at once | One entry was loaded by name, and nobody knows which | Small steps, each one checked |
| Two similar functions merged with a flag | One function with two lives, harder than both | Leave them, or find what they really share |
| The old file kept "for safety" | The next agent copies it | Delete; the history has it |
| A finding answered with `ignore` | The list is empty and proves nothing | An entry point, or a deletion |
