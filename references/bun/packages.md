# Packages: install, lockfile, workspaces, publishing

Read this when installing, adding, updating or removing packages, setting
up CI installs, working in a monorepo, patching or linking a package,
publishing, or using a private registry. Trust and supply-chain settings
are in [supply-chain.md](supply-chain.md). Facts checked on Bun 1.5.0.

## Contents

- Everyday commands and their defaults
- The lockfile
- Installs in CI and containers
- Linkers: hoisted and isolated
- Workspaces and catalogs
- Overrides and package extensions
- `bunx`
- Patching and linking
- Publishing
- Registries, `.npmrc` and the cache
- Errors and fixes

## Everyday commands and their defaults

| Command | Does | Note |
| --- | --- | --- |
| `bun install` (`bun i`) | Installs everything, peer dependencies included | Runs the project's own lifecycle scripts |
| `bun add <pkg>` | Adds with a caret range (`^7.0.0`) | `-d` dev, `-E/--exact` exact, `--optional`, `--peer` |
| `bun remove <pkg>` | Removes | `-F <filter>` in a workspace |
| `bun update [pkgs]` | Newest within ranges, direct and transitive | `--latest` ignores ranges; `-i` needs a terminal |
| `bun outdated` | Table of outdated packages | Exits 0 even when outdated: not a CI gate |
| `bun why <pkg>` | Why a package is installed | `--top`, `--depth` |
| `bun info <pkg> [field]` | Registry metadata (`bun info pkg time`) | Same as `bun pm view` |
| `bun pm ls [--all]` | Installed tree | `bun pm ls <name>` lists every installed version |
| `bun dedupe --check` | Exits 1 when duplicates exist | Usable in CI |
| `bun prune --production` | Removes what the lockfile does not need | Also removes dev packages left in place |

1. **Use Bun's commands in a Bun project**, not `npm`, `npx` or `pnpm`.
   They write a second lockfile or skip Bun's trust rules.
2. **Write exact versions only where the project wants them**:
   `[install] exact = true` in `bunfig.toml`, `save-exact=true` in
   `.npmrc`, or `-E` per command. The default is a caret range.
3. Mistyped flags are errors (`bun install has no --frozen-lockfil flag`);
   npm, yarn and pnpm spellings such as `--save-dev` and `--immutable` are
   translated.
4. Registry metadata is cached for 5 minutes. After publishing a version
   use `bun add <pkg> --force` or `bun update <pkg>`, never
   `bun pm cache rm` (see the cache section).

## The lockfile

1. `bun.lock` is text (JSON with trailing commas). Commit it and review its
   diff like code.
2. `lockfileVersion` is 2; it becomes 3 when `overrides` holds nested or
   version-scoped rules, and older Bun versions cannot read 3.
3. The binary `bun.lockb` is legacy. Convert it with
   `bun install --save-text-lockfile --frozen-lockfile --lockfile-only`,
   then delete `bun.lockb` if it is still there (1.5.0 removed it itself).
4. `--lockfile-only` writes the lockfile without `node_modules`;
   `--no-save` writes neither the lockfile nor `package.json`.
5. **The linker choice is not stored in the lockfile.** Set it in
   `bunfig.toml`, never as a one-off flag (see the linker section).

## Installs in CI and containers

1. **Use `bun ci` in CI, Docker and fresh worktrees.** It is
   `bun install --frozen-lockfile`. When `package.json` and `bun.lock`
   disagree it exits 1 with:

   ```
   error: lockfile had changes, but lockfile is frozen
   note: dependencies in package.json changed since bun.lock was saved: <pkg> was added
   ```

   Fix it on a developer machine with `bun install`, then commit
   `bun.lock`.
2. **`CI=true` does not freeze anything.** A plain `bun install` in CI
   rewrites the lockfile and exits 0.
3. **A frozen install without `bun.lock` installs and protects nothing.**
   Always copy `bun.lock` into the image before installing.
4. **Copy every workspace `package.json` before a frozen install.** A
   Docker layer with only the root manifest succeeds and skips the missing
   workspaces with a note.
