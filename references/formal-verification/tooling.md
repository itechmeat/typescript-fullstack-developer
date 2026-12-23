# Tooling: install, run, troubleshoot

Read this when setting up the tools in a project, when a tool fails, or
when wiring the checks into the build.

## Contents

- What is needed
- Quint under Bun
- The scripts of this skill
- Starting a protocol folder
- Troubleshooting
- Other tools

## What is needed

| Level | Tool | Install | Check |
| --- | --- | --- | --- |
| types | TypeScript | already in the project | `bun run typecheck` |
| law, example | The test runner of the package, fast-check | `bun add -d fast-check` | `bun run test` |
| protocol | Quint | `bun add -d @informalsystems/quint` | `bunx --bun quint --version` |
| protocol | Java 17 or newer | from the system package manager | `java -version` |

Do not assume a tool is present. Run its check first. When Java or Quint
is missing and cannot be installed, say so and report the protocol
statements as not verified. Do not replace a model check with a simulation
and call it the same thing.

Use the newest released version of each tool in a new project, taken
from the registry at the time (`bun pm view fast-check version`), and pin
the exact versions of fast-check and Quint in `package.json`. A checker
that changes under the checks makes results incomparable.

The templates and scripts of this topic were last run against TypeScript
7.1, Bun 1.5, fast-check 5.0 and Quint 0.35. After an upgrade of one of
them, run the templates once in a scratch project before trusting an
example of this topic.

## Quint under Bun

- The `quint` program is a Node script. Under Bun without Node, run it as
  `bunx --bun quint ...`, or as
  `bun --bun node_modules/.bin/quint ...`.
- The first `quint run` downloads an evaluator and the first
  `quint verify` downloads the Apalache checker, together about 190 MB,
  into `~/.quint`. This needs network access once. In the build, cache
  that folder.
- `quint verify` starts a checker server on the fixed port 8822, on all
  network interfaces, for the time of the check. Run checks one at a time,
  never in parallel, and keep the port closed on a shared network.
- The checker writes the folders `_apalache-out` and `tmp` into the
  working directory. `verify-models.ts` runs it in a temporary folder.
  When calling `quint verify` by hand, add both names to `.gitignore`.
- The exit code of `quint verify` is 1 for a counterexample, for a wrong
  module or definition name and for a deadlock. Read the text: `[ok]`, or
  `[violation]` without `reached a deadlock`.
  `verify-models.ts` does this and reports everything else as
  INCONCLUSIVE.

## The scripts of this skill

Run them, do not load them into the context. `<skill>` is the folder of
this skill.

| Script | Purpose | Exit codes |
| --- | --- | --- |
| `scripts/formal-verification/verify-models.ts` | Runs every model check listed in `verification/<protocol>/checks.json` and gives each PASS, FAIL or INCONCLUSIVE | 0 all as expected, 1 some not, 2 input error |
| `scripts/formal-verification/weakening-scan.ts` | Lists changes that may have weakened a check, against a base branch | 0 none, 1 candidates, 2 input error |
| `scripts/formal-verification/drift-lock.ts` | Checks that the code of every critical path still has the digest its proofs were confirmed against; `--confirm <id>` runs the proofs and records the digest; `--base <ref>` lists the paths a change touches | 0 confirmed or listed, 1 findings or failed proofs, 2 input error |

```bash
bun <skill>/scripts/formal-verification/verify-models.ts --help
bun <skill>/scripts/formal-verification/weakening-scan.ts --help
```

The first needs Quint in the project and Java 17, the second needs git. Add them to `package.json`
so that people and the build use the same commands:

```json
{
  "scripts": {
    "verify:models": "bun <skill>/scripts/formal-verification/verify-models.ts",
    "verify:traces": "bun <skill>/scripts/formal-verification/verify-models.ts --save-traces && git add -N verification && git diff --exit-code -- verification",
    "verify:weakening": "bun <skill>/scripts/formal-verification/weakening-scan.ts --base origin/main"
  }
}
```

When the project must not depend on the location of the skill, copy the
two scripts into the project (for example into a `tools/verification/` folder)
and point the commands there.

## Starting a protocol folder

```bash
mkdir -p verification/<protocol> tests/verification/<protocol>
cp <skill>/templates/formal-verification/invariants.md  verification/<protocol>/
cp <skill>/templates/formal-verification/model.qnt      verification/<protocol>/
cp <skill>/templates/formal-verification/checks.json    verification/<protocol>/
cp <skill>/templates/formal-verification/trace-replay.test.ts tests/verification/<protocol>/
```

Then, in this order: fill `invariants.md`, rewrite the model, run the
checks until the exit code is 0, save the traces, rewrite the adapter of
the replay test, run `bun test`.

The saved traces are generated files: add `"verification/*/traces/**"` to
`ignorePatterns` of `.oxfmtrc.json` (`references/lint-format/formatter.md`).
The formatter would otherwise rewrite them, and `oxfmt --check` fails on
the files the checker wrote (Oxfmt 0.84.0).

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `env: 'node': No such file or directory` | `quint` was started without Node | Use `bunx --bun quint` |
| `input error: Quint is not installed` | No Quint in `node_modules` of the root or a folder above | `bun add -d @informalsystems/quint`, or pass `--root` |
| `input error: Java was not found` | No Java on PATH | Install Java 17 or newer |
| INCONCLUSIVE with `reached a deadlock` | No execution can take another step before `maxSteps` | When the protocol may end, add an action that changes nothing |
| INCONCLUSIVE with `Name '...' not found` or `module ... does not exist` | `name` or `main` in `checks.json` does not match the model | Fix the name |
| INCONCLUSIVE with a timeout | The world is too large | Lower the number of actors or values, not the steps that the witness needs |
| A witness is PASS | The bound is shorter than the shortest path to the situation, or a guard is never true | Raise `maxSteps`, or fix the model |
| A control is PASS | The rule under test is not what protects the statement | Rethink the rule or the statement |
| A scripted run fails at random | The run uses steps that pick arguments with `nondet` | Name the arguments in the run |
| A law fails only sometimes | A real counterexample that is rare | Replay it with the printed seed and path; for `fc.commands` also pass the printed `replayPath` in its options |
| A seeded fault is not caught | The generator or the sequences are too weak | See [generators.md](generators.md); for sequences [stateful-and-races.md](stateful-and-races.md) |
| A property test passes instantly whatever the code | `fc.assert` is not awaited | Add `await` |

## Other tools

Quint is the default here because its syntax is close to TypeScript and it
installs from npm. The same method works with TLA+ and its checkers; the
rules of [protocol-models.md](protocol-models.md) do not depend on the
language. Tools that derive a model from TypeScript code exist as well.
Use them to hunt for bugs, not as the source of the model: a model derived
from the code cannot disagree with it.
