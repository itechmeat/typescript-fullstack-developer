# typescript-fullstack-developer

[![Checks](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml/badge.svg)](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An agent skill for full-stack development in TypeScript. It gives a coding
agent rules with their reasons, templates that pass their own checks and
scripts that find what a review misses, for 19 sides of the work: from the
compiler options to authentication, migrations and offline use.

It follows the [Agent Skills format](https://agentskills.io/specification),
so any agent that reads the format can use it.

## Why

A coding agent writes TypeScript that looks right. It also adds a cast to
silence the compiler, uses an API that was removed two versions ago, and
writes twenty tests that repeat the code. This skill works against that:

- **Evidence before code.** Say what must hold, then prove it with the
  cheapest thing that can: a type, a law over generated input, a model of a
  protocol. Example tests cover what is left.
- **Every check is shown to fail.** A check that was never red proves
  nothing. The skill holds its own scripts to the same rule.
- **Current versions.** Each topic was checked against a named release of
  its tool. The list is in [`maintenance/tools.json`](maintenance/tools.json).
- **Small context.** `SKILL.md` is only a router. The agent loads the
  overview of one topic, then the one or two files the task needs.

## Install

Clone the repository into the skills folder of your agent. The folder must
be named `typescript-fullstack-developer`.

For Claude Code:

```bash
git clone https://github.com/itechmeat/typescript-fullstack-developer.git \
  ~/.claude/skills/typescript-fullstack-developer
```

For another agent, use the skills folder its documentation names, or make a
link to one clone. To update, run `git pull` in that folder.

The rules and most templates need no installation. The scripts need
[Bun](https://bun.sh). Model checking also needs Quint and Java 17 or newer:
[`references/formal-verification/tooling.md`](references/formal-verification/tooling.md).

## Use

The agent opens the skill by itself when a task fits. You can also name it:

```text
Use the typescript-fullstack-developer skill. Add an endpoint that cancels an
order, with the migration and the page.
```

The scripts also run without an agent, for example over the current project:

```bash
bun ~/.claude/skills/typescript-fullstack-developer/scripts/typescript/escape-hatch-scan.ts --help
```

## Topics

| Topic | Covers |
| --- | --- |
| `typescript` | The language: types, compiler options, modules, errors, async code, review |
| `formal-verification` | Statements of what must hold and the checks that prove them: types, property tests, protocol models |
| `methodology` | Spec-driven, domain-driven and test-driven development, and how much to test |
| `quality-gates` | Check scripts that fail closed, module boundaries, exceptions and ratchets, the pipeline of checks |
| `bun` | The runtime, package manager, bundler and test runner |
| `lint-format` | Oxlint and Oxfmt |
| `zod` | Schemas and validation at the borders |
| `hono` | HTTP APIs |
| `vite` | Front-end tooling |
| `vitest` | Testing |
| `react` | User interfaces |
| `shadcn-base-ui` | Components the shadcn way on Base UI with plain CSS |
| `pwa` | Progressive web apps: manifest, service worker, offline, push, device capabilities |
| `css` | Modern CSS: layers, tokens, intrinsic layout, state without scripts, motion, CSS Modules |
| `database` | Relational data: schema, queries, migrations, SQLite and Postgres |
| `routing` | Routes of a client-rendered React application, typed search params, guards |
| `auth` | Authentication, sessions and authorization across the front end, the API and a PWA |
| `observability` | Logs, errors, traces and metrics on the server and in the browser |
| `architecture` | The shape of a system: slices, packages, contracts, decision records, evolution |

The skill targets the newest released version of every tool. A fact that
depends on a version names the version it was checked against.

The defaults are Bun, Hono, Zod, Drizzle, Better Auth, Vite, Vitest, React,
TanStack Router, Base UI with plain CSS, Oxlint and Oxfmt. The rules of your
project win over the rules of the skill when they disagree.

## State

This is an early version. The scripts and templates are checked by running
them. The scenarios in `evals/` have not yet been run through an automated
harness, and real push services, external login providers and browsers other
than Chromium were not part of the checks.

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Maintainers](MAINTAINERS.md) · [Security policy](SECURITY.md) · [MIT License](LICENSE)
