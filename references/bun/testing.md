# Testing: the `bun test` runner

Read this when writing, running or configuring tests with `bun test`,
when a test passes locally and fails in CI, when tests leak state into
each other, or when setting up coverage and reports. Mocks, timers,
snapshots and DOM tests are in [test-doubles.md](test-doubles.md). Facts
checked on Bun 1.5.0.

## Contents

- Discovery and filters
- Configuration
- Lifecycle hooks and preloads
- Isolation and parallel runs
- Concurrency, order and retries
- Timeouts
- What changes when `CI` is set
- The environment of a test run
- Coverage
- Reporters
- Types in tests
- Exit codes
- Errors and fixes

## Discovery and filters

1. **Test files** match `*.test.*`, `*_test.*`, `*.spec.*` or `*_spec.*`
   with a JS or TS extension. Files in a `__tests__` folder without such a
   name are not found.
2. **Only `node_modules` and dot-folders are skipped.** Build output is
   not: a compiled `dist/x.test.js` runs a second time. Set `root = "src"`
   or `pathIgnorePatterns = ["dist/**"]`.
3. **A positional argument is a substring of the path, not a glob.**
   `bun test 'src/*.spec.ts'` matches nothing. Start an exact path with
   `./` (`bun test ./src/a.test.ts`); a folder path works too. Long lists
   go through `--files-from <file>`.
4. **`-t <regex>`** matches the describe names and the test name joined by
   spaces, although the output prints `outer > inner`. A pattern that
   matches no test exits 1.
5. No test file found exits 1; `--pass-with-no-tests` makes it 0.
6. `--changed[=<ref>]` runs only the files affected by changes in git.
   `--shard=i/n` splits files for several CI machines.

## Configuration

`bunfig.toml` `[test]` keys that work in 1.5:

| Key | Default | Note |
| --- | --- | --- |
| `root` | `"."` | One folder, not a list |
| `pathIgnorePatterns` | none | Globs; `--path-ignore-patterns` replaces it, no merge |
| `preload` | none | List of modules run before the tests |
| `environment` | `"node"` | `"happy-dom"` or `"jsdom"` ([test-doubles.md](test-doubles.md)) |
| `coverage`, `coverageThreshold`, `coverageReporter`, `coverageDir`, `coveragePathIgnorePatterns`, `coverageSkipTestFiles` | off | See Coverage |
| `retry`, `rerunEach`, `randomize`, `seed` | 0, 0, false | |
| `concurrentTestGlob` | none | Files whose tests run concurrently |
| `clearMocks`, `mockReset`, `restoreMocks` | false | Before each test |
| `onlyFailures` | false | |
| `smol` | false | |

1. **`timeout` and `isolate` are not keys.** `[test] timeout = 10000` is
   silently ignored and the default 5000 ms stays. Put `--timeout`,
   `--isolate` and `--parallel` in the `package.json` script.
2. A `--config=<file>` replaces `bunfig.toml`: repeat `preload`, `root` and
   ignore patterns in every alternative config.
3. `bun test` is always the built-in runner. When the project's `test`
   script narrows folders or runs another runner, call `bun run test`.

## Lifecycle hooks and preloads

1. Hooks: `beforeAll`, `beforeEach`, `afterEach`, `afterAll`,
   `aroundEach(runTest => ...)`, `onTestFinished`. A throwing `beforeAll`
   skips every test in its scope. Hooks declared in an imported helper
   module run for the importing file.
2. **There is no global setup file.** Global setup is `beforeAll` and
   `afterAll` in a preload. In a serial run they run once around the whole
   run; a preload `beforeEach` runs before every test of every file.
3. **Under `--isolate` and `--parallel` the preload runs once per file**,
   and so do its `beforeAll` and `afterAll`. An expensive setup there (a
   database container, a server) starts once per file. Guard it, or start
   it outside the test run.
