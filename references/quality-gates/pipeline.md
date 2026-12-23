# The pipeline of checks

Read this when putting the checks of a project together: which run when,
in what order, locally and in the build service, and how to keep that
fast and trustworthy.

The lint and format part of the gate, with its hook and workflow
templates, is in [../lint-format/gate.md](../lint-format/gate.md). This
file covers the whole set.

## Contents

- One entry point
- The order
- Tiers
- What runs where
- The build service
- Speed
- Reading a failure
- The report of a run
- Before saying it is ready
- Mistakes

## One entry point

A project has one command that means "everything a merge requires", as a
script of `package.json`, and a small number of named parts of it. The
developer, the agent and the build service call these scripts and nothing
else. A hook runs the tools of the fast parts on the staged files.

```json
{
  "scripts": {
    "verify:fast": "bun run format:check && bun run lint:check && bun run typecheck",
    "verify": "bun run verify:fast && bun run verify:structure && bun run test",
    "verify:full": "bun run verify && <slow checks: models, end-to-end, build>"
  }
}
```

- **No script is named `check`, `lint` or `fmt`.** Bun 1.5 runs a script
  of that name in place of its built-in command
  ([../bun/runtime.md](../bun/runtime.md)). The parts are `format:check`
  and `lint:check` from the topic `lint-format`
  ([../lint-format/setup.md](../lint-format/setup.md)), and `typecheck`
  from the topic `typescript`
  ([../typescript/compiler-config.md](../typescript/compiler-config.md),
  "The type check command"). `verify:structure` runs the layer check and
  the check scripts of the project; leave it out of `verify` only while
  there is none.
- Every part is called as `bun run <script>`. `test` is the script of the
  package's one test runner: `bun test` for code that runs on Bun,
  `vitest run` for a Vite front end.
- The build service does not spell out its own list of commands. It
  calls `verify` or `verify:full`. Two lists drift, and then a change
  passes locally and fails in the build, or the other way round, which is
  worse. A job adds its own step only for what one script cannot do,
  such as test shards and the merge of their reports, and says so.
- Each script exits non-zero when any part fails. A chain with `;` or a
  wrapper that prints a failure and continues is not a gate.
- A new check is added to the script, not to the service configuration.

## The order

Cheapest and most certain first, so a failure arrives early and is about
one thing:

1. **Format check.** Seconds, no judgement.
2. **Lint.** Seconds.
3. **Type check.** Bun and bundlers run code without checking types, so
   this step is the only place the types are checked.
4. **Structure checks.** The layer check, the check scripts of the
   project, ratchets.
5. **Tests and laws.** The suite the author runs.
6. **Slow evidence.** Model checks, the few end-to-end journeys, a full
   mutation run where one is kept.
7. **Build and packaging**, where the project ships an artefact.

Stop at the first failing step locally. In the build service, steps that
do not depend on each other may run side by side, so one run reports
everything that is wrong.

## Tiers

| Tier | Contains | Runs | Budget |
| --- | --- | --- | --- |
| fast | Format, lint, type check | After every edit, by the author or the agent | Seconds |
| standard | Fast, plus structure checks and the tests | Before every commit or push | Under a minute or two |
| full | Standard, plus the slow evidence and the build | In the build service, and before a merge | Minutes |

- Each tier contains the one before it. A change that passes the full
  tier has passed the fast one.
- An agent is given the fast tier as its one-step check: one command, a
  clear pass or fail, the same answer every time. Without it an agent
  reports success it has not seen.
- When the standard tier outgrows its budget, make it faster or move the
  slow part to the full tier. Do not let it become something people skip.
- Selecting tests by the files a change touches is an optimisation of the
  tiers before the full one. The full tier runs everything.

## What runs where

- **Git hook before a commit:** the fast checks on the staged files.
  Never the test suite: a slow hook is bypassed.
- **Before a push or a pull request:** the standard tier, by the author.
- **Build service on every change:** the full tier, from a clean
  checkout, with the lockfile frozen.
- **On a schedule:** what is too slow for every change and what depends
  on the outside world (dependency advisories, links).

A hook is a convenience for the author. It can be bypassed, so it is
never the gate. The gate is the build service, and the merge is blocked
on it.

## The build service

- **Least privilege.** The default permission of a job is read-only.
  A job that needs more gets exactly that, on that job.
- **No stored credentials in the checkout** unless a step pushes.
- **Pin third-party steps to an immutable revision**, not a moving tag:
  `uses: actions/checkout@<full commit hash> # v7.0.1`. A tag can be moved
  to other code after the workflow was reviewed; a commit hash cannot.
  Take the hash of the newest release tag of the major from the
  repository of the action (an annotated tag points to a tag object:
  follow it to the commit), never from memory. The comment names the
  release, so an update tool and a reader see the version.
- **A clean, reproducible install.** The lockfile is frozen; a job that
  changes it fails. The versions of the runtime and the tools are pinned
  in the repository and read from there.
- **Triggers cover every input.** A path filter on a job includes
  everything the job reads: the sources, the configuration files, the
  root manifest and the lockfile.
- **Untrusted changes get no secrets.** A change from outside the team
  runs the checks without access to deployment credentials.
- **The job fails when the checks fail.** No step that is allowed to
  fail, no check whose result is only uploaded as a report.
- **Caches are keyed by what they depend on** (the lockfile, the tool
  version). A cache that outlives its key produces passes that cannot be
  reproduced.

The workflow syntax belongs to the service in use. Read its current
documentation; do not write it from memory.

## Speed

- Measure before optimising: the duration of each step, from the logs of
  real runs.
- The usual gains, in order: do not install what the job does not need,
  cache the dependency store, run independent steps side by side, split a
  long suite across runners.
- A step that cannot block must not be the slowest step of a blocking
  job.
- Do not buy speed with trust: no skipped steps on "small" changes, no
  retries that hide a flaky check.

## Reading a failure

1. Read the first failing step and its first error. Later errors are
   often consequences.
2. Reproduce it locally with the same command. A failure that cannot be
   reproduced is first a question about the difference between the two
   environments: versions, a clean install, the operating system, the
   order of the tests.
3. Decide which is wrong: the code, the check, or the environment. Say
   which in the report.
4. Fix the cause. Do not rerun until it passes; a check that passes on
   the third try has told you it is not deterministic.

## The report of a run

When reporting that the checks pass, give for each tier that was run the
command and the result as printed, including the counts ("212 files
checked", "48 pass"). A tier that was not run is named as not run. "All
checks pass" without the commands is a claim, not a report.

## Before saying it is ready

After the last change, in a fresh shell, run the documented way of
installing and starting the project, exactly as the documentation gives
it. Scripts and lockfiles change, and every gate can be green while the
first command a newcomer types fails. No gate covers the documentation
unless one is written for it; where the start command matters, make it a
step of the full tier.

## Mistakes

- Two lists of commands, one in the scripts and one in the service.
- A hook that runs the whole suite, and a team that commits with the hook
  off.
- A job with write permission to everything because one step needed it.
- A path filter that forgets the lockfile, so a dependency change skips
  the checks.
- A check marked as allowed to fail "for now".
- A flaky test handled by a retry.
- Reading the green badge as proof of a property that no step checks.
