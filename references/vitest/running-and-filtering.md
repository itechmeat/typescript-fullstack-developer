# Running and filtering

Read this when running a part of the suite, choosing which tests to run
after a change, writing the `test` scripts, or when a filter seems to
match nothing. Facts checked on Vitest 5.1.2.

## Contents

- Run or watch
- Selecting files
- Selecting tests by name
- Selecting by project and tag
- Selecting by change
- Focus, skip and todo in the code
- Generated cases: test.for and test.each
- Output for agents
- Exit codes
- Errors and fixes

## Run or watch

1. `vitest` starts watch mode in a terminal and a single run in CI or
   when stdin is not a terminal. `vitest run` always runs once. The `test`
   script is `vitest run`, so a person and an agent get the same
   behaviour; watch mode gets its own script
   (`templates/vitest/package-scripts.json`).
2. Arguments after `bun run test` reach Vitest: `bun run test src/cart -t
   total`. `bun run test list` becomes `vitest run list`, a run of the
   files whose path contains `list`; call `bunx vitest list` for the
   listing command.
3. In watch mode `f` reruns the failed tests, `u` updates the failed
   snapshots, and since 5.1 `i` reviews them one by one.

## Selecting files

1. **A positional argument is a substring of the path**, not a glob or a
   regular expression: `vitest run cart` runs every file whose path
   contains `cart`.
2. `file:line` runs the test at that line. It needs the full file name,
   relative or absolute: `vitest run src/cart.test.ts:42` works,
   `vitest run cart:42` does not. Ranges are not supported.
3. `bunx vitest list --filesOnly` prints the files a filter selects.
   Check a filter there before trusting a green run.

## Selecting tests by name

1. **`-t <pattern>` is a regular expression over the full name, and since
   5.0 the names are joined with `" > "`**, as the reporter prints them:
   `-t "cart > total"`. The Jest form `-t "cart total"` matches nothing.
   Match one segment (`-t total`) or use `.*` between segments.
2. **A pattern that matches no test exits 0.** Every test is reported as
   skipped and the run is green. Check the pattern first:
   `bunx vitest list -t "cart > total"`. Bun's runner exits 1 in the same
   case; do not carry that expectation over.
3. `vitest list` parses files statically since 5.0, so names built with
   `test.for` print as written (`add(%i, %i)`), not with values. Pass
   `--no-static-parse` to run the files instead.

## Selecting by project and tag

1. `--project <name>` or `-p <name>` (5.0), repeatable, with `*` and `!`.
2. **Tags** (since 4.1) group tests across files: declare every name in
   the config (`tags: [{ name: "db" }]`), mark tests with
   `test("...", { tags: ["db"] }, fn)`, run with
   `--tags-filter "db and !slow"`. The filter knows `and`, `or`, `not`,
   `!`, `*` and parentheses. An undeclared tag on a test is an error
   (`strictTags` is on by default), so a typo cannot silently drop a test
   from a filtered run. `--list-tags` prints the declared tags.
3. Prefer a project when the tests need another environment, and a tag
   when they need only another selection.

## Selecting by change

| Situation | Command | How it chooses |
| --- | --- | --- |
| An agent or a person edits and checks in a loop | `vitest run --since-last-run` | Tests whose loaded files changed since their last run (modification time), plus files that failed last time |
| Before a commit, or in CI on a branch | `vitest run --changed origin/main` | Files that git reports changed against the ref, and the tests that import them |
| Only the failures of the last run | `vitest run --last-failed` | Failed tests by full name, from the results cache |
| A hook gets a list of staged files | `vitest related --run <files>` | Tests that import those files statically |

1. **`--since-last-run`** (5.1, experimental) needs no git: the first run
   runs everything and records what each test loaded, including mocks,
   setup and snapshot files; later runs select by modification time. A
   file that failed reruns until it passes. A file that a test reads
   through `node:fs` is not recorded: after changing one, name the test.