5. `--production` skips dev dependencies **and freezes the lockfile**.
   `--omit=dev` skips them without freezing. Neither removes dev packages
   already present: use `bun prune --production`.
6. `bun install --frozen-lockfile --dry-run` checks the lockfile without
   installing.
7. Cache folder: `~/.bun/install/cache`, or `BUN_INSTALL_CACHE_DIR`.
   Cache it in CI by that path.
8. After a merge that changes `bun.lock`, and in every new worktree, run
   the install before any check. Missing packages show up as misleading
   `Cannot find package` errors.

## Linkers: hoisted and isolated

| Project | Default linker in 1.5 |
| --- | --- |
| New single package | hoisted (flat `node_modules`) |
| New workspace (`configVersion: 1` in the lockfile) | isolated (`node_modules/.bun` store with links) |
| Lockfile from before 1.3.2 (`configVersion: 0`), npm or yarn migration | hoisted |
| pnpm migration | isolated |

1. **Under the isolated linker a package is importable only where it is
   declared.** `bun -e`, a script or a tool run from the monorepo root
   cannot load a dependency declared only in `packages/a`. Declare it where
   it is used, or run from that workspace (`--cwd`, `--filter`).
2. **Pin the linker in `bunfig.toml`**: `[install] linker = "isolated"` or
   `"hoisted"`. A `--linker` flag applies once; the next install from an
   empty `node_modules` returns to the default.
3. A package that imports something it does not declare breaks under
   isolated. Fix it with `packageExtensions` (below), not by switching the
   whole repository to hoisted.
4. `publicHoistPattern` (default empty) lifts named packages to the root
   `node_modules` for tools that expect them there.

## Workspaces and catalogs

1. Declare workspaces in the root `package.json`:
   `"workspaces": ["packages/*"]`, or the object form
   `{ "packages": [...], "catalog": {...}, "catalogs": {...} }`. Mark the
   root `"private": true`. A matched folder without `"name"` is skipped.
2. Refer to a sibling with `"workspace:*"` (also `workspace:^`,
   `workspace:~`). `bun publish` and `bun pm pack` replace it with the real
   version.
3. **Catalogs** keep one version range for many packages: declare
   `"catalog": { "react": "^19.0.0" }` (and named `"catalogs"`) inside the
   root `workspaces` object, then write `"react": "catalog:"` or
   `"catalog:<name>"` in a package. Publishing replaces it with the range.
   Bump a range by editing the catalog in the root file: `bun add
   pkg@version --catalog` kept the old range when the version was inside
   it.
4. `overrides`, `resolutions` and `patchedDependencies` are read only from
   the root `package.json`.
5. A `file:` dependency on a package from another repository that uses
   `catalog:` fails to resolve: catalogs work only inside their own
   workspace.
6. `bun add <pkg>` inside a workspace folder edits that workspace's
   `package.json` and the single root `bun.lock`.

## Overrides and package extensions

1. `"overrides"` (npm style) or `"resolutions"` (yarn style) in the root
   `package.json` force a version. When both exist, only `overrides` is
   read. One level of nesting works: `"debug>ms": "2.1.2"`; deeper chains
   are ignored with a warning.
2. A frozen install keeps what the lockfile has even if an override now
   disagrees; a normal install re-resolves.
3. `"packageExtensions": { "pkg@7": { "dependencies": { "dep": "^1" } } }`
   adds a missing dependency declaration to a registry package. Use it for
   packages that break under the isolated linker.

## `bunx`

1. `bunx <pkg>` uses `node_modules/.bin` **of the current folder**, else
   downloads the package into a global cache. In an isolated monorepo,
   `bunx tool` at the root silently downloads the latest version instead of
   the one a workspace installed. Run tools through a script, from the
   workspace folder, or with `bunx --no-install` so it fails instead.
2. `bunx pkg@1.2.3` pins a version and then ignores the local copy.
   `bunx -p <pkg> <bin>` runs a binary whose name differs from the package.
   `-p` means `--package` here and `--production` for `bun install`.
3. `bunx bun@<version> <args>` runs another Bun version without installing
   it, for example to reproduce CI.

