# Snapshots

Read this before writing `toMatchSnapshot`, `toMatchInlineSnapshot`,
`toMatchFileSnapshot` or a screenshot assertion, when a snapshot fails,
and when reviewing a change that updates snapshots. Facts checked on
Vitest 5.1.2.

## Contents

- What a snapshot proves
- When a snapshot is a mistake
- When a snapshot is the right tool
- The three kinds
- Updating
- CI behaviour
- Accessibility and visual snapshots
- Errors and fixes

## What a snapshot proves

A snapshot proves that the output did not change since someone accepted
it. It does not prove that the output was ever right. The expected value
is whatever the code produced on the first run, written down without a
person deciding it. That makes a snapshot the weakest kind of example
test: it can be wrong from the start, and it fails on every change,
wanted or not.

## When a snapshot is a mistake

1. **The output is large**: a rendered component, a whole API response,
   a page of HTML. Nobody reads a 200-line diff; it is accepted with `u`,
   and the regression becomes the expected value.
   `scripts/vitest/test-smells.ts` reports snapshots of markup and snap
   files above 300 lines.
2. **The statement is narrower than the output.** "The total includes
   tax" is one field: assert that field with `toBe`. A snapshot of the
   whole cart fails when an unrelated field is added.
3. **The output contains values that change**: ids, dates, random tokens,
   absolute paths, ordering of keys from a map. Either fix them (fake time,
   seeded randomness) or use property matchers:
   `toMatchSnapshot({ id: expect.any(String) })`.
4. **The code was written to produce whatever the snapshot shows.** A
   snapshot taken from new code before anyone checked it against the
   requirement only records the code's bugs.
5. **It replaces a law or a pair.** A parser checked by fifty snapshots
   of inputs is better checked by a round-trip law and the pairs the
   specification names (the topic `formal-verification`).

## When a snapshot is the right tool

1. **A small, stable, reviewed output** whose exact text is the contract:
   a CLI help text, an error message, a generated SQL statement, a
   serialised format other systems read.
2. **Characterising legacy code before a refactoring**: record what it
   does now, refactor, see nothing changed, then replace the snapshots
   with real assertions or delete them.
3. **An accessibility tree of a small component** in browser mode (ARIA
   snapshot), where the roles and names are the contract.

Prefer `toMatchInlineSnapshot` for these: the expected value sits in the
test, next to the case, and the review sees it.

## The three kinds

| Kind | Stored | Use for |
| --- | --- | --- |
| `toMatchInlineSnapshot()` | In the test file, written by Vitest on the first run | Short values, the default |
| `toMatchSnapshot()` | `__snapshots__/<file>.snap` | Medium values that would clutter the test |
| `await toMatchFileSnapshot("./x.out.html")` | A file of your choosing, with a real extension | Generated files read by people or tools |

1. `toMatchFileSnapshot` is asynchronous: since 5.0 a missing `await`
   fails the test.
2. Do not point `toMatchFileSnapshot` at a path under `__snapshots__/`;
   that folder belongs to `toMatchSnapshot`.
3. A snapshot inside `test.concurrent` must use the `expect` of the test
   context, or it is attributed to the wrong test.
4. Values are printed with `pretty-format` since 5.0. Plain objects and
   arrays print without `Object` and `Array` (`printBasicPrototype` is
   `false`), an instance keeps its class name, and dates are ISO strings.
5. Snapshot files and inline snapshots are committed and reviewed with
   the code.

## Updating

1. **`vitest run -u` rewrites every mismatched snapshot and deletes the
   obsolete ones** (entries no test produces any more). Measured: after
   removing a test, `-u` reported `1 removed`.
2. **`--update=new`** writes only missing snapshots and never changes an
   existing one. It is also what a local run does by default.
3. Unlike Bun's runner, `-u` together with `-t` keeps the entries of the
   tests that did not run (measured in 5.1.2).
4. In watch mode, `u` accepts all failed snapshots; since 5.1, `i` shows
   them one at a time to accept (`a`) or reject (`r`). Prefer `i`.
5. **Read every diff before accepting it.** An update is a change of the
   expected value; the review of the change reviews the diff of the
   snapshot like code. Never put `-u` in a script (the audit script
   reports it).

## CI behaviour

With `CI` set, `update` behaves as `none`, unless the config sets it (never
set `update: true` there: it rewrites snapshots in CI too):

1. A missing snapshot fails the test (it is not written). Measured: the
   first run of a new snapshot under `CI=true` failed with "mismatched".
2. An obsolete snapshot fails the run: `Obsolete snapshots found when no
   snapshot update is expected`, exit 1. Locally the same run only reports
   `1 obsolete` and exits 0.
3. So: run the tests locally, commit the new snapshot files, and remove
   obsolete entries with `-u` before pushing.

## Accessibility and visual snapshots

1. **ARIA snapshots** (experimental since 4.1.4, browser mode):
   `await expect.element(locator).toMatchAriaInlineSnapshot(...)` records
   roles, names and structure. They survive class and markup changes that
   keep the accessible result, and fail when a label or a role is lost.
2. **Screenshots**: `await expect(locator).toMatchScreenshot("name")`
   compares pixels with a stored image under `__screenshots__/`. Fonts,
   the operating system and the browser version change pixels, so
   reference images are made and compared on one controlled image (the CI
   container), never on a developer machine. Keep visual tests in their
   own project, capture single components, disable animations.
3. A screenshot test is not a behaviour test. It shows that something
   looks different, not that something works.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| CI fails with `Snapshot ... mismatched` on a new test | Snapshot not committed; CI does not write | Run locally, commit the `.snap` or inline value |
| CI fails with `Obsolete snapshots found` | A test was removed or renamed | `vitest run -u` locally, review, commit |
| Snapshot fails on every run | Changing value: id, date, random, path | Fake time, seeded randomness, property matchers |
| A large diff accepted, then a bug found | Snapshot of a large output | Replace with assertions on the fields the requirement names |
| Snapshot attributed to the wrong test | Global `expect` in a concurrent test | Use the `expect` of the test context |
| Test fails with `... was not awaited` | `toMatchFileSnapshot` without `await` (an error since 5.0) | `await` it |
