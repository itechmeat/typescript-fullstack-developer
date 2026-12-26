# A project that installs with pnpm

Read this when the project has a `pnpm-lock.yaml`, or names pnpm in
`packageManager` or `devEngines.packageManager`. Bun is the default of this
skill for installs; pnpm is the case where the project has already chosen it.
The package manager and the runtime are two choices. This file is written for a
project where pnpm installs and Bun runs the code. Where the code runs on Node, that is
as good a choice: the parts on installs, settings, workspaces and CI hold, and
the project's own commands start the code and the tests instead of `bun <file>` and `bun test`. Every
package keeps its test runner and its type check: only the installs and the calls of scripts
change. Do not move the project to Bun as a side effect of another task; the move is
described in [node-compat.md](node-compat.md).

Facts were run on pnpm 12.31.0 with Bun 1.5.0 on 2026-12-26. The workspace of
`templates/architecture/workspace`, moved to pnpm as below, passed its type check,
linter, structure checks, tests and build, with `minimumReleaseAge: 0`, because some of
its versions were only hours old that day.

## Contents

- Rules
- The command in this skill and the command here
- Settings
- Release age and build scripts
- Workspaces
- CI and containers
- Errors and fixes

## Rules

1. **Never install with Bun here.** `bun install` exits 0, writes a `bun.lock`,
   copies the packages and catalogs of `pnpm-workspace.yaml` into `package.json`
   and leaves `pnpm-lock.yaml` as it was: from then on two lockfiles disagree.
   `bun ci` changes no file and still builds another `node_modules` than pnpm.
   Commands that only read (`bun audit`, `bun why`, `bun outdated`) are harmless.
2. **Running stays as it was.** Where Bun runs the code, `bun <file>`, `bun test`, `bun check`,
   `bun run <script>` and the scripts of this skill work on the layout of pnpm.
   A package of the workspace also finds what the root declares, without declaring it:
   the layout does not prove that a manifest is complete.
3. **Freeze the lockfile by name in CI and images**:
   `pnpm install --frozen-lockfile`. Under `CI=true` a plain `pnpm install` freezes too,
   but only when a lockfile exists; without one it writes a new one and exits 0.
4. **Do not write `--` before the arguments of a script.** pnpm hands it on:
   `pnpm run test -- -t one` with Vitest ran every test and was green, while
   `pnpm run test -t one` ran the one. `bun run` removes the `--`.
5. **`pnpm add bun` does not install Bun.** It writes Bun into `devEngines` as the
   package manager of the project. Pin Bun in `.bun-version`
   ([delivery.md](delivery.md)). `@types/bun` is an ordinary package.

## The command in this skill and the command here

| In this skill | With pnpm |
| --- | --- |
| `bun install` | `pnpm install` |
| `bun ci` | `pnpm install --frozen-lockfile` |
| `bun add -d <pkg>`, `bun remove <pkg>` | `pnpm add -D <pkg>`, `pnpm remove <pkg>` |
| `bun update --latest` | `pnpm update --latest`, `-r` for all packages |
| `bunx <tool>` of the project | `pnpm exec <tool>`: it fails when the tool is missing, but first installs the project ("CI and containers", rule 1) |
| `bunx <pkg>@<version>` once | `pnpm dlx <pkg>@<version>` |
| `bun run --filter '*' <script>` | `pnpm -r --fail-if-no-match run <script>` |
| `bun run --filter <name> <script>` | `pnpm --filter <name> run <script>` |
| `bun audit --audit-level=high` | the same with `pnpm`, exit 1 on a finding |
| `bun outdated` | `pnpm outdated`, which exits 1 when something is outdated |
| `bun why <pkg>` | `pnpm why -r <pkg>` |
| `bun pm trust <pkg>` | `pnpm approve-builds <pkg>` |
| `bun patch`, `bun patch --commit` | `pnpm patch`, `pnpm patch-commit <folder>` |

`pnpm run` also runs the `pre` and `post` scripts, as `bun run` does.

## Settings

Everything stands in `pnpm-workspace.yaml`, in a project of one package too:

```yaml
packages:
  - apps/*
  - packages/*

catalog:
  zod: 4.6.7

# Minutes: three days.
minimumReleaseAge: 4320

allowBuilds:
  esbuild: true
```

1. **The `pnpm` field of `package.json` is not read** since pnpm 11: `overrides`
   there changed nothing and gave a warning. `overrides`, `patchedDependencies` and
   `packageExtensions` belong in this file.
2. **`.npmrc` is read for registries and logins only.** `node-linker=hoisted` in it was
   ignored without a word; write `nodeLinker: hoisted` here.
3. **`workspaces` and `catalog` of `package.json` are those of Bun.** pnpm reads
   `packages` and `catalog` of this file. Keep one of the two.