## Patching and linking

1. **Never edit `node_modules/<pkg>` before `bun patch <pkg>@<version>`.**
   Installed files are hard links into the global cache, so an edit
   changes the package for every project on the machine. `bun patch` makes
   a private copy first.
2. Then edit, then `bun patch --commit <pkg>@<version>`. It writes
   `patches/<pkg>@<version>.patch` and `patchedDependencies` in the root
   `package.json`. A missing patch file makes `bun install` fail.
3. `bun update` keeps a patched version while the range allows it;
   `--latest` moves it and the patch must be made again.
4. `bun link` in a package folder registers it; `bun link <name>` in an app
   links it into `node_modules` without editing `package.json` (add
   `--save` to write `link:<name>`). The linked package's own dependencies
   are not installed: prefer a workspace.

## Publishing

1. `bun publish` packs, replaces `workspace:` and `catalog:` versions and
   uploads. `bun publish --dry-run` still needs credentials.
2. Credentials in CI: `NPM_CONFIG_TOKEN`, or `.npmrc` with
   `//registry.npmjs.org/:_authToken=${NPM_TOKEN}`.
3. **Provenance is not supported in 1.5**: `--provenance`,
   `publishConfig.provenance` and `NPM_CONFIG_PROVENANCE=true` are errors.
   Publish with npm when provenance is required.
4. A prerelease version needs `--tag` (`--tag next`); otherwise Bun refuses
   to make it `latest`.
5. `-r` or `--filter` publishes workspaces in dependency order and skips
   private ones. `--tolerate-republish` exits 0 when the version exists.
6. `bun pm pack --dry-run` shows the tarball contents; `bun pm version
   patch` bumps the version and creates a git commit and tag unless
   `--no-git-tag-version`.

## Registries, `.npmrc` and the cache

1. **A private scope with a token from the environment**:

   ```toml
   [install.scopes]
   "@myorg" = { token = "$NPM_TOKEN", url = "https://registry.example.com/" }
   ```

   The token is sent as `Authorization: Bearer`. When the variable is
   unset Bun warns and sends no credentials. `NPM_CONFIG_TOKEN` applies to
   the default registry, not to a scope. In this form `password` is plain,
   not base64; in `.npmrc` `_password` is base64.
2. `.npmrc` is honoured: `registry`, `@scope:registry`,
   `//host/:_authToken`, `save-exact`, `ignore-scripts`, `node-linker`,
   with `${VAR}` expansion. Precedence, lowest first: `~/.npmrc`,
   `./.npmrc`, `bunfig.toml`, environment variables, `--registry`.
3. `bun install` loads `.env` files, so a token can come from `.env`.
4. **`bun pm cache rm` deletes the whole cache**, including the `bunx`
   cache and the global store of every project that uses it. It takes no
   package name. Do not use it to refresh metadata.
5. Copy `bunfig.toml` and `.npmrc` into the image when they configure a
   registry.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `lockfile had changes, but lockfile is frozen` | `package.json` changed without the lockfile | `bun install` locally, commit `bun.lock` |
| CI passes with a changed `bun.lock` | Plain `bun install` in CI | `bun ci` |
| `Cannot find package` from the root of a monorepo | Isolated linker, dependency declared in a workspace | Declare it where used or run from the workspace |
| Layout changes after deleting `node_modules` | Linker set by a flag only | `[install] linker` in `bunfig.toml` |
| A workspace is missing in the image | Its `package.json` was not copied | Copy all manifests before installing |
| `bunx tool` runs a different version | No local binary in this folder | Run through a script or `--no-install` |
| Another project broke after a local edit | Edited a hard-linked file in `node_modules` | `bun patch` first; reinstall the other project |
| `--provenance is not supported yet` | Not in 1.5 | Publish with npm |
| `prerelease needs a tag` | Prerelease without `--tag` | `bun publish --tag next` |
| `registry token references unset variable` | Token variable not set | Set it in CI or `.env` |
| `bun update --interactive requires an interactive terminal` | No terminal | Name the packages or use `--latest` |
