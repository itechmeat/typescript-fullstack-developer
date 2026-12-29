# Lint and format: overview and workflow

Read this file first for any work in this topic. It says when the topic
applies, what always holds, and which other file of the folder to read.

## Which file to read

| Read | When |
| --- | --- |
| [setup.md](setup.md) | Installing, configuration files, the `package.json` scripts, the default for an application and for a library, monorepos and nested configuration |
| [linter-config.md](linter-config.md) | Categories and severities, plugins, rule options, overrides per file kind, ignore patterns |
| [type-aware.md](type-aware.md) | Rules that need types, the backend, what TypeScript 7 requires, type errors in the lint run, speed of the type-aware run |
| [fixes-and-reports.md](fixes-and-reports.md) | Automatic fixes and which are unsafe, unused directives, denying warnings, output formats for a build, exit codes |
| [formatter.md](formatter.md) | Oxfmt options and defaults, ignore files, check and write mode, import and `package.json` sorting, other languages, editor integration |
| [discipline.md](discipline.md) | Turning a rule off, adopting a rule with many findings, what never to do for a green run, formatting only the files of the change |
| [gate.md](gate.md) | The order of the checks, Git hooks, CI, speed |
| [migration.md](migration.md) | Moving from ESLint, Prettier or Biome |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

They are written for Oxlint and Oxfmt, the default. A project whose developers chose
ESLint, Prettier or Biome keeps it: the rules hold there too, with its own tools and commands, and
[migration.md](migration.md) is only for a move that somebody asked for.

1. **The tools own the text.** Code is formatted by Oxfmt and checked by
   Oxlint, never by hand and never by a second formatter on the same
   files. A diff full of hand-made spacing changes is noise in review.
2. **A gate is an error or it is off.** No rule or category is set to
   `warn` in a gate, and `options.denyWarnings` is `true`. A warning that
   does not fail the run is read by nobody and grows without limit. See
   [discipline.md](discipline.md).
3. **A rule is turned off only in the configuration, with a reason.** The
   reason is a comment next to the entry. Inline `oxlint-disable`,
   `eslint-disable`, `oxfmt-ignore` and `prettier-ignore` comments are not
   used. A comment in the code hides the decision from the person who owns
   the configuration.
4. **Green is earned, not configured.** To get a green run an agent fixes
   the code. It never lowers a severity, adds an ignore pattern, adds a
   directive, drops a flag from a script or skips a hook. The full list is
   in [discipline.md](discipline.md).
5. **The same commands everywhere.** The developer and CI run the same
   `package.json` scripts, and the Git hook the same tools on the staged files. A check that exists only in CI
   fails late. A check that exists only locally is not a gate.
6. **Type-aware linting is on.** The rules that find unhandled promises
   and unsafe `any` flows need types. Without them the linter misses the
   bugs that cost the most. See [type-aware.md](type-aware.md).
7. **Only the files of the change.** While other work is in progress in
   the same working tree, format and fix only the files the task changed.
   Formatting the whole tree rewrites other people's files. See
   [discipline.md](discipline.md).

## The tools and the versions this topic was checked against

| Tool | Package | Version | Role |
| --- | --- | --- | --- |
| Oxlint | `oxlint` | 1.100.0 | The linter |
| Oxfmt | `oxfmt` | 0.85.0 | The formatter |
| Type-aware backend | `oxlint-tsgolint` | 7.1.2000 | Runs the rules that need types (TypeScript 7.1 port) |
| Type-aware backend, alternative | `tsrs` | 7.1.0 | Faster backend, a Rust port of TypeScript 7.1 |
| Git hooks | `lefthook` | 2.3.3 | Runs the cheap checks before a commit |
| Runtime | Bun | 1.5.0 | Runs the scripts and the tests |
| Compiler | `typescript` | 7.1.2 | The compiler of the editor; the gate type checks with `bun run typecheck` |

Every command, option and default in this folder was run against these
versions. Oxlint adds rules in minor releases and the docs say that new
findings after an upgrade are not a breaking change. Pin exact versions
and upgrade on purpose (see [setup.md](setup.md)).

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/lint-format/oxlintrc.app.json` | `.oxlintrc.json` of an application |
| `templates/lint-format/oxlintrc.lib.json` | `.oxlintrc.json` of a library |
| `templates/lint-format/oxfmtrc.json` | `.oxfmtrc.json` |
| `templates/lint-format/package-scripts.json` | The scripts and the pinned devDependencies of `package.json` |
| `templates/lint-format/lefthook.yml` | The pre-commit hook that checks the staged files |
| `templates/lint-format/ci.yml` | The CI workflow that runs `bun run verify`, its actions pinned to commit hashes |
| `templates/lint-format/vscode-settings.json` | Format and safe fixes on save in the editor |
| `templates/lint-format/agents-section.md` | The lint and format section of a project's agent instructions |
| `templates/lint-format/lint-gate.test.ts` | A test that proves the lint and format gate fails on seeded faults |
| `scripts/lint-format/lint-setup-audit.ts` | Lists every place where the setup breaks a rule of this topic. Exit 0 only when there is none, 2 for a project that uses ESLint, Prettier or Biome and in no folder Oxlint or Oxfmt |
| `scripts/lint-format/format-changed.ts` | Checks, or with `--write` fixes and formats, only the files of the current change |
| `scripts/lint-format/rule-adoption.ts` | Measures one rule per folder and prints the override block for an adoption without warnings |
| `scripts/lint-format/suppression-scan.ts` | Lists inline lint and format directives, in the tree or only those a change adds |
