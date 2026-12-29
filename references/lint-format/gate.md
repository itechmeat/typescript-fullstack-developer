# The gate: order, Git hooks, CI, speed

Read this when wiring lint and format checks into the scripts, a Git hook
or CI, or when the gate is slow. Checked against Oxlint 1.100.0, Oxfmt
0.85.0, Lefthook 2.3.3 and Bun 1.5.0.

## Contents

- The order of the checks
- One script, run everywhere
- Git hooks
- CI
- Speed
- Before reporting a change as done

## The order of the checks

```
format:check  ->  lint:check  ->  typecheck  ->  test
```

1. **Format check first.** It is the cheapest, and its failure is fixed
   mechanically. A misformatted file also makes the lint output point at
   lines that are about to move.
2. **Lint second.** It is fast, and with type-aware rules it finds the
   promise and `any` bugs that type checking accepts.
3. **Type check third.** `bun run typecheck` checks every file of the
   project, including the ones the linter ignores (see
   [type-aware.md](type-aware.md)). What the script holds is in
   [../typescript/compiler-config.md](../typescript/compiler-config.md),
   "The type check command".
4. **Tests last.** They are the slowest, and a type error often explains
   a test failure.

The steps are joined with `&&`: the first failure stops the run, and the
fix of an earlier step often changes the output of a later one.

## One script, run everywhere

`templates/lint-format/package-scripts.json` defines the gate scripts of
[../quality-gates/pipeline.md](../quality-gates/pipeline.md):

```json
"verify:fast": "bun run format:check && bun run lint:check && bun run typecheck",
"verify": "bun run verify:fast && bun run test"
```

`verify` gets `bun run verify:structure` before the tests once the
project has structure checks. Why no script is named `check`, `lint` or
`fmt` is in [setup.md](setup.md).

1. The developer, the agent and CI call scripts from `package.json`,
   never the tools with their own flags. Then a change to the gate is one
   change in one file. Only the hook calls the tools itself, on the staged
   files, with the same configuration.
2. The settings of the tools live in their configuration files, not in
   the scripts, so the editor applies them too (see [setup.md](setup.md)).
3. A gate script never writes. `format` and `lint:fix` write and are
   never part of `verify:fast` or `verify`.

## Git hooks

Default: Lefthook, with a `pre-commit` hook that checks the staged files
only. Copy `templates/lint-format/lefthook.yml` to the root of the
repository.

```yaml
pre-commit:
  parallel: true
  jobs:
    - name: format
      glob: "*.{ts,tsx,mts,cts,js,jsx,mjs,cjs,json,jsonc,md,yml,yaml,css,toml}"
      run: bunx oxfmt --check --no-error-on-unmatched-pattern -- {staged_files}
    - name: lint
      glob: "*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
      run: bunx oxlint --no-error-on-unmatched-pattern -- {staged_files}
```

1. **Cheap and checking only.** The hook catches the common slip in under
   a second. The type check and the tests run in CI and in `bun run verify`
   before a change is reported as done, not on every commit.
2. **No `stage_fixed`, no write mode in a hook.** A hook that rewrites
   files commits content the author never saw. It fails, and the author
   runs `bun run format` on the files and stages them.
3. **It checks what is staged.** Lefthook 2.3.3 hides unstaged changes
   while the hook runs: a file staged unformatted and then formatted in
   the working tree still failed the hook. After a killed hook they are in
   `git stash list` as `lefthook auto backup`. In a repository with no commit
   yet, it cannot hide them and the hook fails with
   `Failed to save unstaged changes`; make the first commit with fully
   staged files.
4. **`--no-error-on-unmatched-pattern`** keeps a hook from failing when
   every staged file of a kind is ignored by the configuration.
5. **Installed with the dependencies**, by the `prepare` script (see
   [setup.md](setup.md)). When `bun install` prints `Git hooks were not
   installed` in a working copy, read the message of lefthook above it.
   `bunx lefthook validate` checks the file.
6. **An agent never skips the hook** (`git commit --no-verify`,
   `LEFTHOOK=0`). A failing hook is a finding to fix.

## CI

Copy `templates/lint-format/ci.yml` to `.github/workflows/ci.yml`. It
checks out the code, installs the pinned Bun version, runs
`bun install --frozen-lockfile` and `bun run verify`.

1. **The same script as locally.** CI adds nothing and removes nothing.
2. **Frozen lockfile.** A CI install that may change versions lints with
   other versions than the developer did.
3. **Pinned Bun version** in the workflow, equal to the one the project
   uses, and every action pinned to a full commit hash with its release
   in a comment, as
   [../quality-gates/pipeline.md](../quality-gates/pipeline.md) requires.
4. Oxlint picks the `github` output format by itself inside GitHub
   Actions, so findings appear as annotations on the changed lines. For
   a report file, see the output formats in
   [fixes-and-reports.md](fixes-and-reports.md).
5. The workflow has `permissions: contents: read`. A lint job needs no
   write access. A job that formats and pushes commits is not used: the
   author formats.
6. On other CI systems the steps are the same three commands.

## Speed

Measured on a 16-thread machine, on a codebase of about 2,000 TypeScript
files, without type-aware rules:

| Step | Time |
| --- | --- |
| `oxlint` with `correctness`, `suspicious`, `perf` and six plugins | 0.08 s |
| `oxfmt --check` | 0.08 s |

1. Without type-aware rules both tools are too fast to matter. Do not
   trade checks for speed in them.
2. The type-aware run costs what building the TypeScript programs costs.
   Find the expensive rules with `--debug timings` and the oversized
   programs with `OXC_LOG=debug` (see [type-aware.md](type-aware.md)).
   Fix an oversized `include`; do not turn the rules off.
3. Both tools use every core. `--threads <n>` limits them where a CI
   runner is shared.
4. The hook stays fast by working on staged files only.

## Before reporting a change as done

```
- [ ] bun run verify exits 0, run in full, not on a subset
- [ ] suppression-scan.ts --base <base branch> exits 0, or 2 because the change holds no file it reads
- [ ] No entry of .oxlintrc.json or .oxfmtrc.json changed, or each change has its reason and is named in the report
- [ ] Only the files of the change were formatted
```