2. **`--changed`** without a value means uncommitted changes. A change to
   a setup file, a global setup, the config or `package.json` reruns the
   whole project.
3. **`--last-failed`** (5.1) reruns the whole file when it failed outside
   a test (in `beforeAll`, or at import).
4. `vitest related` follows static imports only; `import(path)` with a
   computed path is not followed. It cannot be combined with `--changed`.
5. A selected run is for the loop, never the verdict. Before reporting
   done, run the whole suite once with `bun run test`.

## Focus, skip and todo in the code

1. **`.only` narrows its own file only**: other files still run fully.
   Under `CI` a file with `.only` fails (`allowOnly` defaults to
   `!process.env.CI`). Never set `allowOnly: true`; never commit `.only`
   (`scripts/vitest/test-smells.ts` reports it).
2. `test.skip` and `describe.skip` keep a test out of the run and in the
   report as skipped. A skipped test is a debt with an owner and a reason:
   write the reason next to it, or delete the test.
3. `test.skipIf(cond)` and `test.runIf(cond)` select by platform or
   environment. A condition that is always false is a hidden skip.
4. `test.todo("...")` records a planned case without a body.
5. `test.fails` passes when the body fails. Use it only to pin a known bug
   with a link to its issue, and remove it with the fix.

## Generated cases: test.for and test.each

1. **Default: `test.for`.** It passes each case as one argument (arrays
   are not spread) and gives the test context as the second argument, so
   fixtures and the local `expect` work.

   ```ts
   test.for([
     { input: "50.00", free: true },
     { input: "49.99", free: false },
   ])("shipping for $input is free: $free", ({ input, free }) => {
     expect(isFreeShipping(input)).toBe(free);
   });
   ```

2. `test.each` spreads arrays into parameters and has no context. Keep it
   only in old files.
3. Titles take `$name` for object cases and `%s`, `%i`, `%o` for array
   cases. Since 5.0 a string value is printed without quotes, and values
   are cut at 40 characters (`taskTitleValueFormatTruncate`). Every case
   needs a title that names its input, or a failure cannot be traced.
4. A table of cases that restates a law is not evidence; see
   [suite-size.md](suite-size.md).

## Output for agents

1. When Vitest detects a coding agent (for example from an `AI_AGENT`
   variable), the default reporter becomes `minimal`: only failures and
   their errors, no logs of passing tests, no summary of passes. The
   coverage `text` reporter then also hides fully covered files.
2. To see `console.log` output or per-test lines, pass
   `--reporter=default` or `--reporter=verbose` for that run.
3. `--bail <n>` stops after n failures; use it while exploring a broken
   suite, not in CI.

## Exit codes

0 means every selected test passed and nothing else failed. 1 means a
failed test, a file that failed to load, an unhandled error or rejection
(even when every test passed), no test file found, a `.only` under `CI`, a
missed coverage threshold, or a missing, mismatched or obsolete snapshot
under `CI`. A `-t` pattern that matches nothing is 0, and so are
`--changed`, `--since-last-run` and `related` when they select no file;
`--last-failed` with no recorded failure is 1.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `-t "suite test"` runs nothing, exit 0 | Names are joined by `" > "` since 5.0 | `-t "suite > test"`, check with `vitest list -t` |
| Green run, but the new test is not in it | Filter or `include` does not match | `bunx vitest list --filesOnly <filter>` |
| `bun run test list` runs tests instead of listing them | The script already says `vitest run` | `bunx vitest list` |
| `No test files found`, exit 1 | Positional filter is not a glob | Pass a substring of the path |
| CI fails with `.only` while local is green | `allowOnly` is off under `CI` | Remove the `.only` |
| `The tag "x" is not defined in the configuration` | Undeclared or misspelt tag | Declare it in `tags`, or fix the name |
| No logs of passing tests | Agent detected, `minimal` reporter | `--reporter=default` |
