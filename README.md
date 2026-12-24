# TypeScript FullStack Developer skill

[![Checks](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml/badge.svg)](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An agent skill for full-stack development in TypeScript that asks for evidence
before code: types first, then laws that hold for every input, and formal
verification where a mistake is expensive. It gives a coding agent rules with
their reasons, templates that pass their own checks and scripts that find what a
review misses, for 21 sides of the work: from the compiler options to
authentication, migrations and offline use.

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
- **Small context.** `SKILL.md` is one page: a working order and the traps that
  agents fall into. It settles most tasks. The 21 topics behind it are a reference
  book that the agent opens only when the page is not enough.

## Install

```bash
npx skills add itechmeat/typescript-fullstack-developer
```

The [skills.sh](https://skills.sh) installer finds your agents and puts the
skill where they read it. The scripts of the skill need [Bun](https://bun.sh).

Nothing has to be run after the install. A copy that asks for it is not this
skill: `SECURITY.md` says how to compare a copy with the release. What each
script can do is listed in
[`assets/security/script-powers.json`](assets/security/script-powers.json).

A linter, a type check or a test runner that walks the whole repository also reads
the installed copy and can turn red: exclude its folder, as
[`existing-project.md`](references/methodology/existing-project.md) says.

## Use

The agent opens the skill by itself when a task fits. You can also name it:

```text
Use the typescript-fullstack-developer skill. Add an endpoint that cancels an
order, with the migration and the page.
```

## In an existing project

The project wins. Its rules, tools and versions go before the skill, its templates are
for new parts, and the findings of its scripts are questions. On an older version of a
tool the agent writes for that version and can help with the upgrade as a separate
change. To set this up, ask the agent:

```text
Bring the typescript-fullstack-developer skill into this project: read its
references/methodology/existing-project.md and propose the lines for our AGENTS.md.
```

## Topics

| Topic | Covers |
| --- | --- |
| `typescript` | The language: types, compiler options, modules, errors, async code, review |
| `formal-verification` | Statements of what must hold and the checks that prove them: types, property tests, protocol models |
| `methodology` | Spec-driven, domain-driven and test-driven development, how much to test, and whether the tests notice a mistake |
| `quality-gates` | Check scripts that fail closed, module boundaries, exceptions and ratchets, the pipeline of checks |
| `bun` | The runtime, package manager, bundler and test runner; projects that install with pnpm |
| `lint-format` | Oxlint and Oxfmt, Git hooks, the move from ESLint and Prettier |
| `zod` | Schemas and validation at the borders |
| `hono` | HTTP APIs: routes, middleware, errors, streaming, the typed client |
| `vite` | Front-end tooling: dev server, build, plugins, environment variables |
| `vitest` | Unit and browser tests, mocks, coverage, the size of a suite |
| `react` | User interfaces: components, state, forms, server data, loading speed, view transitions, dates and numbers for people |
| `shadcn-base-ui` | Components the shadcn way on Base UI with plain CSS |
| `pwa` | Progressive web apps: manifest, service worker, offline, push, device capabilities |
| `css` | Modern CSS: layers, tokens, intrinsic layout, state without scripts, motion, touch, CSS Modules |
| `accessibility` | WCAG 2.2 AA: patterns that keep the focus, axe in tests, the audit of a running page |
| `database` | Relational data: schema, queries, migrations, backups, SQLite and Postgres |
| `routing` | Routes of a client-rendered React application, typed search params, guards |
| `auth` | Authentication, sessions and authorization across the front end, the API and a PWA |
| `security` | Input near commands and files, requests to given addresses, webhooks, secrets, skills from outside |
| `observability` | Logs, errors, traces and metrics on the server and in the browser |
| `architecture` | The shape of a system: slices, packages, contracts, decision records, evolution, dead code and copies |

The skill targets the newest released version of every tool. A fact that
depends on a version names the version it was checked against.

The defaults are Bun, Hono, Zod, Drizzle, Better Auth, Vite, Vitest, React,
TanStack Router, Base UI with plain CSS, Oxlint and Oxfmt. A project that installs with
pnpm keeps it, and Bun runs its code. The rules of your
project win over the rules of the skill when they disagree.

## State

This is an early version.

**What was checked.** The scripts and templates are checked by running them, and the
scanners also by running them over open projects of other people: a scanner that calls
correct code a fault is broken too.

**Whether it helps.** On the text of 0.3.0 agents did 77% of the tasks right with the
skill and 63% without it, on 30 tasks and four models. That is less than the margin
fixed before the runs, so the effect counts as not proven, and runs with the skill take
longer. [How the skill is evaluated](maintenance/evaluation.md) has the method, the
criteria, the models and the numbers.

**What was not checked.** Browser checks ran in Chromium, and some of the topic `css` in
Firefox too. Safari, phones, screen readers, real push services and external login
providers were not part of the checks.

**What is not covered.** Server-rendered React frameworks: the topics `react` and
`routing` are about applications that render in the browser. Acting as an OAuth provider
for others, and a guide for sign-in through an outside identity provider.

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Maintainers](MAINTAINERS.md) · [Security policy](SECURITY.md) · [MIT License](LICENSE)
