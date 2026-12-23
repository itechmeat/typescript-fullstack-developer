# Vitest: overview and workflow

Read this file first for any work that writes, runs, configures or
reviews tests with Vitest. It gives the rules that always hold and says
which other file of the folder a task needs.

Every fact in this folder was checked against Vitest 5.1.2 (the newest
release on 2026-12-21) with Vite 8.4.5, Playwright 1.66.1,
`vitest-browser-react` 2.3.0, React 19.3, TypeScript 7.1.2, Node 26.15.1 and
Bun 1.5.0. Vitest 5 needs Node 22.12 or newer and Vite 6.4 or newer. A
fact that changed in 5.0 or 5.1 says so. When the project pins an older
Vitest, check a fact before relying on it: `bunx vitest --version`, then
the migration guide of that major.

## Contents

- When this topic applies
- Vitest or the Bun test runner
- Rules that always apply
- The workflow
- Vocabulary
- Which file to read
- Tools of this topic
- Limits to state honestly

## When this topic applies

1. The project has `vitest` in its dependencies, a `vitest.config.*`, or a
   `test` block in `vite.config.*`.
2. The task writes, runs, debugs, speeds up or reviews such tests, sets up
   component tests in a browser, coverage, or a CI job for them.
3. The task decides between Vitest and the Bun test runner for a project.

How Bun's own runner works is the topic `bun`. What a requirement needs as
evidence (types, a law, a model) is the topics `formal-verification` and
`methodology`. This folder covers Vitest only.

## Vitest or the Bun test runner

One runner per package. Decide once, write it in the project's
instructions, and do not mix them in one package.

| The package | Runner | Why |
| --- | --- | --- |
| Front-end code built with Vite: React components, CSS Modules, `import.meta.env`, Vite plugins and aliases | Vitest | It runs the tests through the same Vite pipeline as the app, and only it has a real-browser mode for components |
| A component library or design system | Vitest | Browser mode, real CSS and accessibility tree |
| Server code on Bun that uses `Bun.*` or `bun:*` APIs (`Bun.serve`, `bun:sqlite`) | Bun | Vitest runs on Node, where those imports do not exist |
| A plain TypeScript library with no DOM and no Bun API | Bun | Faster start, no extra packages; switch only for a named need below |

Switch a package from Bun to Vitest when it needs one of: tests in a real
browser, fixtures with scopes (`test.extend`), several environments in
one run (projects), or the Vite transform pipeline. In a monorepo the
answer is per package: the web app on Vitest, the API on Bun.

## Rules that always apply

1. **`bun run test`, never `bun test`.** `bun test` always starts Bun's
   runner. It maps `vitest` imports onto itself, so most Vitest files run
   and pass there under other rules, and the browser files fail. Preload
   `templates/vitest/bun-test-guard.ts` so that `bun test` stops with a
   message. See [setup-and-config.md](setup-and-config.md).
2. **Vitest runs on Node.** Bun installs the packages; the `vitest`
   program runs on Node 22.12 or newer, which is what `bun run test`
   starts. `bunx --bun vitest` forces Bun as the runtime; Vitest's
   `engines` field names Node only, and its documentation says v8
   coverage does not work on Bun.
3. **Each test leaves nothing behind.** Set `restoreMocks`, `unstubEnvs`
   and `unstubGlobals` to `true`; turn fake timers off in `afterEach`. In
   5.1 a spy, a stubbed variable, a stubbed global and fake timers all
   survive into the next test of the file unless undone. See
   [test-doubles.md](test-doubles.md).
4. **Every asynchronous assertion is awaited.** Since 5.0 an un-awaited
   `resolves`, `rejects` or `toMatchFileSnapshot` fails the test. Await
   `expect.poll` and `expect.element` too.
5. **`vi.mock` is written at the top level, with `import()` as the path.**
   It is hoisted above the imports; a nested call is an error since 5.0. A
   string path that no longer matches a file mocks nothing and says
   nothing; `vi.mock(import("./x.ts"))` is checked by the compiler. See
   [module-mocks.md](module-mocks.md).
6. **Fewer tests, each one able to fail.** Write an example test only for
   what types, a law or a model leave uncovered, see a new test fail before
   trusting it, and delete tests that restate other evidence. See
   [suite-size.md](suite-size.md).
7. **A flaky test is a defect, not a retry candidate.** No `retry` in the
   config. Find the cause with `--repeats` and the trace. See
   [ci-and-flaky.md](ci-and-flaky.md).
8. **Components are tested in a real browser.** Browser mode with
   Playwright and Chromium, not jsdom or happy-dom. See
   [browser-mode.md](browser-mode.md).
9. **The config and the tests are type checked.** Vitest 5.1 silently
   ignores several removed options (`environmentMatchGlobs`, `minWorkers`,
   `coverage.all`); only the compiler refuses them. Keep `vitest.config.ts`
   and every test file inside the `include` of a tsconfig that
   `bun run typecheck` checks. See [setup-and-config.md](setup-and-config.md).
10. **The exit code is the verdict.** A run with an unhandled error exits
    1 even when every test passed, and its JSON report says `success:
    true`. Read the terminal or the exit code, not only the report.

## The workflow

```
- [ ] 1. Read the requirement and its evidence plan (topic methodology); list what is left for example tests
- [ ] 2. Write the test; run it: bun run test <file> ; see it fail for the right reason
- [ ] 3. Write the code until it passes
- [ ] 4. Seed a fault (flip a comparison, revert the fix) and see the test catch it
- [ ] 5. While working: bun run test --since-last-run (only what the edits affect)
- [ ] 6. Before done: bun run test (whole suite), bun run typecheck (type tests included)
- [ ] 7. bun <skill>/scripts/vitest/test-smells.ts <changed test files>; answer every error
- [ ] 8. Report the tests added and deleted, and what each new test protects
```

