# Setup: install, configuration files, scripts, monorepos

Read this when a project has no lint or format setup, when the setup is
changed, or when a monorepo or a package of one is set up.

## Contents

- Install with exact versions
- Configuration files and their formats
- The scripts of package.json
- The default for an application
- The default for a library
- Monorepos and nested configuration
- Upgrading the tools
- Checking the setup

## Install with exact versions

```bash
bun add -d --exact oxlint@1.100.0 oxfmt@0.85.0 oxlint-tsgolint@7.1.2000 lefthook@2.3.3
```

1. **Exact versions, no ranges.** Oxlint adds rules in minor releases and
   a new rule can fail a gate that passed yesterday. With a range, two
   machines that installed on different days disagree. Upgrade by a change
   that does nothing else (see "Upgrading the tools").
2. **The npm packages, not standalone binaries.** The packages support
   every feature. The standalone Oxfmt binary skips the languages it
   formats through its bundled Prettier and cannot load a TypeScript
   configuration file.
3. **One type-aware backend.** Install `oxlint-tsgolint` or `tsrs`, never
   both: when both are present Oxlint 1.100.0 uses `tsrs`, and the version
   that runs is not the one the reader expects. The choice is in
   [type-aware.md](type-aware.md). It needs the types that `tsconfig.json`
   lists: with `"types": ["bun"]` install those of Bun too
   ([../bun/types-and-modules.md](../bun/types-and-modules.md)).
4. **Run them through the scripts.** `bunx oxlint` and `bunx oxfmt` use
   the versions in `node_modules`. A globally installed copy is another
   version.

## Configuration files and their formats

| Tool | Default file | Also found | Found how |
| --- | --- | --- | --- |
| Oxlint | `.oxlintrc.json` | `.oxlintrc.jsonc`, `oxlint.config.ts`, `oxlint.config.mts` | The nearest file to each linted file |
| Oxfmt | `.oxfmtrc.json` | `.oxfmtrc.jsonc`, `oxfmt.config.ts`, `oxfmt.config.mts` | The nearest file to each formatted file |

Use the JSON files. Reasons:

1. They carry a `$schema` that the editor validates
   (`./node_modules/oxlint/configuration_schema.json`,
   `./node_modules/oxfmt/configuration_schema.json`).
2. Both tools accept `//` comments and trailing commas in them (checked
   in 1.100.0 and 0.85.0). A comment is where the reason of a rule that is
   turned off lives. Oxfmt keeps the comments and drops the trailing
   commas when it formats the file.
3. Every runtime reads them. A TypeScript configuration file needs the
   JavaScript entry of the package.

Use `oxlint.config.ts` only to extend a configuration object exported by
a shared package. `.oxlintrc.json` cannot import a package.

Sharp edges:

1. **Keep the default names.** `oxlint -c lint.json` works on the command
   line, but the editor and every other run look for `.oxlintrc.json`,
   and `-c` turns off the lookup of nested configuration files. A
   non-default name means the editor lints with defaults.
2. **One configuration file per folder.** A folder with both a JSON and a
   TypeScript configuration is an error.
3. **`.editorconfig` changes the formatter.** Oxfmt reads `indent_style`,
   `indent_size`, `max_line_length`, `end_of_line`, `quote_type` and
   `insert_final_newline` for every option its own file does not set:
   `indent_size = 4` turns the default two spaces into four. It takes the
   `.editorconfig` nearest to the folder it is started in, not to the
   file, so one in a package is ignored by a run from the root. Set the
   option in `.oxfmtrc.json`, for a package in its `overrides`.

## The scripts of package.json

Copy `templates/lint-format/package-scripts.json` into the `scripts` of
`package.json`:

| Script | Command | Writes files |
| --- | --- | --- |
| `format` | `oxfmt` | yes |
| `format:check` | `oxfmt --check` | no |
| `lint:check` | `oxlint` | no |
| `lint:fix` | `oxlint --fix` | yes, safe fixes only |
| `typecheck` | `bun check` | no |
| `test` | `bun test` | no |
| `verify:fast` | `format:check`, `lint:check`, `typecheck` in the order of [gate.md](gate.md) | no |
| `verify` | `verify:fast`, then `test` | no |
| `prepare` | `lefthook install`, or a message when it fails | installs the Git hooks |

1. **No script is named `check`, `lint` or `fmt`.** Bun 1.5 runs a script
   of that name in place of its built-in `bun check`, `bun lint` or
   `bun fmt`, so `"typecheck": "bun check"` next to a `check` script runs
   the `check` script ([../bun/runtime.md](../bun/runtime.md)). The gate
   names come from
   [../quality-gates/pipeline.md](../quality-gates/pipeline.md), the
   `typecheck` script from
   [../typescript/compiler-config.md](../typescript/compiler-config.md),
   "The type check command". `test` runs the one test runner of the
   package: in a Vite front end it is `vitest run` (the topic `vitest`).
