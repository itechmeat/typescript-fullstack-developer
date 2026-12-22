# Coverage

Read this when turning coverage on, setting or changing a threshold,
reading a coverage report, or when someone asks for more tests to raise
a number. Facts checked on Vitest 5.1.2 with `@vitest/coverage-v8` 5.1.2.

## Contents

- What coverage shows and what it does not
- Setup
- Which files count
- Thresholds
- Coverage with shards and projects
- Ignoring code
- Reading the report
- Errors and fixes

## What coverage shows and what it does not

Coverage shows which lines and branches **ran** during the tests. It does
not show that any of them were **checked**. A test that calls a function
and asserts nothing covers every line it ran.

1. **Use coverage to find code that no test reaches.** An uncovered branch
   is a question: is the behaviour unchecked, or is the code dead? Answer
   it with a test of the requirement or by deleting the code.
2. **Never write a test to raise the number.** A test added for coverage
   asserts what the code does, not what it must do; it adds cost and no
   evidence. Whether tests check behaviour is measured by a mutation
   sample (the topic `methodology`), not by coverage.
3. **A threshold is a floor that stops the number from falling**, set at
   the level the suite has reached. It is not a target.

## Setup

1. Default provider: **v8**, `bun add -d @vitest/coverage-v8`. It needs
   no instrumentation and works on Node and in Chromium browser mode
   (measured: the component of the template project was covered from its
   browser test).
2. Use **istanbul** (`@vitest/coverage-istanbul`) only for tests that run
   in Firefox or WebKit, where v8 coverage does not exist. Since 5.1 it
   instruments with Oxc, 5 to 10 times faster than before.
3. Turn coverage on per run, `vitest run --coverage`, not with
   `coverage.enabled: true`: the edit-and-run loop does not need it.
4. `coverage.reportOnFailure` is `false` by default: a run with a failing
   test writes no coverage report.

## Which files count

1. **Without `coverage.include`, only files a test imported appear in the
   report.** A module with no test is missing from the total, and the
   number looks better than it is. Always set `include` to the source
   files: `include: ["src/**/*.{ts,tsx}"]`.
2. **Since 5.0 `include` and `exclude` match paths relative to the project
   root**, without the old "contains" matching. A pattern without a
   wildcard is a folder: `"src"` means `src/**`. Check the file list after
   an upgrade from 4.x.
3. Exclude test files, type tests, stories and generated files; keep
   everything that ships.
4. Coverage options are root-only: a `coverage` block inside a project is
   not applied.

## Thresholds

```ts
coverage: {
  include: ["src/**/*.{ts,tsx}"],
  thresholds: { lines: 80, branches: 75 },
}
```

1. **Values are percentages from 0 to 100.** (Bun's runner uses fractions
   from 0 to 1; do not carry a `0.8` over.)
2. A missed threshold prints `ERROR: Coverage for branches (50%) does not
   meet global threshold (75%)` and the run exits 1, also when every test
   passed.
3. Thresholds are checked over all files together. `perFile: true` checks
   each file; a glob key (`"src/domain/**": { branches: 90 }`) sets its own
   numbers for part of the tree. Since 5.0 a glob key does not inherit the
   top-level `perFile`; set `perFile` on the glob when it needs it.
4. **Choose `lines` and `branches`.** Branches catch the untested `else`;
   functions and statements add little beside them.
5. `thresholds.autoUpdate: true` raises the numbers in the config when the
   suite exceeds them. Keep it off: the config should change in a reviewed
   change, not as a side effect of a run.
6. **Lowering a threshold is weakening a check.** It needs the owner of
   the contract (the topic `formal-verification`). Deleting dead code
   raises coverage honestly; excluding a file to pass does not.

## Coverage with shards and projects

1. **A shard sees only its part of the files, so its coverage is partial
   and fails the thresholds.** Measured: each of two shards exited 1 on
   the branch threshold while the merged result passed. Disable
   thresholds in shard runs and check them in the merge job:
   `templates/vitest/vitest.config.ts` sets `thresholds` to `{}` when the
   command line has `--shard`.
2. Each shard runs with `--coverage --reporter=blob`; the merge job runs
   `vitest --merge-reports --coverage`, which writes one report and
   applies the thresholds once (measured: it failed the merged run when
   a test was removed, and passed otherwise).
3. All projects of a run write one coverage report.
4. `--changed` limits the report to the files related to the change.
5. Code started in a child process or a worker thread is covered only
   with `coverage.autoAttachSubprocess: true` (v8, since 5.0).

## Ignoring code

1. Ignore only code that cannot run in a test and is checked elsewhere:
   a branch for another platform, a defensive `throw` the types make
   unreachable. Write the reason in the hint.
2. v8 hints, each measured in 5.1.2 with Vite 8: `/* v8 ignore next */`
   before a statement, `/* v8 ignore if */` before an `if`, and
   `/* v8 ignore start */` ... `/* v8 ignore stop */` around a block. They
   worked with and without the `-- @preserve` suffix that older guides
   require.
3. `coverage.ignoreNode` (5.1, v8) ignores generated code by its syntax
   node, for code a compiler adds that cannot carry a hint.
4. An ignore hint is a claim nobody re-checks. Prefer deleting the code
   or testing it.

## Reading the report

1. The default reporters are `text`, `html`, `clover` and `json`. The
   template uses `text` and `lcov` (for CI services and editors).
2. When Vitest detects a coding agent, the `text` reporter hides files
   at 100% and a `text-summary` is added, to save output.
3. Read the uncovered line numbers of the files the change touched, not
   the total. A total that rose while the changed file stayed uncovered
   says nothing about the change.
4. Files land in `coverage/` (`coverage.reportsDirectory`); keep it out of
   git.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| CI red, all tests passed | Threshold missed | Read the `ERROR: Coverage for ...` line |
| Every shard fails coverage | Thresholds checked on partial coverage | No thresholds in shards; check on merge |
| Coverage 100% but a module has no test | `coverage.include` not set | Set `include` to the source files |
| Files disappeared from the report after upgrading to 5 | Stricter matching of `include` and `exclude` | Rewrite the patterns relative to the root |
| No coverage report after a red run | `reportOnFailure` is `false` | Fix the test, or set it for that run |
| A threshold of `0.8` passes everything | Percent scale, not fraction | `80` |
| Vitest asks to install a package | Provider missing | `bun add -d @vitest/coverage-v8` |
