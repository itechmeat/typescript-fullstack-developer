# Supply chain: scripts, trust, release age, audits

Read this when an install prints "Blocked postinstall", before adding a
package to `trustedDependencies`, when setting up install safety for a
project or CI, or when running a template or a one-off CLI from the
registry. Facts checked on Bun 1.5.0.

## Contents

- Lifecycle scripts and trust
- Minimum release age
- Security scanner
- `bun audit`
- Reviewing an upgrade
- Code that runs during setup
- Default settings for a project
- Errors and fixes

## Lifecycle scripts and trust

1. **The project's own lifecycle scripts run; a dependency's run only when
   trusted.** An install prints `Blocked N postinstalls. Run bun pm
   untrusted for details.` and skips them.
2. **Bun has a default allow list** of about 366 well-known packages
   (`bun pm default-trusted` prints it). It applies only to packages from
   the npm registry: a `file:`, `link:`, git or GitHub dependency is never
   trusted by default, even with a listed name.
3. **`trustedDependencies` replaces the default list.** Writing
   `"trustedDependencies": ["my-native-dep"]` stops `esbuild` and `sharp`
   from running their scripts unless they are listed too. `[]` trusts
   nothing.
4. **Read a script before trusting it.** `bun pm untrusted` lists the
   blocked packages with their scripts. Then `bun pm trust <name>` runs the
   script and records the name; `--dry-run` shows what would run.
   Trusting a package does not trust its dependencies.
5. **A needed script that was blocked** shows up later as
   `could not determine executable to run for package` or `ENOEXEC`. Trust
   that package; do not trust everything with `--all`.
6. `--ignore-scripts` (or `[install] ignoreScripts = true`) skips all
   scripts, the project's own and trusted ones included. Use it for
   untrusted checkouts.
7. `bun ci` runs trusted scripts only for packages it actually installs.

## Minimum release age

A newly published version is where a hijacked package shows up first.
Refusing versions younger than a few days avoids most of them.

```toml
[install]
minimumReleaseAge = 259200            # seconds, or a string such as "3d"
minimumReleaseAgeExcludes = ["@myorg/internal"]
```

1. Default: off. The number is in **seconds**; unit strings (`"3d"`,
   `"90m"`, `"2 weeks"`) work. The command-line form is
   `--minimum-release-age <n>` and `--minimum-release-age-excludes a,b`
   (it replaces the `bunfig.toml` list).
2. It applies to direct and transitive dependencies when they are
   resolved; versions already in `bun.lock` stay.
3. `bun add <pkg>` picks the newest version old enough. An explicit too
   new version fails: `No version matching "1.5.0" found for specifier
   "@types/bun" (blocked by minimum-release-age: 259200 seconds)`.
4. **Excluding a package does not exclude its exact-pinned companions.**
   `@types/bun` pins `bun-types` of the same version: exclude both, or the
   install still fails.
5. Exclusions take names or exact versions (`"pkg@1.2.3"`); ranges are
   ignored with a warning.
6. **Right after a Bun release the matching `@types/bun` is blocked too.**
   Upgrading Bun on purpose is a reason to exclude it for that one command:
   `bun add -d @types/bun@1.5.0 --minimum-release-age-excludes
   @types/bun,bun-types`. Do not remove the setting to get past it.
7. Check publish times with `bun info <pkg> time` when a resolve looks
   wrong.

## Security scanner

1. `[install.security] scanner = "<package>"` (or a path to a module)
   makes every install send the package list to the scanner. The module
   exports `scanner: Bun.Security.Scanner = { version: "1", async scan({
   packages }) { ... } }` and returns advisories with `level: "fatal" |
   "warn"`.
2. `fatal` aborts the install with exit 1 and leaves `package.json`
   unchanged.
3. **`warn` without a terminal also cancels**: in CI and agent shells the
   install prints `Security warnings found. Cannot prompt for confirmation
   (no TTY).` and exits 1. Expect it in automation.
4. `bun pm scan` scans the existing lockfile with the configured scanner
   and exits 1 on advisories.
5. A configured scanner turns auto-install off.

## `bun audit`

1. `bun audit` reads `bun.lock`, asks the registry's advisory service and
   changes nothing. It exits 1 when vulnerabilities remain after the
   filters, and also when the registry cannot be reached.
2. Filters (command line only): `--audit-level=high`, `--prod` (skip dev
   dependencies), `--ignore <GHSA id>` (repeatable). `--json` prints the
   raw report: `--audit-level` and `--ignore` do not filter it, `--prod`
   does; all of them decide the exit code.
3. `bun audit fix` moves to the lowest safe versions inside the ranges and
   rewrites exact pins in `package.json`; `--dry-run` shows the plan.
4. Use `bun audit --audit-level=high` as the CI gate. `bun outdated` exits
   0 and is not a gate.

## Reviewing an upgrade

1. `bun pm diff <pkg> [version]` shows what changed in a package and flags
   new install scripts, `child_process`, `eval` and network use. Read it
   before taking a major upgrade of a package that runs code at install or
   at startup.
2. `bun why <pkg>` explains why a vulnerable transitive package is there,
   so the fix goes to the right parent.

## Code that runs during setup

1. **`bunx <pkg>` downloads and runs code.** Pin the version
   (`bunx pkg@1.2.3`) and keep the minimum release age in effect
   (`bunx --minimum-release-age 3d`). `bunx --trust` trusts the package
   and all its dependencies: avoid it.
2. **`bun create <template>` runs code**: an npm template runs a
   `create-*` package, and a repository template runs its `bun-create`
   pre- and postinstall commands and its own `postinstall`. For a template
   you have not read: `bun create <template> --ignore-scripts --no-git`,
   read it, then install.
3. **Auto-install fetches `latest`** for an unknown import. Keep it off in
   projects ([runtime.md](runtime.md)).
4. **Macros run at build time** with full access. Bun refuses a macro
   call written inside `node_modules`, but runs a macro that project code
   imports from a package: review both like any build script, or pass
   `--no-macros` ([bundler.md](bundler.md)).

5. **A skill, a plugin or an MCP server** is code from outside as well:
   `references/security/skills-and-tools.md`.

## Default settings for a project

`templates/bun/bunfig.toml` holds these defaults:

```toml
[install]
auto = "disable"
minimumReleaseAge = 259200
```

Add `trustedDependencies` to `package.json` only with the packages whose
scripts were read, and run `bun audit` in CI. `scripts/bun/audit-project.ts`
reports a project that lacks them.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Blocked N postinstalls` | Dependency not trusted | Read `bun pm untrusted`, then `bun pm trust <name>` |
| A native package stopped building after adding one trusted name | The list replaced the defaults | List the default packages you need as well |
| `could not determine executable to run for package` | Its postinstall never ran | Trust that package |
| `blocked by minimum-release-age` | Version too new | Wait, pick an older version, or exclude it on purpose |
| Still blocked after excluding a package | Exact-pinned companion is not excluded | Exclude the companion too |
| `Cannot prompt for confirmation (no TTY)` | Scanner warning in CI | Resolve the advisory or change its level in the scanner |
| `bun audit` fails in CI without findings | Registry unreachable | Retry; do not mark it as passed |
