---
name: typescript-fullstack-developer
description: 'Router of rules, templates and scripts for full-stack TypeScript (tfd), one topic per side: methodology and specifications, TypeScript types and tsconfig, formal verification (property tests, models in Quint), quality gates and CI, architecture and workspaces, Bun, Oxlint and Oxfmt (lint, format, Git hooks), Zod schemas, Hono APIs, database schemas and migrations (Drizzle, SQLite), authentication (Better Auth, sessions, passkeys, permissions), observability (logs, metrics, tracing), Vite, Vitest and browser tests, React components and data fetching, routing (TanStack Router, guards, URL state), shadcn-style components on Base UI, modern CSS and design tokens, progressive web apps (service worker, offline, push). Covers the newest released versions. Use when planning, writing, changing or reviewing code, tests or configuration in one of these areas, when starting a feature or a bug fix, when a type, lint, test or model check fails or is about to be weakened, or when the user mentions tfd.'
license: MIT
compatibility: Scripts need Bun. Model checking needs Quint (npm) and Java 17 or newer. Scripts that compare with a base branch need git.
metadata:
  version: "0.1.1"
---

# TypeScript full-stack developer (tfd)

This file is a router. The rules live in `references/<topic>/`, one folder
per topic. Read only what the task needs.

## How to use

1. Find the topics of the task in the list below. A task often has two:
   the method and a tool.
   A change that crosses the database, the API and the page starts with
   `methodology`, then `architecture`
   ([slices](references/architecture/slices.md) for the place of each part,
   [merging-topics](references/architecture/merging-topics.md) when a topic
   is new to the project), then the topic of each side, from the database to
   the page.
2. Read the `overview.md` of the topic first. It holds the rules that
   always apply and a table that says which other file to read for what.
   The other references are listed here so that each can be opened
   directly.
3. Copy a template from `templates/<topic>/` instead of writing from
   scratch. Every code template passes as copied, so the work starts from
   a green state. The place to edit is marked `SUBJECT`.
4. Run the scripts in `scripts/<topic>/` with Bun. Do not load them into
   the context. Each one prints its usage with `--help`.
5. The overview of a topic names every template, script and asset of that
   topic.
6. A topic that is not in the list has no rules here yet. Follow the
   conventions of the project and say that no rule of this skill applied.

The rules of the project win over the rules of this skill when they
disagree. Say so when it happens.

Every topic is written for the newest released version of its tool. A fact
that depends on a version names the version.

## Topics

### Methodology
Spec-driven, domain-driven and test-driven development as one method. Evidence comes before code, and it means types, laws and models first; example tests cover only what those leave open.
- Use it when: Starting a feature, a fix or a refactoring. A task with no written requirement. Deciding what proves a requirement and how many tests to write. A slow or noisy test suite. Handing work to an agent.
- Read first: [overview](references/methodology/overview.md). Then, as it directs: [change-loop](references/methodology/change-loop.md), [delegation](references/methodology/delegation.md), [domain-modeling](references/methodology/domain-modeling.md), [evidence-and-tests](references/methodology/evidence-and-tests.md), [spec-driven](references/methodology/spec-driven.md).

### TypeScript
Let the type checker refuse the wrong program: types that say what is true, parsers at the borders, no escape from the checker without a reason.
- Use it when: Writing, changing or reviewing TypeScript: types, compiler options, modules, errors, async code, names. A compile error that seems to need a cast. A `tsconfig` is created or changed, or TypeScript is upgraded.
- Read first: [overview](references/typescript/overview.md). Then, as it directs: [async](references/typescript/async.md), [compiler-config](references/typescript/compiler-config.md), [errors](references/typescript/errors.md), [escape-hatches](references/typescript/escape-hatches.md), [functions-and-generics](references/typescript/functions-and-generics.md), [modules](references/typescript/modules.md), [review](references/typescript/review.md), [style](references/typescript/style.md), [type-design](references/typescript/type-design.md).