4. A misspelt setting is a warning. It becomes an error
   (`ERR_PNPM_UNRECOGNIZED_WORKSPACE_SETTINGS`) when `packageManager` pins the version,
   which is one more reason for `"packageManager": "pnpm@12.31.0"`. pnpm downloads and
   runs the pinned version by itself; `pnpm self-update` moves the pin (read, not run).
5. Of `bunfig.toml` only `[install]` loses its meaning, except `auto = "disable"`, which
   also guards `bun <file>`. `[test]` and the rest stay.

## Release age and build scripts

The reasons are in [supply-chain.md](supply-chain.md). What differs:

1. **`minimumReleaseAge` counts minutes, Bun's counts seconds.** 259200, three days in
   `bunfig.toml`, is half a year here.
2. The default is 1440, one day, and it is soft: `pnpm add <pkg>@<version>` of a version
   some hours old installed it and wrote it into `minimumReleaseAgeExclude`. Review that
   list like code. A value that you write yourself is strict: the same command fails.
3. A strict value also judges the lockfile: `pnpm install --frozen-lockfile` failed on
   a locked version that was too young. Raising the value can turn CI red until the
   versions are old enough.
4. **There is no list of trusted packages.** A dependency with a build script that nobody
   judged ends the install with exit 1 and `ERR_PNPM_IGNORED_BUILDS`, although the package
   is already in `package.json`. Read the script, then `pnpm approve-builds <pkg>`, or write
   `false` for a package that works without it. Do not set `dangerouslyAllowAllBuilds`.

## Workspaces

1. **A root script must not call itself through `bun run --filter '*'`.** Without
   `workspaces` in `package.json` Bun counts the root as one of the packages, so
   `"test": "bun run --filter '*' test"` starts itself without end. Write
   `"test": "pnpm -r --fail-if-no-match run test"`: it leaves the root out. With
   `includeWorkspaceRoot: true` every package ran twice under `bun run test`.
2. **Without `--fail-if-no-match` a selection of nothing is green**: a misspelt folder
   under `packages` or a renamed package ran no test and exited 0. `pnpm -r run <script>`
   fails when no package has the script and is silent about a single package that lacks it.
3. `workspace:*` and `catalog:` in a manifest mean the same as with Bun, and `pnpm pack`
   replaces them with the versions.

## CI and containers

1. **Install in a step of its own.** `pnpm run` and `pnpm exec` first install when the
   packages are missing or `package.json` or the lockfile changed, and that runs the
   `postinstall` of the project. To see whether a tool is there, look into
   `node_modules/.bin`. In CI that install failed on an outdated lockfile, pnpm printed a
   warning, ran the script on the old packages and exited 0.
2. In `templates/bun/ci.yml` replace the cache step and `bun ci` with these, after
   `setup-bun`. The job `advisories` needs the first step too, and `pnpm audit` in place
   of `bun audit`. The version comes from `packageManager`
   (read from the documentation of the action, not run):

   ```yaml
   - uses: pnpm/setup@731dfb6463bbd11c11fd0ee11fe00ed0e36d48a1 # v3.2.0
     with:
       cache: true
       install: false
   - run: pnpm install --frozen-lockfile
   ```

3. In an image take pnpm from its own image and keep the base of
   `templates/bun/Dockerfile`:

   ```dockerfile
   COPY --from=ghcr.io/pnpm/pnpm:12.31.0 /opt/pnpm /opt/pnpm
   RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm
   COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
   RUN pnpm install --frozen-lockfile
   ```

   Copy the manifest of every package before the install, as with Bun. pnpm needs no Node.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A `bun.lock` and a `workspaces` field appeared | Somebody ran `bun install` or `bun add` | Take back both, then `pnpm install` |
| `ERR_PNPM_OUTDATED_LOCKFILE` | `package.json` changed without the lockfile | `pnpm install` locally, commit `pnpm-lock.yaml` |
| `ERR_PNPM_NO_LOCKFILE`; with a pinned `packageManager` "Cannot update packageManagerDependencies" | A frozen install without a lockfile | Commit it, copy it into the image |
| `ERR_PNPM_LOCKFILE_CONFIG_MISMATCH` | `pnpm-workspace.yaml` is missing in the image | Copy it before the install |
| `ERR_PNPM_IGNORED_BUILDS` | A build script that nobody judged | "Release age and build scripts", rule 4 |
| `within the minimumReleaseAge cutoff` | A version too young | Wait, take an older one, or exclude it on purpose |
| `ERR_PNPM_UNUSED_PATCH` | The patched package was removed or moved | Remove its entry in `patchedDependencies` |
| `root test: root test: ...` | A root script calls itself | "Workspaces", rule 1 |
