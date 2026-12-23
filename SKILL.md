---
name: typescript-fullstack-developer
description: 'Rules, templates and check scripts for full-stack TypeScript (tfd): Bun, Hono, Zod, Drizzle, Better Auth, Vite, Vitest, React, TanStack Router, Base UI, CSS, accessibility, PWA, Oxlint, architecture, specifications and proofs. Use when planning, writing, reviewing, testing or debugging code or configuration of a TypeScript project, also when no tool is named, or when the user mentions tfd.'
license: MIT
compatibility: Scripts need Bun. Model checking needs Quint (npm) and Java 17 or newer. Scripts that compare with a base branch need git.
metadata:
  version: "0.2.0"
---

# TypeScript full-stack developer (tfd)

1. Look at the project first: its tools, versions and rules. They win over
   this skill when the two disagree; say so when it happens.
2. Pick the topics the task touches and read the overview of each before
   planning or writing. Its table names a file for each kind of task: open
   the one that fits too, since the overview alone lacks the procedure.
   Open the files one at a time and to the end: the output of a command that
   prints several is cut, and the cut is easy to miss.
   A feature across database, API and page starts with `methodology` and
   `architecture`, then the topic of each side.
3. Copy a template instead of writing from scratch, and edit the place
   marked `SUBJECT`.
4. Run a script with Bun when the task needs it. Before its first run read
   its header: what it does and changes. `assets/security/script-powers.json`
   lists each one that writes, starts programs, loads project code or uses
   the network. `--help` prints the usage.

Paths such as `templates/<topic>/` start at the folder of this file. The
facts are for the newest release of each tool and name the version.

## Topics

| Topic | Read it for |
| --- | --- |
| **Method** | |
| [methodology](references/methodology/overview.md) | Starting a feature, fix or refactoring; a missing specification; what to test and how much |
| [architecture](references/architecture/overview.md) | Where code belongs, slices, packages, contracts, decisions; a feature across database, API and page |
| [formal-verification](references/formal-verification/overview.md) | Invariants, property tests, races, retries, protocol models |
| [quality-gates](references/quality-gates/overview.md) | Check scripts, module boundaries, exceptions, CI; a check about to be weakened |
| **Language and tools** | |
| [typescript](references/typescript/overview.md) | Types, `tsconfig`, modules, errors, async code; a type error or a cast |
| [bun](references/bun/overview.md) | Runtime, packages, workspaces, `bun test`, bundling |
| [lint-format](references/lint-format/overview.md) | Oxlint, Oxfmt, Git hooks, a move from ESLint or Prettier |
| [vite](references/vite/overview.md) | Dev server, build, plugins, environment variables |
| [vitest](references/vitest/overview.md) | Unit and browser tests, mocks, coverage, flaky or slow tests |
| **Server** | |
| [hono](references/hono/overview.md) | HTTP routes, middleware, errors, streaming, the typed client |
| [zod](references/zod/overview.md) | Schemas, parsing input at the borders |
| [database](references/database/overview.md) | Drizzle, SQLite, Postgres, migrations, transactions |
| [auth](references/auth/overview.md) | Sign-in, sessions, passkeys, permissions, CSRF |
| [security](references/security/overview.md) | Input from strangers, given URLs, uploads, secrets; installing a skill or plugin; a security review |
| [observability](references/observability/overview.md) | Logs, errors, traces, health; a failure in production |
| **Front end** | |
| [react](references/react/overview.md) | Components, state, effects, forms, server data |
| [routing](references/routing/overview.md) | Pages, links, URL state, guards, focus after navigation |
| [shadcn-base-ui](references/shadcn-base-ui/overview.md) | Buttons, fields, dialogs, menus and themes on Base UI |
| [css](references/css/overview.md) | Styles, tokens, layout, dark mode, motion |
| [accessibility](references/accessibility/overview.md) | WCAG, keyboard, focus, axe, the audit of a page |
| [pwa](references/pwa/overview.md) | Install, offline, service worker, push, device features |