## Vocabulary

- **Project**: one entry of `test.projects`, with its own environment,
  include pattern or browser. Not a repository.
- **Fixture**: a value a test receives from `test.extend`, set up only
  when the test asks for it and cleaned up after its scope.
- **Spy**: a function that records its calls. `vi.fn()` makes a new one,
  `vi.spyOn()` wraps an existing method.
- **Module mock**: a replacement of a whole module for one test file,
  declared with `vi.mock`.
- **Restore**: putting the original back after a spy or a stub. **Clear**:
  forgetting the recorded calls. **Reset**: clear plus going back to the
  implementation the spy was created with.
- **Browser mode**: tests that run inside a real browser driven by a
  provider (Playwright), instead of Node.
- **Type test**: a check made by the compiler, not at run time, usually in
  a `*.test-d.ts` file.
- **Flaky**: a test that gives different results for the same code.
- **Shard**: a part of the test files run on its own machine or process.

## Which file to read

| Task | File |
| --- | --- |
| Install, config file, projects, environments, setup files, time zone | [setup-and-config.md](setup-and-config.md) |
| Run a subset, the CLI, filters by file, name, project, tag or change | [running-and-filtering.md](running-and-filtering.md) |
| Hooks, shared setup, `test.extend` fixtures, global setup | [fixtures-and-hooks.md](fixtures-and-hooks.md) |
| `vi.fn`, `vi.spyOn`, `vi.when`, stubs of env and globals, restoring them, fake timers and dates | [test-doubles.md](test-doubles.md) |
| `vi.mock`, hoisting, partial mocks, `__mocks__`, when not to mock a module | [module-mocks.md](module-mocks.md) |
| Snapshots, inline and file snapshots, when a snapshot is a mistake | [snapshots.md](snapshots.md) |
| Component tests in a real browser, locators, user events, traces | [browser-mode.md](browser-mode.md) |
| `expectTypeOf`, `assertType`, the typecheck mode | [type-tests.md](type-tests.md) |
| Coverage, thresholds, what coverage does not prove | [coverage.md](coverage.md) |
| Pools, isolation, parallel files, concurrent tests, a slow suite | [isolation-and-speed.md](isolation-and-speed.md) |
| CI runs, reporters, sharding, retries, finding a flaky test | [ci-and-flaky.md](ci-and-flaky.md) |
| How many tests to write, which to delete, what a good suite looks like | [suite-size.md](suite-size.md) |
| Redundant, tautological and implementation-coupled tests, and how to find them | [tests-to-remove.md](tests-to-remove.md) |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). The code
templates are one working project: copied into the Vite project of the
topic `vite` (tests in `src/`, `fixtures.ts` and its test in `src/test/`),
they pass `bun run typecheck` with the three tsconfig programs of
`templates/vite/` and `bun run test` (21 tests with the Vite templates,
2 of them in Chromium) with the packages named in the config template.

| Template | For |
| --- | --- |
| `templates/vitest/vitest.config.ts` | Two projects (Node and Chromium), restore and stub settings, fixed time zone, coverage with a floor |
| `templates/vitest/package-scripts.json` | The `test` scripts to merge into `package.json` |
| `templates/vitest/bun-test-guard.ts` | A preload that stops `bun test` in a Vitest project |
| `templates/vitest/fixtures.ts`, `templates/vitest/fixtures.test.ts` | Fixtures with `test.extend`: a temporary folder, a fake clock, the subject |
| `templates/vitest/subject-signup.ts`, `templates/vitest/subject-mailer.ts`, `templates/vitest/module-mock.test.ts` | Replacing one export of an imported module, typed and hoisted correctly |
| `templates/vitest/subject-mailer.test.ts` | Testing code at the network border with `vi.stubGlobal("fetch")` |
| `templates/vitest/fake-time.test.ts` | Retries with back-off and date formatting under fake timers |
| `templates/vitest/SubjectToggle.tsx`, `templates/vitest/subject-toggle.module.css`, `templates/vitest/SubjectToggle.browser.test.tsx` | A Base UI component with a CSS Module, tested in Chromium |
| `templates/vitest/types.test-d.ts` | Type tests of a generic API with negative cases |
| `templates/vitest/ci.yml` | GitHub Actions: Bun installs, Node runs, three shards, one merged report and coverage |

Scripts (run with `bun <skill>/scripts/vitest/<name>.ts`; each prints its
usage with `--help`; exit 2 means an input error):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/vitest/vitest-audit.ts` | Checks packages, scripts, config, `.gitignore` and imports against this topic and the options Vitest 5.1 no longer honours | 0 no error, 1 errors (or any finding with `--strict`) |
| `scripts/vitest/test-smells.ts` | Finds test code that passes when it should fail or leaks into the next test: `.only`, `done`, nested `vi.mock`, un-awaited assertions, real sleeps, unrestored timers | 0 no error, 1 errors (or any finding with `--strict`) |
| `scripts/vitest/report-summary.ts` | Reads a JSON report and lists failed, flaky, broken, slow and skipped tests | 0 clean, 1 failed or flaky |

Asset: `assets/vitest/audit-rules.json` is the list of removed and
renamed options and entry points that `vitest-audit.ts` reads.

## Limits to state honestly

1. The facts hold for the versions above on Linux with Chromium. Firefox
   and WebKit in browser mode, Windows and macOS were not run.
2. The typecheck mode and `--since-last-run` are marked experimental in
   5.1; their behaviour may change in a minor release.
3. The scripts read text with patterns. They find likely breaks, not all
   of them; a finding is a question to answer, not a verdict.