2. `lint:check` has no flags. Type-aware linting, denying warnings and the
   severity of unused directives live in `options` of `.oxlintrc.json`,
   so the editor, the hook and CI apply the same settings. A flag in a
   script is missing in the editor.
3. Bun runs the `prepare` script of the root package on `bun install`
   (checked in Bun 1.5.0), so the hooks are installed with the
   dependencies. Keep the `|| echo` behind `lefthook install`: without it
   the install itself fails where lefthook or the Git repository is
   missing, as in `bun install --production` and in a container build.

## The default for an application

Copy `templates/lint-format/oxlintrc.app.json` to `.oxlintrc.json` and
`templates/lint-format/oxfmtrc.json` to `.oxfmtrc.json`. What it holds
and why:

1. `plugins`: `typescript`, `unicorn`, `oxc` (the default set), plus
   `import` for `import/no-cycle`, `promise` and `node`. Setting `plugins`
   replaces the default set, so the default three are listed.
2. `categories`: `correctness` and `suspicious` as `error`. Everything
   else is off at the category level and turned on rule by rule.
3. `options`: `typeAware: true`, `denyWarnings: true`,
   `reportUnusedDisableDirectives: "error"`.
4. `rules`: the type-aware rules of other categories that find real bugs
   (unhandled and misused promises, unsafe `any`, a `switch` that misses
   a case, throwing a non-error), a few correctness rules of
   `restriction` and `pedantic`, and two rules turned off with a reason.
5. `overrides`: one block for tests and one for scripts, each empty until
   a rule needs a reasoned exception there.
6. `ignorePatterns`: build output and coverage.

The template was run against seeded faults: each rule it turns on
reported its fault, and the run failed.

## The default for a library

Copy `templates/lint-format/oxlintrc.lib.json` instead. It is the
application default plus:

1. `eslint/no-console` as `error`. A library reports through its return
   values and errors; output on the console of the caller cannot be
   turned off by the caller.
2. `typescript/explicit-module-boundary-types` as `error`. The types of
   the public functions are part of the contract and must not change
   when the body changes.
3. An override that turns `eslint/no-console` off for `scripts/**`, with
   its reason.

## Monorepos and nested configuration

Default: one `.oxlintrc.json` and one `.oxfmtrc.json` at the root of the
repository, with `overrides` for the packages that differ:

```json
{
  "overrides": [
    // The command line tool prints its results.
    { "files": ["packages/cli/**"], "rules": { "eslint/no-console": "off" } }
  ]
}
```

One file keeps one answer to "which rules apply here". Add a nested
configuration file only for a package that is also linted on its own.
Then these facts hold (checked in 1.100.0):

1. **The nearest file wins, nothing is merged.** A file in a package with
   its own `.oxlintrc.json` is linted with that file only. A rule of the
   root that the package file does not repeat does not run there.
2. **Inherit with `extends`.** `"extends": ["../../.oxlintrc.json"]`,
   resolved from the file that declares it. Rules, plugins, overrides and
   categories come through. The globs of the overrides are then matched
   from the folder of the package file: repeat a root override for
   `packages/cli/**` there as `**`.
3. **`ignorePatterns`, `env` and `globals` do not come through.** A
   pattern of the root does not ignore files that a nested file governs.
   Repeat them in the package file.
4. **`options.typeAware` and `options.typeCheck` are root only.** Setting
   them in a nested file is a configuration error.
5. **`-c` turns nested lookup off.** A script that passes `-c` lints the
   whole repository with one file.

For type-aware linting in a monorepo, the Oxlint documentation requires
the packages that others import to have their declaration files built
and the dependencies installed. Install, build, then lint.

Oxfmt also uses the nearest configuration file. One root `.oxfmtrc.json`
is the default. Its `ignorePatterns` apply only to files that this file
governs.

## Upgrading the tools

1. One change that only raises the versions of `oxlint`, `oxfmt` and the
   backend, together.
2. Run `bun run verify`. New findings are expected after a minor release
   of Oxlint.
3. Fix the findings in the same change, or adopt a noisy new rule by the
   procedure in [discipline.md](discipline.md). Never set it to `warn`.
4. A new Oxfmt version can change output. Raise the version and format the whole repository in
   one change, with nothing else in it, so the reformatting is one reviewable
   commit. List that commit in `.git-blame-ignore-revs`.

## Checking the setup

```bash
bun <skill>/scripts/lint-format/lint-setup-audit.ts
```

It reads the configuration files, `package.json` and the installed
packages, and lists every place where the setup breaks a rule of this
topic. Exit 0 means none. What it could not read is named on stderr as
"not checked".
