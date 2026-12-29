# Mutation testing: do the tests notice a mistake?

Read this when a change touched logic where a mistake is expensive, when tests were
written by an agent and nobody has seen them fail, or when a full mutation run is
asked for. Checked with Stryker 10.3.0 on Vitest 5.1.2, Bun 1.5.0 and TypeScript
7.1.2.

## Contents

- What it answers
- The sample or the full run
- The full run
- What it costs
- Reading the result
- What not to do

## What it answers

A program makes the code wrong in one small place and runs the tests. When they stay
green, they did not notice that edit: a **survivor**. Coverage says which lines ran;
this shows where a mistake would pass. Not every survivor is a gap: some edits change
nothing that can be observed.

It is the best answer to a suite that only looks good. A test that repeats the code,
or checks what a mock returned, notices nothing.

## The sample or the full run

| | `scripts/methodology/mutation-sample.ts` | Stryker |
| --- | --- | --- |
| Tries | About ten edits | Every edit it knows, here 27 to 219 for one file |
| Needs | Nothing | Two packages |
| For | Every change with logic; the default | A module where a defect is expensive: money, permissions, a parser, a state machine |
| When | At the end of the change | At the end of the change, for the changed files of such a module |

Neither belongs into the loop of editing or into the hook before a commit.

## The full run

```bash
bun add -d @stryker-mutator/core @stryker-mutator/vitest-runner
```

`stryker.config.json` in the package:

```json
{
  "testRunner": "vitest",
  "mutate": ["src/pricing.ts"],
  "reporters": ["clear-text"],
  "concurrency": 4
}
```

```bash
bunx stryker run --mutate "src/pricing.ts:20-64"   # only the lines of the change
```

1. **Name the files.** Without `mutate` it takes the whole source folder.
2. **`concurrency` is set**, because the default starts a runner on nearly every core
   (15 on a machine with 16).
3. **For tests on `bun test`**, leave out the Vitest package and use
   `"testRunner": "command"` with
   `"commandRunner": { "command": "bun test src/pricing" }`. It runs the whole command
   for every edit, so keep the command narrow.
4. **`@stryker-mutator/typescript-checker` is optional.** With `"checkers":
   ["typescript"]` and `"tsconfigFile"` it sorts out the edits that would not compile and
   lists them as errors, outside the score. That pays when a run of the tests is slow; on a
   small file it only added a second. TypeScript 7 needs version 10.3.0 of it: 10.2.0 stops
   at the start (`Cannot read properties of undefined (reading 'fileExists')`).
5. **Put `.stryker-tmp/` and `reports/` into `.gitignore`.** It works in a copy, so
   your files are never changed, but a run that is killed leaves the copy behind.
6. The tests must be green first; otherwise it stops with exit code 1.
7. **Read the count of edits, not only the exit code.** A `mutate` path that matches
   nothing ends with 1 on Vitest, but with 0 and a score of `n/a` under
   `"testRunner": "command"`. Survivors do not change the exit code either.

## What it costs

Every edit is one run of the tests that reach it. A unit suite of about a second took 8
to 30 seconds for one file, four at a time; a whole project takes its hour.

**Do not run it over browser tests.** An assertion that waits for the page turns every
caught edit into a timeout: one small component took 42 seconds for 9 edits. Move the decision into a
pure function and mutate that.

## Reading the result

The three answers to a survivor are in [evidence-and-tests.md](evidence-and-tests.md),
"A test must be able to fail". The usual one is an edge: `n >= 10` changed to
`n > 10` survives until a test uses 10.

Report the survivors by name, with the answer. A bare percentage tells the reader
nothing about which behaviour is open.

## What not to do

1. **No goal in percent for the project.** Agents then write tests for log texts and
   default values. Where a module has a threshold (`"thresholds": { "break": 90 }`,
   exit code 1 below it), it belongs to that module only, and its owner set it.
2. **No new test per survivor by reflex.** One law often catches ten.
3. No `// Stryker disable` to get a better number. It is a weakened check, and the
   owner decides on those.