4. A test or hook whose callback takes a parameter receives a `done`
   callback and hangs until it is called. Write async functions instead.

## Isolation and parallel runs

| Mode | Global object | Modules | Process |
| --- | --- | --- | --- |
| Default | Shared by all files | Shared | One |
| `--isolate` | Fresh per file | Fresh per file | One |
| `--isolate=modules` | Shared, changes undone | Fresh per file | One |
| `--parallel[=N]` | Fresh per file | Fresh per file | N workers (default: CPU cores) |

1. **By default all files share one global object and `process.env`.** A
   global or an env variable set in one file is visible in the next file.
   Use `--isolate` when tests change globals, `process.env`, timers or
   start servers; it also closes leaked servers, sockets, timers and
   subprocesses at the end of each file.
2. **`--parallel` implies `--isolate`.** Each worker sets
   `BUN_TEST_WORKER_ID` (1-based). Derive per-worker database names and
   ports from `process.env.BUN_TEST_WORKER_ID ?? "1"`.
3. Coverage, JUnit output and snapshot writes are merged across workers.
   A worker crash fails only that file.
4. `--isolate` costs a re-evaluation per file. Do not add it only to stop
   module mocks from leaking: in 1.5 they are already removed after each
   file ([test-doubles.md](test-doubles.md)).

## Concurrency, order and retries

1. Tests within a file run one after another by default.
   `test.concurrent`, `describe.concurrent`, `--concurrent` or
   `concurrentTestGlob` run them concurrently on one thread (useful for
   I/O), at most `--max-concurrency` (default 20) at a time. `test.serial`
   opts one test out.
2. `--randomize` shuffles and prints `--seed=<n>`; pass that seed to
   reproduce an order. Use it to find order dependencies.
3. `--retry=<n>` or `{ retry: n }` per test retries a failure. Module
   state is not reset between attempts. A pass on a later attempt is
   reported with its attempt number: treat it as a flaky test to fix, not
   as green.
4. `--rerun-each=<n>` runs each file n times, re-evaluating it; use it to
   prove a fix for a flaky test.
5. `--bail[=n]` stops after n failures.

## Timeouts

1. The default per-test timeout is **5000 ms**. Change it with
   `--timeout=<ms>`, per test with a number or `{ timeout }` as the third
   argument, or `jest.setTimeout`. `0` means none.
2. A timed-out test gets an exception it cannot catch, and processes it
   spawned are killed.
3. Loading a file has no timeout: a top-level `await` that never settles
   fails the file with "never finished loading".
4. Slow CI runners hit the default first. Raise it for the tests that need
   it, not globally.

## What changes when `CI` is set

`CI=true`, `CI=1` or `GITHUB_ACTIONS=true` change three things:

1. **A file containing `test.only` or `describe.only` fails** with
   `.only is disabled in CI environments`, and none of its tests run.
   Locally the same `.only` silently narrows that file only. A lint rule
   against focused tests catches it before CI (the topic `lint-format`).
2. **A new snapshot is not written and the test fails** with `Snapshot
   creation is disabled in CI environments unless --update-snapshots is
   used`. Commit every snapshot file before pushing.
3. In GitHub Actions the output gets groups and `::error` annotations.

Run `CI=true bun test` once before pushing.

## The environment of a test run

1. `NODE_ENV` is `test` unless the shell sets another value. A `NODE_ENV`
   inside `.env` does not change it.
2. `.env` and `.env.test` load; `.env.local` does not. Real secrets in
   `.env` reach the tests: keep them out of `.env` or blank them in a
   preload.
3. **The time zone is UTC** unless `TZ` is set. Code that formats local
   dates passes in tests and differs in production: run such tests also
   with an explicit `TZ`.
4. With `AGENT=1`, `CLAUDECODE=1` or `REPL_ID=1` set, passing tests are
   not printed, only failures and the summary. Unset the variable to see
   per-test lines.
