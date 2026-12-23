# CI, reporters, sharding and flaky tests

Read this when writing or changing the CI job of a Vitest suite, choosing
reporters, splitting a run across machines, or when a test fails only
sometimes. Facts checked on Vitest 5.1.2.

## Contents

- The CI job
- What changes when CI is set
- Reporters
- Sharding
- The verdict
- Flaky tests: the rule
- Finding the cause
- Retries
- Errors and fixes

## The CI job

`templates/vitest/ci.yml` is the default for GitHub Actions:

1. **Bun installs with a frozen lockfile (`bun ci`), Node runs Vitest.**
   Pin the Node version (22.12 or newer, an even major) in the workflow.
2. **Install the browser the installed Playwright expects**, after the
   packages: `bunx playwright install --with-deps --only-shell chromium`.
   Cache `~/.cache/ms-playwright` keyed by the lockfile.
3. **Run `bun run test`**, the same script developers run, with the
   reporter and coverage flags the job needs.
4. Upload `.vitest/attachments/` (traces, failure screenshots) as an
   artifact when the job fails; the trace of a failed browser test
   is the fastest way to read the failure.
5. Type checking (`bun run typecheck`), lint and format are separate steps of
   the same pipeline (the topics `typescript` and `lint-format`).

## What changes when CI is set

With `CI` set (GitHub Actions sets `CI=true`):

1. Watch mode is off; `vitest` behaves like `vitest run`.
2. **A committed `.only` fails its file** (`allowOnly` is
   `!process.env.CI`).
3. **Snapshots are not written**: a missing, mismatched or obsolete
   snapshot fails ([snapshots.md](snapshots.md)).
4. `browser.headless` defaults to `true`.
5. With `GITHUB_ACTIONS=true`, the `github-actions` reporter is added to
   the defaults and writes annotations on the failing lines.

Run `CI=true bun run test` once before pushing to see these locally.

## Reporters

| Reporter | Output | Use |
| --- | --- | --- |
| `default` | Terminal | People; summary and failures |
| `minimal` (alias `agent`) | Terminal, failures only | Chosen automatically when Vitest detects a coding agent |
| `verbose`, `tree`, `dot` | Terminal | More or less detail |
| `junit` | `.vitest/junit/output.xml` | CI test tabs |
| `json` | `.vitest/json/output.json` | Scripts; `scripts/vitest/report-summary.ts` reads it |
| `html` | `.vitest/index.html` | A browsable report with traces; needs `@vitest/ui` |
| `blob` | `.vitest/blob/` | Shards, merged later |
| `github-actions` | Annotations | Added in GitHub Actions automatically |
| `hanging-process` | Terminal | Finding what keeps the process alive |

1. **Since 5.0 `json` and `junit` write to files under `.vitest/`, not to
   stdout.** A pipeline like `vitest --reporter=json | jq` gets nothing;
   read the file, or set `reporters: [["json", { stdout: true }]]`.
2. **A configured `reporters` list replaces the defaults**, including the
   automatic `github-actions` and agent reporters. Keep them with
   `reporters: [...configDefaults.reporters, "junit"]`. `--reporter` flags
   replace them too: add `--reporter=github-actions`, as the template does.
