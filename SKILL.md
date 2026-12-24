---
name: typescript-fullstack-developer
description: 'Working order and traps for full-stack TypeScript (tfd). Use when starting any edit, test, review or answer in a TypeScript project, also when the task is small, urgent or only configuration and names no tool. Covers Bun, Hono, Zod, Drizzle, Better Auth, Vite, Vitest, React, TanStack Router, Base UI, CSS, accessibility, PWA, Oxlint, CI, security, architecture, specifications and proofs. Also on the word tfd.'
license: MIT
compatibility: Scripts need Bun and git. Model checking needs Quint (npm) and Java 17 or newer.
metadata:
  version: "0.5.0"
---

# TypeScript full-stack developer (tfd)

1. **Look.** Read the code the task names, its callers, and what states its
   rules: comments, README, tests, configuration. The project's tools,
   rules and versions win over this skill; offer help to upgrade separately.
2. **Check the traps** below. They settle most tasks. Open a topic, one file at a
   time and to its end, only for what they do not settle.
3. **See it fail.** Reproduce a fault and find its cause before the first edit.
   Measure speed; read the installed declarations of a library.
4. **Make the smallest change that is right.**
   - A review or a question gets an answer and no edits.
   - A hole in a line you rewrite is closed with it. Asked to drop a check, cast,
     open access or risk data, also in a hurry: keep the protection, fix the cause.
   - Input, settings and commands that work today still work, also with no argument.
     An optional value may be left out.
   - Bad input ends in an error, never in `NaN`, `undefined` or a silent default. A cast
     checks nothing.
   - No new library, layer or option for one use.
5. **Prove it.** Run the types, the tests and the thing itself, with bad
   and odd input. A repaired fault gets a test that always fails without the
   repair. A new check is a step of the CI workflow.
6. **Read your diff,** and take back each line that does not serve the request.
7. **Report briefly:** the cause and why the tests missed it, what changed, what you
   ran, the rules you chose where the request was silent. When you did not do what
   was asked, say so, why it cannot work and what it would have caused here, with an
   example. Name the holes and contradictions left, and what the owner must do, such
   as run a migration. An improvement is a line here, not built.

Read a script's header before you run it. Copy only needed lines of a template.

## Traps

- **Borders.** Bodies, queries, variables, files, rows and other services' answers are
  `unknown` until checked. A body that is no JSON gets 400. A border in use keeps
  accepting unknown keys, and a changed type in both forms. Coercion turns `""` and
  `null` into numbers: match the text first. `fetch` does not throw on 500: check
  `ok`.
- **Zod 4.** `z.coerce.boolean()` reads "false" as true: use `z.stringbool()`, with a
  default if optional; drop empty values first. `error.issues`, not `error.errors`; no
  `ctx.path`; spread shapes, not `merge`.
- **Files.** Route parameters come decoded, `%2F` too. What is no regular
  file is a 4xx: a folder, a NUL, a separator, too long. Resolve, follow links,
  compare with the root plus a separator. Encode a name in a header, `'()*` too:
  `filename*=UTF-8''...`. A given URL may lead inside the network, also by redirect.
- **Sessions.** With cookies an open origin lets any site act as the user, and
  browsers refuse `*`: list exact origins. Any script reads localStorage. Trust a
  webhook by the signature of its raw body.
- **Database.** Read the query plan. Index the filter, then the sort order, id last;
  select the page, then join. In a deploy old and new code run together: each schema
  serves both; drop a column once no code that may run uses it. A mock proves no SQL:
  use a real engine, with rows of another owner.
- **Jobs.** A stopped job leaves no error: alarm on an overdue run.
- **React.** Compute what follows from props or state, keep an id, no copy, reset with
  a `key`. Answers come out of order. A form action resets uncontrolled inputs: lock
  them while it saves.
- **State.** A tagged union, each variant with its data. A store tells subscribers
  each state.
- **Browser.** `showModal()` brings focus and Escape, an `auto` popover Escape. Anchor
  it with `position-area` under `@supports`; set `display` only under `:popover-open`,
  or it stays. Close a menu on a choice. Check contrast per theme.
- **Types.** Vite does not check them, nor `tsc --noEmit` on a root of `references`.
  `!` and `as` hide the fault.
- **Tests.** Expect what the rule says, not what the code does: if they differ, tell
  the owner. Test the failed write and the edge of each limit. Break the code once: a
  test must fail. A check with nothing to check fails; no dummy script.
- **Dev server.** `allowedHosts: true` or an open origin gives any page the source and
  the proxied API. Name the one host, even if asked for `true`.

## Topics

[accessibility](references/accessibility/overview.md) · [architecture](references/architecture/overview.md) · [auth](references/auth/overview.md) · [bun](references/bun/overview.md) · [css](references/css/overview.md) · [database](references/database/overview.md) · [formal-verification](references/formal-verification/overview.md) · [hono](references/hono/overview.md) · [lint-format](references/lint-format/overview.md) · [methodology](references/methodology/overview.md) · [observability](references/observability/overview.md) · [pwa](references/pwa/overview.md) · [quality-gates](references/quality-gates/overview.md) · [react](references/react/overview.md) · [routing](references/routing/overview.md) · [security](references/security/overview.md) · [shadcn-base-ui](references/shadcn-base-ui/overview.md) · [typescript](references/typescript/overview.md) · [vite](references/vite/overview.md) · [vitest](references/vitest/overview.md) · [zod](references/zod/overview.md)