### Formal verification
Say what must hold before writing the code, pick the cheapest check that could prove it wrong, and show that the check can fail.
- Use it when: A task changes behaviour and must say what has to hold and how it is checked. A check fails. A test, a model or a compiler option is about to be changed or removed.
- Read first: [overview](references/formal-verification/overview.md). Then, as it directs: [change-control](references/formal-verification/change-control.md), [conformance](references/formal-verification/conformance.md), [critical-paths](references/formal-verification/critical-paths.md), [end-to-end-proof](references/formal-verification/end-to-end-proof.md), [invariants](references/formal-verification/invariants.md), [property-testing](references/formal-verification/property-testing.md), [protocol-models](references/formal-verification/protocol-models.md), [stateful-and-races](references/formal-verification/stateful-and-races.md), [tooling](references/formal-verification/tooling.md), [type-level](references/formal-verification/type-level.md).

### Quality gates
Make every verdict true: check scripts that cannot pass without checking, module boundaries that a program enforces, exceptions that are owned and dated, and one pipeline that runs the same commands everywhere.
- Use it when: Writing or changing a check script, a guard or an architecture rule. A gate is green although something is wrong. Adding an import between layers or modules. Adopting a rule in a codebase that breaks it. Putting the checks of a project together locally and in the build service.
- Read first: [overview](references/quality-gates/overview.md). Then, as it directs: [boundaries](references/quality-gates/boundaries.md), [exceptions-and-ratchets](references/quality-gates/exceptions-and-ratchets.md), [pipeline](references/quality-gates/pipeline.md), [source-scanners](references/quality-gates/source-scanners.md), [writing-checks](references/quality-gates/writing-checks.md).

### Bun
Use Bun as the tool it is in version 1.5: freeze the lockfile outside development, gate on `bun check`, prefer a built-in over a package, and know the sharp edges before working around them.
- Use it when: A task runs, installs, tests, bundles, compiles or serves code with Bun, or moves a project from Node, npm or Jest to Bun. A Bun command, config file or built-in API behaves unexpectedly. A dependency may have a Bun built-in replacement.
- Read first: [overview](references/bun/overview.md). Then, as it directs: [bundler](references/bun/bundler.md), [data-and-storage](references/bun/data-and-storage.md), [delivery](references/bun/delivery.md), [executables](references/bun/executables.md), [files-and-processes](references/bun/files-and-processes.md), [fullstack](references/bun/fullstack.md), [http-server](references/bun/http-server.md), [node-compat](references/bun/node-compat.md), [packages](references/bun/packages.md), [runtime](references/bun/runtime.md), [supply-chain](references/bun/supply-chain.md), [test-doubles](references/bun/test-doubles.md), [testing](references/bun/testing.md), [types-and-modules](references/bun/types-and-modules.md), [utilities](references/bun/utilities.md), [websockets-and-fetch](references/bun/websockets-and-fetch.md).

### Lint and format
Let Oxlint and Oxfmt own the text of the code: every rule is an error or off, exceptions live in the configuration with a reason, and the same gate runs in the hook, locally and in CI.
- Use it when: Setting up or changing Oxlint or Oxfmt. A lint or format check fails. A rule is about to be turned off, lowered to a warning or silenced in a comment. A new rule has many findings. Git hooks and CI for these checks. Moving from ESLint, Prettier or Biome.
- Read first: [overview](references/lint-format/overview.md). Then, as it directs: [discipline](references/lint-format/discipline.md), [fixes-and-reports](references/lint-format/fixes-and-reports.md), [formatter](references/lint-format/formatter.md), [gate](references/lint-format/gate.md), [linter-config](references/lint-format/linter-config.md), [migration](references/lint-format/migration.md), [setup](references/lint-format/setup.md), [type-aware](references/lint-format/type-aware.md).

