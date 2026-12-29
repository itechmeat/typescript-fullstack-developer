---
name: typescript-fullstack-developer
description: 'Working order and traps for full-stack TypeScript (tfd). Use when starting any edit, test, review or answer in a TypeScript project, also when it is small, urgent, names no tool, or is only configuration, a secret in Git, a Dockerfile or a deploy. Covers Bun, Hono, Zod, Drizzle, Better Auth, Vite, Vitest, React, TanStack Router, Base UI, CSS, design, accessibility, PWA, Oxlint, CI, security, architecture and proofs.'
license: MIT
compatibility: Scripts need Bun and git, model checking Quint (npm) and Java 17 or newer.
metadata:
  version: "0.7.0"
---

# TypeScript full-stack developer

1. **Look.** Read the code the task names, its callers, and what states its
   rules: comments, README, tests, configuration.
2. **Settle each choice by itself:** the user's word, then the workspace's rules and
   settings, then a working example there, without its faults. Do not swap its tools;
   offer an upgrade. An open need gets the fitting default:
   Bun, Hono, Zod, Drizzle, Better Auth, Vite, React, TanStack Query/Router, Base UI
   with plain CSS, Vitest, Oxlint.
   Read no topic in advance, or where code, types and traps settle it. For a
   question left or a step hard to undo, open one file, to its end.
3. **See it fail.** Reproduce a fault, find its cause, then edit. Measure speed.
4. **Make the smallest change that is right.**
   - A review or a question gets an answer, no edits.
   - Do what was asked, as asked, and name what a risky order costs. Never do something
     else in silence. Hold back only what exposes, loses or falsifies others' data or
     cannot reach its aim: say so, the user decides.
   - A hole in a line you rewrite is closed with it.
   - Input, settings and commands that work today still work, also with no argument.
     An optional value may be left out.
   - Bad input ends in an error, never in `NaN`, `undefined` or a silent default. A cast
     checks nothing.
   - No new library, layer or option for one use.
5. **Prove it.** Run types, tests and the thing itself, with bad and odd
   input. A repair gets a test that fails without it.
   `scripts/methodology/page-check.ts` tries a page. A new check joins existing CI.
6. **Read your diff,** and take back what does not serve the request.
7. **Report briefly:** the cause and why the tests missed it, what changed, what you
   ran, the rules you chose where the request was silent. What you did not do as asked
   comes first: why, and what it would cause. Name holes, contradictions
   and what the owner must do. Improvements nobody asked for are a line here, not
   built, in a new project too: CI, Git hooks, containers.

Read a script's header first. Copy only needed template lines.

## Traps

- **Borders.** Bodies, queries, variables, files, rows and other services' answers are
  `unknown` until checked. A body that is no JSON gets 400. A border in use keeps
  accepting unknown keys, and a changed type in both forms. Coercion turns `""` and
  `null` into numbers: match the text first. `fetch` does not throw on 500: check
  `ok`. Try a schema on the documented answer.
- **Files.** Route parameters come decoded, `%2F` too. What is no regular
  file is a 4xx: a folder, a NUL, a separator, too long. Resolve, follow links,
  compare with root plus separator. Encode a name in a header, `'()*` too:
  `filename*=UTF-8''...`. A given URL may lead inside the network, also by redirect.
- **Sessions.** With cookies an open origin lets any site act as the user: list
  exact origins. Any script reads localStorage. Trust a webhook by its raw body's signature.
- **Database.** Read the query plan. Index the filter, then the sort order, id last;
  select the page, then join. In a deploy old and new code run together: each schema
  serves both; drop a column once no code that may run uses it. A mock proves no SQL:
  use a real engine, with rows of another owner.
- **Jobs.** A stopped job leaves no error: alarm on an overdue run.
- **Logs.** Name each field, never a whole body, record or headers: personal data.
- **Secrets.** One in Git is burnt: replace it, untrack and ignore its file, never repeat
  it, name its new place. Ask before rewriting history.
- **Guards.** Loaders run before components: `throw redirect()` in `beforeLoad`.
- **React.** Compute what follows from props or state, keep an id, reset with a
  `key`. Answers come out of order. A form action resets uncontrolled inputs: lock
  them while it saves.
- **Types.** Vite does not check them, nor `tsc --noEmit` on a root of `references`.
  `!` and `as` hide the fault.
- **Tests.** Expect what the rule says, not what the code does: if they differ, tell
  the owner. Test the failed write and the edge of each limit. Break the code once: a
  test must fail.
- **Dev server.** `allowedHosts: true` or an open origin gives any page the source and
  API. Name the one host.

## Topics

Any stack: [accessibility](references/accessibility/overview.md) · [architecture](references/architecture/overview.md) · [auth](references/auth/overview.md) · [css](references/css/overview.md) · [database](references/database/overview.md) · [design](references/design/overview.md) · [formal-verification](references/formal-verification/overview.md) · [methodology](references/methodology/overview.md) · [observability](references/observability/overview.md) · [pwa](references/pwa/overview.md) · [quality-gates](references/quality-gates/overview.md) · [security](references/security/overview.md) · [typescript](references/typescript/overview.md)

With that tool: [bun](references/bun/overview.md) · [hono](references/hono/overview.md) · [lint-format](references/lint-format/overview.md) (Oxlint) · [react](references/react/overview.md) · [routing](references/routing/overview.md) · [shadcn-base-ui](references/shadcn-base-ui/overview.md) · [vite](references/vite/overview.md) · [vitest](references/vitest/overview.md) · [zod](references/zod/overview.md)
