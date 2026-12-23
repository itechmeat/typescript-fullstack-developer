# `bun test` in CI: coverage, reporters, exit codes

Read this when a test passes locally and fails in CI, and when setting up
coverage or reports. Facts checked on Bun 1.5.0.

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

## Coverage

1. `--coverage` turns it on; `coverageReporter = ["text", "lcov"]` writes
   `coverage/lcov.info` too. Bun reports lines and functions only, no
   branches.
2. **`coverageThreshold` is a fraction checked per file**: `0.8`, or
   `{ lines = 0.8, functions = 0.8 }`. Singular keys (`line`) are ignored,
   and a table with no valid key turns the check off: the run exits 0 at any
   coverage. With one valid key the other keeps the default 0.9.
   `statements` is not enforced.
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
   (`coveragePathIgnorePatterns = ["**/server.ts"]`), and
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

## Exit codes

0 means every test passed and nothing else went wrong. 1 means a failed
test, an unhandled error between tests, no test files, a `-t` pattern with
no match, `.only` under CI, a missed coverage threshold, or a type error
under `--check`.