### Zod
One schema at every border: data from outside is parsed before it has a type, refusals become one error shape, and types, JSON Schema and stored versions all come from the schema.
- Use it when: Defining, changing or reviewing a Zod schema. Data enters or leaves the program: HTTP bodies and queries, environment variables, files, database rows, queue messages, model output. Turning Zod issues into an API error or form messages. Schemas shared by server and client, or stored data that changes shape. Exporting JSON Schema. Code written from memory of Zod 3, or a Zod upgrade.
- Read first: [overview](references/zod/overview.md). Then, as it directs: [borders](references/zod/borders.md), [coercion-and-defaults](references/zod/coercion-and-defaults.md), [errors](references/zod/errors.md), [json-schema-and-metadata](references/zod/json-schema-and-metadata.md), [migration](references/zod/migration.md), [objects-and-unions](references/zod/objects-and-unions.md), [performance-and-bundles](references/zod/performance-and-bundles.md), [refinements-transforms-codecs](references/zod/refinements-transforms-codecs.md), [shared-and-stored](references/zod/shared-and-stored.md), [types-and-inference](references/zod/types-and-inference.md).

### Hono
Build HTTP APIs with Hono 5 on Bun so that every input passes a schema, every error has one shape, the RPC client keeps its types, and a time budget or a shutdown also stops the work.
- Use it when: Building, changing, testing or reviewing an HTTP API with Hono: route modules, middleware, validation, error responses, auth, CORS and other security middleware, the typed RPC client, server-sent events, WebSockets, OpenAPI, static files, `Bun.serve` and shutdown. An upgrade from Hono 4.
- Read first: [overview](references/hono/overview.md). Then, as it directs: [app-structure](references/hono/app-structure.md), [context-and-middleware](references/hono/context-and-middleware.md), [errors](references/hono/errors.md), [openapi](references/hono/openapi.md), [rpc](references/hono/rpc.md), [security](references/hono/security.md), [serving-on-bun](references/hono/serving-on-bun.md), [streaming-and-websockets](references/hono/streaming-and-websockets.md), [testing](references/hono/testing.md), [validation](references/hono/validation.md).

### Vitest
Test with Vitest 5.1 so that every test can fail, leaves nothing behind and runs where the code runs: Node for logic, a real browser for components, and no more tests than the statements need.
- Use it when: Writing, running, configuring, speeding up or reviewing tests with Vitest: unit tests on Node, component tests in a real browser, mocks and fake time, snapshots, type tests, coverage, CI and sharding, flaky tests. Choosing between Vitest and Bun's test runner. Deciding how many tests to write and which to delete. An upgrade from Vitest 4.
- Read first: [overview](references/vitest/overview.md). Then, as it directs: [browser-mode](references/vitest/browser-mode.md), [ci-and-flaky](references/vitest/ci-and-flaky.md), [coverage](references/vitest/coverage.md), [fixtures-and-hooks](references/vitest/fixtures-and-hooks.md), [isolation-and-speed](references/vitest/isolation-and-speed.md), [module-mocks](references/vitest/module-mocks.md), [running-and-filtering](references/vitest/running-and-filtering.md), [setup-and-config](references/vitest/setup-and-config.md), [snapshots](references/vitest/snapshots.md), [suite-size](references/vitest/suite-size.md), [test-doubles](references/vitest/test-doubles.md), [type-tests](references/vitest/type-tests.md).

### Vite
Build front ends with Vite 8 so that nothing secret reaches the bundle, the type check runs inside the build, one dev server runs with closed defaults, and every change is run in dev and in the build.
- Use it when: Creating or changing a Vite project: `vite.config.ts`, the dev server and its API proxy, environment variables and modes, static assets and `public/`, CSS Modules and plain CSS, workers, dependency pre-bundling, production builds, chunks, source maps, the manifest, library mode, server-side rendering with Vite, plugins, performance. Running Vite with Bun. A Vite error, or a front end that differs between dev, build and deploy. Upgrading Vite.
- Read first: [overview](references/vite/overview.md). Then, as it directs: [assets-and-workers](references/vite/assets-and-workers.md), [build](references/vite/build.md), [bun](references/vite/bun.md), [config](references/vite/config.md), [css](references/vite/css.md), [dependencies](references/vite/dependencies.md), [dev-server](references/vite/dev-server.md), [env-and-modes](references/vite/env-and-modes.md), [errors](references/vite/errors.md), [library-mode](references/vite/library-mode.md), [performance](references/vite/performance.md), [plugins](references/vite/plugins.md), [project-setup](references/vite/project-setup.md), [ssr](references/vite/ssr.md), [upgrading](references/vite/upgrading.md).

