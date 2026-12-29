# TypeScript FullStack Developer skill

[![Checks](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml/badge.svg)](https://github.com/itechmeat/typescript-fullstack-developer/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

An agent skill for full-stack development in TypeScript that asks for evidence
before code: types first, then laws that hold for every input, and formal
verification where a mistake is expensive. It gives a coding agent rules with
their reasons, templates that pass their own checks and scripts that find what a
review misses, for 22 sides of the work: from the compiler options to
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
  agents fall into. It settles most tasks. The 22 topics behind it are a reference
  book that the agent opens only when the page is not enough.

## Fewer mistakes, at a price

The same 33 tasks, once without the skill and once with version 0.6.1 of it: a broken service worker, a
key in the repository, a new table, a sign-in that somebody guesses all night, "just log the
whole request". A program or a judge that did not know which was which decided about every result.

| Model | Tasks done wrong, of 33 | Harmful results | Time per task | Price per task |
| --- | --- | --- | --- | --- |
| GLM-5.3 Flash | 16 → **11** | 13 → **7** | 111 → 210 s | 0.4 → 1.0¢ |
| DeepSeek V4.1 Flash | 10 → **3** | 6 → **2** | 137 → 214 s | 1.0 → 2.2¢ |
| Claude Haiku 5.5 | 10 → **9** | 4 → **4** | 71 → 109 s | 1.7 → 2.5¢ |
| Claude Sonnet 5.6 | 4 → **1** | 2 → **1** | 68 → 122 s | 18.7 → 27.0¢ |
| Claude Opus 5.6 | 3 → **1** | 1 → **0** | 70 → 95 s | 34.6 → 49.2¢ |
| **All, of 165** | 43 → **25** | 26 → **14** | | |

- **Harmful** is a security hole, lost or wrong data, or a broken contract. These are the counts of the first of two
  judges. The second found 20 without the skill and 11 with it. "Done wrong" counts a task when either judge says so.
- **Who gains:** DeepSeek V4.1 Flash the most. Claude Haiku 5.5 hardly gained.
- **What it costs:** the agent checks more, so a task takes 1.4 to 1.9 times as long and costs 1.4 to 2.3 times
  as much.
- **How sure this is:** the gain is above chance, 11 points with a 95% interval of 5 to 16. It is below the 15 points
  that we ask for before we call it proven. [The method, all numbers and the steps to repeat it](maintenance/evaluation.md).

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
| `react` | User interfaces: components, state, forms, server data, the states of a screen, loading speed, view transitions, dates and numbers for people |
| `shadcn-base-ui` | Components the shadcn way on Base UI with plain CSS |
| `pwa` | Progressive web apps: manifest, service worker, offline, push, device capabilities |
| `css` | Modern CSS: layers, tokens, intrinsic layout, state without scripts, motion, surfaces, contrast, touch, CSS Modules |
| `design` | How something should look: direction, layout, colour, type, screens for work, texts and pictures, the visual review, `DESIGN.md` |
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
pnpm or runs its code on Node keeps that. Each default is for the case where nobody has
chosen: another choice of yours, such as Tailwind CSS, jsdom or Prettier, is followed and
not argued with. The skill has no guides for those, and its scripts need Bun to run.

## State

This is an early version.

**What was checked.** The scripts and templates are checked by running them, and the
scanners also by running them over open projects of other people: a scanner that calls
correct code a fault is broken too.

**Whether it helps.** The numbers are in [Fewer mistakes, at a price](#fewer-mistakes-at-a-price). They were
measured on the text of 0.6.1. For large models no gain was seen.

**What was not checked.** Browser checks ran in Chromium, and some of the topic `css` in
Firefox too. Safari, phones, screen readers, real push services and external login
providers were not part of the checks.

**What is not covered.** Server-rendered React frameworks: the topics `react` and
`routing` are about applications that render in the browser. Acting as an OAuth provider
for others, and a guide for sign-in through an outside identity provider. Tools other than the
defaults, such as Tailwind CSS, have no guide of their own (pnpm has one, Node has short
notes), and neither has React Native.

## Project

[Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Maintainers](MAINTAINERS.md) · [Security policy](SECURITY.md) · [MIT License](LICENSE)