3. `--outputFile.junit=path` sends one reporter's output elsewhere.
4. The `html` reporter fails at startup without `@vitest/ui` ("Cannot find
   dependency '@vitest/ui'"). The browser provider installs it; otherwise
   add it. `["html", { singleFile: true }]` (5.0) writes one portable file.

## Sharding

1. **`--shard=i/n` splits test files, not tests.** A file with one slow
   test is still one unit; split slow files when shards are uneven.
2. **Each shard writes a blob report**: `vitest run --reporter=blob
   --shard=1/3`. Without an output file the name includes the shard
   (`blob-1-3.json`) under `.vitest/blob/`.
3. **One job merges them**: download every blob into `.vitest/blob/` and
   run `vitest --merge-reports` with the reporters you need, plus
   `--coverage` to merge coverage. Measured: two shards merged into one
   result of 12 tests and one coverage report. **A missing blob is not
   noticed**: the merge is green without the tests of a shard that died, so
   the job also fails when a shard job did not succeed.
4. **Check thresholds in the merge, not in the shards.** Vitest applies
   them to the partial coverage of each shard and fails it, so the template
   config empties them under `--shard` ([coverage.md](coverage.md)).
5. **More shards than test files fail**: every shard exits 1 with
   "--shard <count> must be a smaller than count of test files". Keep `n`
   well below the number of files.
6. The same shard run on several systems needs `VITEST_BLOB_LABEL` per
   system, so the merged report keeps them apart.
7. `--shard` cannot be combined with watch mode.

## The verdict

1. **The exit code of the Vitest process is the verdict.** Measured: a
   run whose tests all passed but which had an unhandled rejection exited
   1, while its JSON report said `"success": true`. A report is for
   reading; the exit code gates the merge.
2. An unhandled error or rejection fails the run even when it is not
   attributed to a test. Read the "Unhandled Errors" section of the
   output; the usual cause is a promise started without `await`.
3. `bun <skill>/scripts/vitest/report-summary.ts` lists failed tests,
   files that failed outside a test, tests that passed only after a
   retry, and the slowest tests.

## Flaky tests: the rule

A flaky test gives different results for the same code. It is a defect,
either in the test (shared state, real time, order, a race in the test)
or in the code (a real race that users will hit).

1. **Never add `retry` to the config.** A global retry makes every flaky
   test pass on the second try; the defect stays, and the suite teaches
   everyone to ignore red. `scripts/vitest/vitest-audit.ts` reports it.
2. **Never fix a flaky test by raising a timeout or adding a sleep**
   without knowing what it waits for.
3. **Find the cause before changing the test**; then fix the cause.
4. Skipping a flaky test is weakening a check: it needs the owner of the
   contract, a reason and an issue (the topic `formal-verification`).

## Finding the cause

1. **Reproduce**: `vitest run <file> --repeats=50` (5.0) runs each test 50
   more times regardless of the result. A test that fails once in 50 stays
   green in about one such run in three; use `--repeats=150` before calling
   it stable.
2. **Order**: `--sequence.shuffle`, then fix the seed it prints to
   reproduce. A failure that depends on order is shared state
   ([isolation-and-speed.md](isolation-and-speed.md)).
3. **Time**: real timers, `Date.now()`, time zones, a deadline that a slow
   machine misses. Use fake time and a fixed zone
   ([test-doubles.md](test-doubles.md)).
4. **Waiting**: since 5.1, `experimental.traceTimeline: true` prints the
   steps a failed test waited on (`expect.poll`, `vi.waitFor`,
   `vi.waitUntil`) and how long each took. In browser mode the trace of
   the failure shows each step with a DOM snapshot.
5. **Leaks**: `--detectAsyncLeaks` lists timers and handles left open by
   a file.
6. **Load**: run with fewer workers (`--maxWorkers=1`). A test that fails
   only under load has a race or a timing assumption.

## Retries

When a test depends on something outside the project that fails now and
then (a sandbox of an outside service), and the owner accepted that:

```ts
test("charges the card in the sandbox", { retry: { count: 2, delay: 500, condition: /ECONNRESET/ } }, async () => {
  // ...
});
```

1. Retry one named test, never a file or the config.
2. Give a `condition` (since 4.1): retry only on the known outside error,
   so an assertion failure is never retried away. A function condition
   works only in the test file, not in the config.
3. A pass after a retry is still reported: the default reporter lists the
   attempts, and the JSON report keeps the failure messages of the failed
   attempts (`report-summary.ts` lists such tests as flaky).

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `vitest --reporter=json \| jq` reads nothing | JSON goes to a file since 5.0 | Read `.vitest/json/output.json`, or `stdout: true` |
| GitHub annotations missing | `reporters` or `--reporter` replaced the defaults | Add `...configDefaults.reporters`, or `--reporter=github-actions` |
| `Cannot find dependency '@vitest/ui'` | `html` reporter without the package | `bun add -d @vitest/ui` |
| `--shard <count> must be a smaller than count of test files` | More shards than files | Fewer shards |
| Merge job finds no blobs | Artifacts not downloaded into `.vitest/blob/` | Download with `merge-multiple: true` to that path |
| Green report, red job | Unhandled error; the exit code counts | Read "Unhandled Errors" |
| Test fails one run in twenty | Flaky | `--repeats`, shuffle, trace timeline; fix the cause |
| `Executable doesn't exist` in CI | Browser not installed for this Playwright | Install step after `bun ci` |