### React
Build user interfaces with React 19.3 so that renders stay pure, state holds only what cannot be computed, server data lives in a query cache, the compiler memoizes instead of hand-written hooks, and every component works by keyboard and screen reader.
- Use it when: Writing, changing, testing or reviewing React components and hooks: props and children, state and where it lives, effects and when not to write one, refs, lists and keys, events, forms and actions, transitions, Suspense, `use`, error boundaries, loading and changing server data, the React Compiler and memoization, a slow screen, accessibility, Server Components in a client app. Code written from memory of React 18.
- Read first: [overview](references/react/overview.md). Then, as it directs: [accessibility](references/react/accessibility.md), [async-rendering](references/react/async-rendering.md), [compiler](references/react/compiler.md), [components](references/react/components.md), [data-fetching](references/react/data-fetching.md), [effects](references/react/effects.md), [events-and-forms](references/react/events-and-forms.md), [performance](references/react/performance.md), [refs-and-dom](references/react/refs-and-dom.md), [rendering](references/react/rendering.md), [server-components](references/react/server-components.md), [state](references/react/state.md), [testing](references/react/testing.md).

### shadcn on Base UI
Build components with the shadcn anatomy, API and behaviour on `@base-ui/react` 1.10, styled by CSS Modules over design tokens: Base UI does focus, keyboard and ARIA, the CLI only supplies reference code, and no utility-class framework enters the project.
- Use it when: Adding, changing, restyling, testing or reviewing UI components on Base UI: buttons, fields and forms, dialogs, popovers, menus, selects, comboboxes, tooltips, toasts. Styling parts through data attributes and CSS variables. Design tokens, themes, dark mode. The `render` prop and composition. Controlled state and change events. Porting generated shadcn or Radix code. Upgrading Base UI.
- Read first: [overview](references/shadcn-base-ui/overview.md). Then, as it directs: [accessibility](references/shadcn-base-ui/accessibility.md), [animation](references/shadcn-base-ui/animation.md), [component-anatomy](references/shadcn-base-ui/component-anatomy.md), [composition](references/shadcn-base-ui/composition.md), [forms](references/shadcn-base-ui/forms.md), [overlays](references/shadcn-base-ui/overlays.md), [releases](references/shadcn-base-ui/releases.md), [rewrite-walkthrough](references/shadcn-base-ui/rewrite-walkthrough.md), [setup](references/shadcn-base-ui/setup.md), [state-and-events](references/shadcn-base-ui/state-and-events.md), [styling](references/shadcn-base-ui/styling.md), [tokens-and-themes](references/shadcn-base-ui/tokens-and-themes.md), [typing](references/shadcn-base-ui/typing.md).

### Progressive web apps
Make web apps installable and usable offline with vite-plugin-pwa 2.0 and a TypeScript service worker: a new version waits for the user, per-user data never enters Cache Storage, writes queue in IndexedDB and the user sees what is not sent, and every capability is detected, asked for in context and has a fallback.
- Use it when: Making a web app installable or usable offline, or giving it push notifications or device capabilities: the web app manifest, icons and screenshots, the install prompt, the service worker and its updates, caching rules, offline data in IndexedDB and queued writes, Background Sync, Web Push with VAPID on Bun, notifications and badging, share and share target, file handling, clipboard, wake lock, location, camera, sensors, passkeys, payments, Bluetooth, USB, NFC, serial, iOS and Safari limits, vite-plugin-pwa and Workbox.
- Read first: [overview](references/pwa/overview.md). Then, as it directs: [caching](references/pwa/caching.md), [capabilities](references/pwa/capabilities.md), [device-apis](references/pwa/device-apis.md), [installation](references/pwa/installation.md), [manifest](references/pwa/manifest.md), [offline-data](references/pwa/offline-data.md), [platforms](references/pwa/platforms.md), [push-notifications](references/pwa/push-notifications.md), [service-worker](references/pwa/service-worker.md), [testing-and-quality](references/pwa/testing-and-quality.md), [vite-setup](references/pwa/vite-setup.md).

