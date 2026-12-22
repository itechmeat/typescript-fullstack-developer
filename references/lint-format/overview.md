# Lint and format: overview and workflow

Read this file first for any work in this topic. It says when the topic
applies, what always holds, and which other file of the folder to read.

## Contents

- When this topic applies
- The tools and the versions this topic was checked against
- Rules that always apply
- The workflow
- Vocabulary
- Which file to read
- Tools of this topic

## When this topic applies

1. Setting up linting or formatting in a TypeScript project, or changing
   its configuration.
2. A lint or format check fails, locally, in a Git hook or in CI.
3. A rule is about to be turned off, lowered to a warning, or silenced in
   a comment.
4. Adopting a new rule, a plugin or type-aware linting in a codebase that
   already has many findings.
5. Moving a project from ESLint, Prettier or Biome.
6. Wiring the checks into Git hooks and CI.

The language rules themselves (what good TypeScript looks like, the
compiler options) belong to the topic about the TypeScript language. The
runtime and its test runner belong to the topic about Bun. This topic is
about the two tools that enforce rules on the text of the code.

## The tools and the versions this topic was checked against

| Tool | Package | Version | Role |
| --- | --- | --- | --- |
| Oxlint | `oxlint` | 1.99.0 | The linter |
| Oxfmt | `oxfmt` | 0.84.0 | The formatter |
| Type-aware backend | `oxlint-tsgolint` | 7.1.2000 | Runs the rules that need types (TypeScript 7.1 port) |
| Type-aware backend, alternative | `tsrs` | 7.1.0 | Faster backend, a Rust port of TypeScript 7.1 |
| Git hooks | `lefthook` | 2.3.3 | Runs the cheap checks before a commit |
| Runtime | Bun | 1.5.0 | Runs the scripts and the tests |
| Compiler | `typescript` | 7.1.2 | The compiler of the editor; the gate type checks with `bun run typecheck` |

Every command, option and default in this folder was run against these
versions. Oxlint adds rules in minor releases and the docs say that new
findings after an upgrade are not a breaking change. Pin exact versions
and upgrade on purpose (see [setup.md](setup.md)).

## Rules that always apply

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
5. **The same commands everywhere.** The Git hook, the developer and CI
   run the same `package.json` scripts. A check that exists only in CI
   fails late. A check that exists only locally is not a gate.
6. **Type-aware linting is on.** The rules that find unhandled promises
   and unsafe `any` flows need types. Without them the linter misses the
   bugs that cost the most. See [type-aware.md](type-aware.md).
7. **Only the files of the change.** While other work is in progress in
   the same working tree, format and fix only the files the task changed.
   Formatting the whole tree rewrites other people's files. See
   [discipline.md](discipline.md).

## The workflow

For a change to code in a project that has the setup:

```
- [ ] 1. Write the code
- [ ] 2. Safe fixes and formatting on the changed files only: bun <skill>/scripts/lint-format/format-changed.ts --write
- [ ] 3. Fix every remaining finding in the code, not in the configuration
- [ ] 4. Run the full gate: bun run verify
- [ ] 5. Run the suppression scan against the base branch: bun <skill>/scripts/lint-format/suppression-scan.ts --base origin/main
```

`<skill>` is the folder of this skill. Run the scripts, do not load them
into the context; each prints its usage with `--help`.

For a project without the setup: follow [setup.md](setup.md), copy the
templates, then run `scripts/lint-format/lint-setup-audit.ts` until it
exits 0.

## Vocabulary

Use these words with these meanings only.

- **Gate**: a check that must pass before a change is merged. It fails the
  run with a non-zero exit code.
- **Finding**: one diagnostic of the linter at one place in the code.
- **Category**: a group of Oxlint rules by intent: `correctness`,
  `suspicious`, `pedantic`, `perf`, `style`, `restriction`, `nursery`.
- **Plugin**: a named group of rules (`typescript`, `import`, `unicorn`).
  A rule of a plugin that is not enabled does not run.
- **Type-aware rule**: a rule that needs TypeScript type information. It
  runs only with `options.typeAware` and an installed backend.
- **Backend**: the program that builds TypeScript programs for type-aware
  rules: `oxlint-tsgolint` or `tsrs`.
- **Directive**: a comment in the code that changes what a tool does at
  that place: `oxlint-disable-next-line`, `oxfmt-ignore` and their ESLint
  and Prettier forms.
- **Safe fix**, **suggestion**, **dangerous fix**: the three kinds of
  automatic fixes of Oxlint. Only the first keeps the behaviour.
- **Check mode**: the formatter reports files that differ and writes
  nothing (`oxfmt --check`). **Write mode** rewrites them (`oxfmt`).
- **Adoption**: turning a new rule on in a codebase that has findings,
  without silencing it.

## Which file to read

| Read | When |
| --- | --- |
| [setup.md](setup.md) | Installing, configuration files, the `package.json` scripts, the default for an application and for a library, monorepos and nested configuration |
| [linter-config.md](linter-config.md) | Categories and severities, plugins, rule options, overrides per file kind, ignore patterns, `extends` |
| [type-aware.md](type-aware.md) | Rules that need types, the backend, what TypeScript 7 requires, type errors in the lint run, speed of the type-aware run |
| [fixes-and-reports.md](fixes-and-reports.md) | Automatic fixes and which are unsafe, unused directives, denying warnings, output formats for a build, exit codes |
| [formatter.md](formatter.md) | Oxfmt options and defaults, ignore files, check and write mode, import and `package.json` sorting, other languages, editor integration |
| [discipline.md](discipline.md) | Turning a rule off, adopting a rule with many findings, what never to do for a green run, formatting only the files of the change |
| [gate.md](gate.md) | The order of the checks, Git hooks, CI, speed |
| [migration.md](migration.md) | Moving from ESLint, Prettier or Biome |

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
| `scripts/lint-format/lint-setup-audit.ts` | Lists every place where the setup breaks a rule of this topic. Exit 0 only when there is none |
| `scripts/lint-format/format-changed.ts` | Checks, or with `--write` fixes and formats, only the files of the current change |
| `scripts/lint-format/rule-adoption.ts` | Measures one rule per folder and prints the override block for an adoption without warnings |
| `scripts/lint-format/suppression-scan.ts` | Lists inline lint and format directives, in the tree or only those a change adds |