5. `process.exit(0)` inside a test ends the whole serial run with exit 0
   and hides later failures. Never call `process.exit` in code a test
   reaches; return or throw instead.
6. An error thrown by a timer after its test ended is reported against
   the test that runs next. Clear timers in `afterEach`.

## Coverage

1. `--coverage` turns it on; `coverageReporter = ["text", "lcov"]` writes
   `coverage/lcov.info` too. Bun reports lines and functions only, no
   branches.
2. **`coverageThreshold` is a fraction checked per file**: `0.8`, or
   `{ lines = 0.8, functions = 0.8 }`. Singular keys (`line`) are ignored,
   a key you leave out keeps the default 0.9, and `statements` is not
   enforced.
3. **A missed threshold exits 1 with no message**, and the summary still
   says `0 fail`. When CI fails with all tests passing and coverage on,
   check the threshold.
4. The threshold is checked only when coverage is on.
5. Files never imported by a test are not in the report and do not lower
   the total. `coveragePathIgnorePatterns` removes files from the report
   and from the threshold. Test files are left out by default.
6. A partial run (one folder, `-t`) measured against the whole-suite
   threshold fails for arithmetic. Use a config without thresholds for
   partial runs.
7. **Coverage does not see a child process.** The signal handler of an
   entry file runs only when the file is the process, so the entry stays
   below any useful threshold however well it is tested.
   `templates/bun/bunfig.toml` leaves the entry out
   (`coveragePathIgnorePatterns = ["server.ts"]`), and
   `templates/bun/server.test.ts` runs it as a process instead. Leave out
   entry files and nothing else: a module below the threshold needs tests
   of its behaviour, not an ignore entry, and a test written only to move
   the number is not evidence
   ([../methodology/evidence-and-tests.md](../methodology/evidence-and-tests.md)).
8. The templates as copied meet `{ lines = 0.8, functions = 0.8 }` per
   file (Bun 1.5.0). Raise a key when every file is above the new value
   with tests of behaviour, never lower it to let a change through.

## Reporters

1. `--reporter=junit --reporter-outfile=report.xml` writes JUnit XML;
   the outfile is required. Retries appear as `flakyFailure` entries.
2. `--dots` for compact output, `--only-failures` to print only failures.

## Types in tests

1. `expectTypeOf` checks nothing at run time. `bun test --check` (or
   `bun run typecheck`) catches its errors.
2. `expect(x)` without a matcher passes silently; only a lint rule reports it.
3. An un-awaited `expect(promise).rejects...` still fails its test, but
   code after it does not wait. Always `await` it.

## Exit codes

0 means every test passed and nothing else went wrong. 1 means a failed
test, an unhandled error between tests, no test files, a `-t` pattern with
no match, `.only` under CI, a missed coverage threshold, or a type error
under `--check`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Tests run twice | Built `dist/*.test.js` discovered | `pathIgnorePatterns = ["dist/**"]` or `root` |
| `bun test 'src/*.ts'` finds nothing | Arguments are substrings | `bun test ./src` |
| Green locally, red in CI with `.only is disabled` | Focused test committed | Remove `.only`; lint for focused tests |
| Red in CI with `Snapshot creation is disabled` | Snapshot not committed | `bun test -u` on the whole file, commit |
| Red in CI with `0 fail` | Coverage threshold missed | Read the per-file table |
| Timeout setting in `bunfig.toml` ignored | Not a key | `--timeout` in the script |
| Second file sees state of the first | Shared global and `process.env` | `--isolate`, or reset in hooks |
| Global setup runs many times | Preload under `--isolate`/`--parallel` | Guard it or move it out |
| Dates differ from production | Tests run in UTC | Test with explicit `TZ` too |
| Run ends early with exit 0 | `process.exit` reached by a test | Remove the exit from that path |
| `-t "outer > inner"` matches nothing | Names are joined by spaces | `-t "outer inner"` |