### CSS
Write styles as plain CSS and CSS Modules over design tokens: layers decide the cascade, `light-dark()` themes switch by `color-scheme`, layouts follow their room without breakpoint ladders, state comes from the markup, and a feature newer than Baseline widely available is an enhancement with a finished fallback.
- Use it when: Writing, changing or reviewing styles: plain CSS, CSS Modules, design tokens, themes and dark mode, layouts that must fit any width, container queries, fluid type, selectors for state, forms, colour and fonts, transitions and scroll-driven motion, native dialogs, popovers and disclosures, browser support and fallbacks, print, focus, contrast and forced colours. A style that differs between dev and build, two rules that fight, or a value nothing complains about.
- Read first: [overview](references/css/overview.md). Then, as it directs: [accessibility](references/css/accessibility.md), [architecture](references/css/architecture.md), [color-and-type](references/css/color-and-type.md), [layout](references/css/layout.md), [mistakes](references/css/mistakes.md), [motion](references/css/motion.md), [native-elements](references/css/native-elements.md), [performance](references/css/performance.md), [progressive-enhancement](references/css/progressive-enhancement.md), [responsive](references/css/responsive.md), [selectors-and-state](references/css/selectors-and-state.md), [tokens](references/css/tokens.md), [tooling](references/css/tooling.md).

### Database
Model, change and query a relational database with Drizzle ORM 0.45 on SQLite and Postgres so that constraints hold the invariants, every migration is reviewed and applied by a deploy step, a breaking change ships as expand and contract, rows stay behind a repository, and tests run on a real database.
- Use it when: Modelling, changing, querying or testing a relational database from TypeScript with Drizzle ORM: tables, keys, foreign keys, constraints, closed sets, money, time, JSON columns, indexes, joins and relations, pagination, upserts, batches, transactions and concurrent writers, migrations and their review, changes without downtime, seed data, SQLite in production, Postgres, repositories, tests against a real database. A migration or a deploy fails, or `drizzle-kit` behaves unexpectedly.
- Read first: [overview](references/database/overview.md). Then, as it directs: [drizzle-1](references/database/drizzle-1.md), [migrations](references/database/migrations.md), [mistakes](references/database/mistakes.md), [modelling](references/database/modelling.md), [performance](references/database/performance.md), [postgres](references/database/postgres.md), [queries](references/database/queries.md), [repositories](references/database/repositories.md), [schema-and-types](references/database/schema-and-types.md), [security](references/database/security.md), [sqlite](references/database/sqlite.md), [testing](references/database/testing.md), [transactions](references/database/transactions.md), [zero-downtime](references/database/zero-downtime.md).

### Routing
Build the pages of a client-rendered React application with TanStack Router so that the address holds the state, the compiler checks every link, private pages are guarded before a request is sent, and a reload, Back and a shared link always work.
- Use it when: Adding or changing a page, an address or a link in a React application: file-based routes and the generated tree, path params, filters and pages in search params, loaders with the query cache, preloading, loading, error and "not found" pages, sign-in redirects and guards, route context, layouts, tabs, modals with an address, scroll, focus and titles, code splitting per page, forms that navigate, a base path, the server fallback of a single-page application, tests of routes, a move from React Router. A reload gives 404, Back loses a filter, a private page flashes, or a link is broken.
- Read first: [overview](references/routing/overview.md). Then, as it directs: [code-splitting](references/routing/code-splitting.md), [deployment](references/routing/deployment.md), [focus-scroll-title](references/routing/focus-scroll-title.md), [guards-and-context](references/routing/guards-and-context.md), [layouts-and-modals](references/routing/layouts-and-modals.md), [links-and-navigation](references/routing/links-and-navigation.md), [loaders-and-query](references/routing/loaders-and-query.md), [migration-from-react-router](references/routing/migration-from-react-router.md), [path-params](references/routing/path-params.md), [pending-errors-not-found](references/routing/pending-errors-not-found.md), [search-params](references/routing/search-params.md), [setup-and-files](references/routing/setup-and-files.md), [testing](references/routing/testing.md).

