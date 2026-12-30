# Fixes, unused directives, warnings, output formats, exit codes

Read this before running Oxlint with a fix flag, when choosing how the
linter reports in a build, and when reading its exit code. Checked
against Oxlint 1.100.0.

## Contents

- The three kinds of fixes
- Which fixes change behaviour
- Running fixes on the files of a change
- Unused directives
- Denying warnings
- Output formats
- Exit codes

## The three kinds of fixes

| Flag | Applies | Behaviour |
| --- | --- | --- |
| `--fix` | Safe fixes | Kept |
| `--fix-suggestions` | Suggestions, and safe fixes only when `--fix` is also given | May change |
| `--fix-dangerously` | Dangerous fixes, suggestions and safe fixes | May break |

The kind of fix each rule offers is in `oxlint --rules -f json`, field
`fix`: values such as `fixable_fix`, `fixable_suggestion`,
`fixable_dangerous_fix`, their `conditional_` forms, `pending` (no fixer
yet) and `none`.

1. **An agent runs `--fix` only.** Safe fixes do not change what the code
   does, so they need no review beyond the diff.
2. **`--fix-suggestions` and `--fix-dangerously` are never run over a
   whole project.** Run one on a single named file, for a single rule
   (`-A all -D <rule>`; rules set in a matching `overrides` entry still
   run and fix), and read every changed line as if written by hand. In a gate script neither flag ever appears.
3. **Fixers leave layout to the formatter.** In 1.100.0 a removed
   statement left an empty indented line behind. Run Oxfmt after Oxlint
   fixes, never before.
4. Type-aware rules apply their fixes the same way when type-aware
   linting is on.

## Which fixes change behaviour

Examples seen in 1.100.0 on one file:

| Rule | Fault | `--fix` | `--fix-suggestions` | `--fix-dangerously` |
| --- | --- | --- | --- | --- |
| `eslint/no-debugger` | `debugger;` | nothing | removes it | removes it |
| `eslint/no-unused-vars` | `const unused = f();` | nothing | nothing | removes the declaration |

The dangerous fix of `no-unused-vars` deletes the declaration with its
initializer, and the initializer may be a call with an effect. That is
why the fix is dangerous and why an unused variable is fixed by reading
the code: remove it when the value is not needed, use it when it is.

## Running fixes on the files of a change

```bash
bunx oxlint --fix src/server/app.ts src/server/app.test.ts
bunx oxfmt src/server/app.ts src/server/app.test.ts
```

`scripts/lint-format/format-changed.ts --write` does both for the files
the change touched, and nothing else. See [discipline.md](discipline.md)
for why the whole tree is not fixed while other work is in progress.

## Unused directives

A directive that no longer silences anything is a lie about the code. It
also turns off the rule for whatever line moves under it later.

```json
{ "options": { "reportUnusedDisableDirectives": "error" } }
```

1. Set it in the root configuration (it is root only). The flags
   `--report-unused-disable-directives` (warning) and
   `--report-unused-disable-directives-severity error` do the same on the
   command line; only one of the two flags may be given.
2. In 1.100.0 it reports `oxlint-disable` and `eslint-disable` forms
   alike, and a directive for a rule that is not enabled counts as
   unused.
3. `options.respectEslintDisableDirectives` (root only, default `true`)
   decides whether `eslint-disable` comments still silence Oxlint. Set it
   to `false` once a migration from ESLint is finished, so old comments
   stop working. With `false` the unused-directive check skips them: find
   them with the suppression scan.

The rules of this topic forbid directives altogether; this option catches
the ones that are already in a codebase.

## Denying warnings

```json
{ "options": { "denyWarnings": true } }
```

1. With `denyWarnings`, a run with only warnings exits 1. It is the same
   as `--deny-warnings`.
2. `--quiet` hides warnings from the output. It does not make them
   pass: with `denyWarnings` the run still exits 1, now with nothing
   printed. Never put `--quiet` in a gate script.
3. `options.maxWarnings` and `--max-warnings <n>` fail the run when there
   are more than `n` warnings. A number above zero is a budget for
   ignored problems. Use `denyWarnings` instead.
4. Warnings should not exist in the first place: every rule and category
   of the configuration is `error` or `off`. `denyWarnings` is the net
   for the warning someone adds anyway.

## Output formats

`-f` or `--format` selects the output. All of these were run in 1.100.0.

| Format | Use |
| --- | --- |
| `default` | A person at a terminal |
| `agent` | A coding agent: one line per finding with rule, message and help |
| `unix` | One line per finding, for `grep` |
| `json` | A program reads it: `diagnostics` with `code`, `severity`, `filename`, `labels` (spans with line and column) |
| `github` | GitHub Actions annotations. Chosen by itself when Oxlint runs in GitHub Actions |
| `gitlab` | GitLab Code Quality report |
| `sarif` | SARIF 2.1.0 for code scanning tools |
| `junit` | JUnit XML for test report viewers |
| `checkstyle` | Checkstyle XML |
| `stylish` | ESLint-style grouped output |

1. Oxlint 1.100.0 switched to the `agent` format by itself when it found a
   coding agent in the environment variables. Pass `-f` explicitly when a
   program parses the output.
2. A build that keeps a report runs the linter once more for it:
   `bunx oxlint -f sarif > reports/oxlint.sarif` prints nothing for people. The exit code is the
   same in every format.
3. `--debug timings` prints the cost of each rule, with the `default`
   format.

## Exit codes

| Tool | 0 | 1 | 2 |
| --- | --- | --- | --- |
| Oxlint 1.100.0 | No error, and no warning when `denyWarnings` is set | Errors found, warnings with `denyWarnings`, a configuration error (unknown rule, bad JSON, missing backend), or no file left to lint | - |
| Oxfmt 0.85.0, `--check` and `--list-different` | All files formatted | Files differ, or an option on the command line that does not exist | No file matched (`Expected at least one target file`), or a file with a syntax error |

1. Oxlint uses exit 1 for findings and for a broken configuration alike.
   Read the output before deciding which it is.
2. Oxfmt exits 2 when every given path is missing or ignored. Pass
   `--no-error-on-unmatched-pattern` when the list of files comes from a
   program and may be empty, for example in a hook. A missing path in a
   list that also holds existing files is skipped without an error.
3. Oxlint exits 1 with `No files found to lint` when every given path is
   ignored. `--no-error-on-unmatched-pattern` makes that case exit 0.