### Auth
Build sign-up, sign-in, sessions and the check of who may do what across a React front end, a Hono API on Bun and an installed app, so that no script can read a session, no other site can use it, no user reads a record of another tenant, and the next person at a device finds nothing of the last one.
- Use it when: Adding or changing accounts, sign-in, sign-out, sessions or cookies; Better Auth with Hono, Drizzle and React; forged requests and CORS with credentials; verification of an address, password reset, password rules and hashes; passkeys, authenticator codes, social sign-on and account linking; limits on guessing; roles, permissions, tenants, organizations and invitations; the secret and the log of authentication; tests that need a signed-in user. A user sees the record of somebody else, stays signed in after a reset, gets 403 for the origin, is signed out after a deployment, or a token lies in local storage.
- Read first: [overview](references/auth/overview.md). Then, as it directs: [authorization](references/auth/authorization.md), [csrf-and-cors](references/auth/csrf-and-cors.md), [passkeys-and-two-factor](references/auth/passkeys-and-two-factor.md), [passwords-and-recovery](references/auth/passwords-and-recovery.md), [pwa-and-shared-devices](references/auth/pwa-and-shared-devices.md), [rate-limits](references/auth/rate-limits.md), [react-client](references/auth/react-client.md), [secrets-and-logging](references/auth/secrets-and-logging.md), [server-setup](references/auth/server-setup.md), [sessions](references/auth/sessions.md), [social-and-linking](references/auth/social-and-linking.md), [testing](references/auth/testing.md).

### Observability
Make a running system answer from outside what happened, to whom, since which release and why: one structured event per unit of work, errors logged once with their cause, no secret in any signal, and traces and metrics only where the event is not enough.
- Use it when: Adding or changing a logger, a log line, a level or a request id; replacing `console.log`; deciding where to log an error, or why it shows up twice or not at all; redaction of secrets and personal data; a process that dies without a line; health and readiness routes and a clean stop; timers, queues and nightly jobs that fail in silence; OpenTelemetry on Bun, spans, `traceparent`, metrics and their attributes; errors, rejections and web vitals from the browser, source maps and minified stacks; the cost of logs and sampling; finding the cause of a failure in production.
- Read first: [overview](references/observability/overview.md). Then, as it directs: [background-work](references/observability/background-work.md), [browser](references/observability/browser.md), [debugging](references/observability/debugging.md), [errors](references/observability/errors.md), [health](references/observability/health.md), [logging](references/observability/logging.md), [metrics](references/observability/metrics.md), [redaction-and-privacy](references/observability/redaction-and-privacy.md), [request-event](references/observability/request-event.md), [testing](references/observability/testing.md), [tracing](references/observability/tracing.md), [volume-and-scope](references/observability/volume-and-scope.md).

### Architecture
Decide the shape of the system by facts and keep it by checks: one deployable of slices with doors, one contract, one home per fact, declared edges that a program holds, and short records that name what fails when they are broken.
- Use it when: A system, a repository or a package starts. A feature needs a place, or one feature needs another. Somebody proposes a service, a queue, a cache, a shared package, a feature flag, a new layer or a new dependency. The contract between front end and API is chosen or changes. A boundary moves, a part is replaced or code is deleted. A decision must be written down or no longer fits. A structure check fails or is about to be widened. An existing codebase is reviewed for its shape.
- Read first: [overview](references/architecture/overview.md). Then, as it directs: [agents](references/architecture/agents.md), [async-work](references/architecture/async-work.md), [composition](references/architecture/composition.md), [configuration](references/architecture/configuration.md), [contract](references/architecture/contract.md), [decisions](references/architecture/decisions.md), [evolution](references/architecture/evolution.md), [fitness-checks](references/architecture/fitness-checks.md), [merging-topics](references/architecture/merging-topics.md), [repository-layout](references/architecture/repository-layout.md), [review](references/architecture/review.md), [shape](references/architecture/shape.md), [slices](references/architecture/slices.md), [state](references/architecture/state.md), [workspace](references/architecture/workspace.md).
