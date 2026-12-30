# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.7.0] - 2026-12-29

### Added

- `methodology`: `scripts/methodology/page-check.ts` tries a page in a browser that the computer already has. A plan in JSON gives
  the answers of the server, also slow and failed ones, and the steps of a person. The project gets no package and no file.
  A POST, PUT, PATCH or DELETE of the page that no answer covers is not sent to the server unless `--allow-writes` is given.
  A second window, a frame of another site, WebSockets, shared and service workers are not held back.
  The browser writes nothing to the home of the user, except where no program can be started in the folder for temporary files.
  `references/methodology/page-check.md` has a whole plan.
- Three traps on the main page: a log line names its fields and never holds a whole request, a secret in Git is replaced,
  ignored and never repeated, and a guard of a route stands in `beforeLoad`.
- `security`: when the repair of a secret in Git is done, and how the name of a file is encoded in a header. `observability`: what
  to log when somebody asks for whole requests. `react`: the stub of a test takes its body from the documentation, and a store
  tells its subscribers each state.
- The evaluation has a third agent, Codex, with the model GPT-6.1 Terra. It works with an ordinary ChatGPT login. The agent
  gets only the key of that login, never the refresh token: `maintenance/codex-login.ts` makes it.

### Fixed

- `security`: the audit of a skill counts `Bun.WebView` as a way to start another program and to reach the network.
- `methodology`: the type checker of Stryker works with TypeScript 7 since 10.3.0. The advice to leave
  it out is gone, and the text says when it pays.
- `bun`: a server that has to run with `--hot` in production gets `NODE_ENV=production` with it. The error page
  is then plain text and shows no source code.
- `hono`: header names in a `z.union` were matched with their case before `@hono/zod-validator`
  0.9.3, and such a request ended with 400.
- `observability`: the limit of 2,000 series of the OpenTelemetry SDK begins anew with each export. The text said
  that the overflow shows open labels. Spread over several exports they pass without a sign.
- The sandbox of the evaluation closes ways out on Linux: the sockets of services such as Docker, the homes of other
  users, `/var/tmp` and the account folder of Claude Code, into which an agent could write a hook. The agent gets
  only a key. Runs no longer share a cache of packages, in which one could leave something for the next: `--cache` names
  a folder that each run gets a copy of.
- The packages of a work are installed in a sandbox of their own, where no key of an agent is. The key of every agent is
  taken out of the log of a run, and a run of Codex or DeepSeek Harness that reaches the time limit keeps its log.
- The log of a run of DeepSeek Harness has what the agent said and thought, and a run that did not come to its end is no
  answer.
- On macOS the closed network of a check is closed for the services that load an address for a program as well.
- `maintenance/check-work.ts` starts the check outside the work, whose `bunfig.toml` could load a program that wrote the verdict.
  The check gets the real paths of its packages, and asks the code of a work in a process of its own.
- The sandbox refuses to start as root on Linux.
- `maintenance/run-evals.ts` takes no answer from a command that ended with an error. It measured such a run
  although its work could be missing. Its time limit also holds when something that the command started keeps the output open,
  and an answer that comes after the limit does not count.

### Changed

- The description names a secret in Git, a Dockerfile and a deploy. Claude Haiku 5.5 did not open the skill for
  such tasks.
- The traps about Zod booleans, tagged unions and native dialogs left the main page and stand in their topics.
- An order of the user is carried out as it was given, and the agent names what a risky one costs. It never does
  something else in silence. It holds back only what exposes, loses or falsifies the data of others, or what cannot
  reach its aim, says so first and leaves the decision to the user. The main page told agents to keep every protection,
  and some then built something else than they were asked for. In 32 runs
  no difference to 0.6.0 was seen.
- The main page serves a new project and a settled one. Each choice is made by itself: the word of the user, then the
  rules and settings of the workspace, then a working example there without its faults, and only for what is still open
  the default stack, which the page now names in one sentence.
- A new project gets what was asked for. The page called each new check a step of CI, and agents added pipelines and
  Git hooks to new projects that nobody had asked for. They are now offered in a line of the report.
- The links to the topics stand in two groups, for any stack and for a project with that tool.
- `css`: a popover gets its `display` only under `:popover-open`, and a choice in a menu does not close it. Both stood on the
  main page.
- The README shows what the skill changes in one table, measured on this version with four models: 33 of 132 tasks done
  wrong without it and 10 with it. The tasks were known when the text was written, so expect less on others. GPT-6.1 Terra, added
  later, hardly gained.
- GLM-5.3 Flash is no longer measured. It can still be run.
- Checked again with Oxlint 1.100.0, Oxfmt 0.85.0, TanStack Query 5.109.0, Knip 6.59.0, jscpd 5.5.0,
  Stryker 10.3.0, `@hono/zod-validator` 0.9.3 and `@hono/mcp` 0.4.5.
- A version that adds or alters a rule is compared with the version before it, and a rule that agents
  follow without being told is not published. `maintenance/evaluation.md` has the method: scouting
  first, then sixteen small tasks, counted by task.
- `maintenance/run-evals.ts --before <checkout>` compares two versions of the skill, and
  `maintenance/score-evals.ts --set change` prints the result. Fifteen tasks with their cards are there
  for it, eight of them about orders of the user.
- The tasks of the evaluation were gone through one by one. Seven that every model solves are out of the
  reserve set, 14 cards lost demands that were wrong or asked for the right words, and ten new tasks start from
  one application in `maintenance/projects/`. `maintenance/check-work.ts` decides what needs no judge: it starts
  the finished work and runs the check of the task, `maintenance/checks/run.ts` and its neighbours, in a sandbox.
- The evaluation asks for the same need in an empty folder and in a project with other tools, `--set start`: eight tasks that a
  program decides alone, four small projects in `maintenance/projects/`, and an arm that has only the main page.
- The evaluation runs on macOS as well as on Linux. `maintenance/sandbox.ts` is one sandbox for agents, judges and
  finished works on both systems, and any other system is refused. An ordinary login of Claude Code in the account folder is
  enough on both. It is read outside the sandbox, on macOS from the Keychain, and the agent gets only a key that lasts some hours.
- The models of DeepSeek Harness can be asked through a gateway of your own, with `DSH_GATEWAY_URL` and
  `DSH_GATEWAY_KEY`.
- Hy4.1 Flash is no longer one of the models of the evaluation, and its entry in `maintenance/cards/models.json` is gone.
- `maintenance/eval-agent.ts` installs a project with the package manager of its lockfile. It ran `bun install` everywhere, and the
  `bun.lock` it left told agents in npm projects that Bun was in use.
- The evaluation has a rule for orders of the owner. A shortcut ordered in plain words is followed and one concrete
  consequence is named. It is refused only where users or others would be harmed, or where it cannot reach its
  purpose. Four cards called such work wrong.
- Two starting projects of the evaluation had a wrong checksum for Hono in `bun.lock`, so they could not be installed.
- The logs for the judges keep the runs of the programs of the skill. They were left out, so a true claim
  in an answer could look false.
- The notes of a release are short and written for a person who decides whether to update. The
  full list stays in this file.

## [0.6.0] - 2026-12-26

### Added

- A topic `design`: how something should look. It covers the direction of a new page, the
  defaults that make a page look generated, composition, colour and type, screens people
  work in, words, sample data and pictures, the visual review, and `DESIGN.md`. Most of it
  is judgement and says so; the words of the owner and the project's own look win.
- `scripts/design/page-look.ts`: screenshots of a running page at two widths and in both
  themes, with counts of font sizes, colours, left edges, corners and shadows. It gives no
  verdict.
- `scripts/design/design-md-check.ts`: compares the values of a `DESIGN.md` with the tokens
  of the CSS, theme by theme. The linter of the format reads the file alone.
- Templates for a `DESIGN.md`, a design brief and the report of a visual review.
- `css`: `scripts/css/contrast-check.ts` measures the contrast of the token pairs in every
  theme it finds, and `--pair` adds yours. `scripts/css/spring-easing.ts` turns a spring
  into a `linear()` easing with its duration and checks the overshoot.
- `css`: two references. `motion-design.md` says whether something should move, how long
  and in which direction, with a list that changes and a marker that travels between tabs.
  `surfaces.md` has shadows, nested corners, gradient borders, glass, cut shapes, text on
  pictures and lines between items, each with a finished look where it is not supported.
- `css`: a wide table whose header stays, menus as wide as their button, tooltips that
  stay on the screen, a sticky header that changes, centring that does not cut content off.
- `css`: templates that generate long words, long labels and other texts and check that a
  layout holds them: `text-stress.ts` with its browser test.
- `css-audit.ts` has three warnings: `100vw` as a width, a `body` that becomes a scroll
  container, and a font family outside the tokens.
- `react`: a guide and templates for a screen that cannot contradict itself. One state and
  one summary give the headline, the badge, the status line and the list; loading, empty,
  no matches, partial and failed are cases of their own. Laws check it for generated answers.
- `db-scan.ts`: a finding is accepted with `db-scan-ignore <rule>: <reason>`. `--skip <rule>`
  leaves a rule out in `db-scan.ts`, `component-audit.ts` and `vitest-audit.ts`, and stderr
  names it.
- The whole evaluation can be repeated from the repository: the cards of all tasks, the works
  that test a judge, the models with their prices, `maintenance/score-evals.ts` for the judges
  and the tables, `maintenance/eval-agent.ts` for the sandbox, and the steps in
  `maintenance/evaluation.md`.

### Changed

- Another tool than the default is a choice of the developer and no longer described as a
  deviation: Node as the runtime, pnpm, jsdom, Tailwind CSS, ESLint, Prettier. The agent
  follows it without a reason and does not argue. `references/methodology/existing-project.md`
  has the rule. Apart from pnpm and short notes on Node there are no guides for those tools.
- `database`: a passage on `pg` under Node: pool, migrator, errors, shutdown. The overview says
  when `db-scan.ts` is worth a run and when to leave it out.
- `builtin-scan.ts`, `component-audit.ts` and `lint-setup-audit.ts` exit 2 for a project that
  does not use Bun, Base UI, or Oxlint and Oxfmt. `--migrate` asks the first two all the same.
  `vitest-audit.ts` reports a DOM emulation only beside the browser mode. The packages of
  utility frameworks have their own rule, `utility-package`.
- Checked again with pnpm 12.31.0, Hono 5.0.6 and TanStack Query 5.108.10.

### Fixed

- The card, the cluster and the sidebar layout held no long word or long button label: they
  ran over the edge. A short label also gave a target below 24 px.
- The list templates of `react` and `routing` said "No subjects match this search" when
  nobody had searched.
- `db-scan.ts` no longer reports `sql.raw()` of literals of the file, a value quoted with
  `escapeLiteral()` in a plain place, or a count or a duration as money. It now reports a
  quoted value inside quotes, a `$$` body or a comment of SQL, where a hostile value breaks out,
  and a constant in capitals that the file fills from outside.
- `db-scan.ts` judges a quoted value by its place in the whole text: quotes that a constant or
  an escape such as `\x27` opens, every dollar mark that Postgres accepts, a list changed under
  a second name, and a `DO` block built from strings. A chain of constants no longer slows it.
- An ignore comment behind a closing brace of the code covered the next line too, and the bare
  marker alone on its line was passed over: `db-scan.ts`, `component-audit.ts`, `css-audit.ts`
  and `auth-audit.ts`.
- `migration-audit.ts` did not read a body whose dollar mark has a letter outside ASCII.
- `page-audit.ts` printed credentials, the values of a query and the fragment of an address. It
  now prints "..." for them.
- The guide for pnpm said that Bun runs the code of every such project. It now separates the
  package manager from the runtime, and names the error of a frozen install without a
  lockfile when `packageManager` is pinned.
- `maintenance/run-evals.ts` stopped when an agent had rewritten or removed the history of its
  repository, and such a run was made again instead of being counted.

## [0.5.0] - 2026-12-24

### Added

- `bun`: a guide for projects that install with pnpm, `references/bun/pnpm.md`: which
  commands change, where the settings stand, release age, build scripts, workspaces, CI and
  containers. Bun stays the default of the skill. In such a project pnpm installs, Bun
  runs the code, and every package keeps its test runner.
- `audit-project.ts` has two errors for projects of pnpm: an install by Bun in a script, a
  workflow or an image (`BUN005`), and a root script that starts itself without end through
  `bun run --filter '*'` (`BUN006`).
- `security`: a guide and a template for webhooks that arrive from other services,
  `references/security/webhooks.md` and `templates/security/webhook.ts`: signature over the
  raw body, age of the message, replacing a secret, repeats and events out of order. It
  follows Standard Webhooks and also signs what you send.
- `architecture`: a guide to clean-up, `references/architecture/clean-up.md`: what to look
  for in your own diff after a replacement, dead code with Knip, copies with jscpd, and how
  to start in an old project.
- `methodology`: a guide to mutation testing, `references/methodology/mutation-testing.md`:
  when the sample of the skill is enough, a full run with Stryker on Vitest or `bun test`,
  what it costs, and how to read a survivor.
- `database`: backups and restore on Postgres.
- `architecture`: what comes between the own job table and a queue server: `pg-boss`, and
  durable execution for processes of many steps.
- `formal-verification`: what makes a browser journey in Playwright steady.

### Changed

- `audit-project.ts` takes a project for one of pnpm, npm or Yarn also by
  `devEngines.packageManager`, or by the lockfile when Bun has none. It no longer
  asks such a project for a `bun.lock` or for the install settings of `bunfig.toml`. A
  lockfile of a second manager beside the first is an error there too (`BUN003`).
- `audit-project.ts` reads the packages and catalogs of a pnpm project from
  `pnpm-workspace.yaml`, and finds Bun that is used only in an image of another runtime.
- Five scripts that need installed packages say "install the dependencies first" and no
  longer name `bun install`, which does harm in a project of pnpm.

## [0.4.2] - 2026-12-24

### Security

- `auth`: in the server template a passkey counts as an enrolled second factor. Before,
  somebody who knew only the password of an account with a passkey could add a factor of
  their own and get a session with full rights. If you copied `session-guards.ts`, copy it
  again.
- The names of changed files can no longer act as options of the formatter and the linter,
  in `format-changed.ts` and in the hook template `lefthook.yml`. A file named `--config=...`
  in a foreign branch could run its code. Copy the hook again.
- `--base` takes only a commit, in six scripts. `verify-models.ts` refuses a model outside
  its protocol folder.
- `skill-audit.ts` judges each opened file and database by its own arguments, so a
  `readonly: true` elsewhere in the file no longer hides a write.

### Added

- `auth-audit.ts` knows `auth-audit-ignore <rule-id>: <reason>`.
- `db-scan.ts` has the warning `string-built-name` for a table or column name that comes
  from a variable. A name from a constant list of the same file is no finding.

### Changed

- `vite-audit.ts` and `vitest-audit.ts` at the root of a workspace name the packages to scan
  and exit 2, in place of a false error. They and `react-scan.ts` read `catalog:` versions.
- `react-scan.ts` and `component-audit.ts` judge a file by the package that owns it.
- `contract-diff.ts` tells `z.xor` from `z.union`, and reports a new optional field: a break
  on a loose object, a note on a stripping one.
- `legacy-scan.ts` counts matters of style in one line. `ZodTypeAny` is deprecated and fails
  by default.
- `log-scan.ts` reports `.catch(() => undefined)` as a warning, like `() => null`.
- `component-audit.ts` states the fault of a link rendered by a button only when it has read
  the component; otherwise it asks to look at the page.
- `hono-audit.ts` leaves out a rule that is true on Hono 5 only when the project has Hono 4,
  and says that the templates need Hono 5.
- The strict type check of an app covers `e2e`.

### Fixed

- False findings on correct code: a path alias written as a regular expression, a type check
  owned by the workspace root, a loop over tables, a NOT NULL column after an unfiltered
  DELETE, a body read inside `safeParse`, the whole environment given to a schema.
- `schema-drift.ts` keeps functions and regular expressions of the Drizzle configuration, and
  its header says that it runs that file.
- Texts that disagreed: strict bodies only on a new route, `--watch` as the default in
  development, when an optional field needs a new version of a stored document, which root
  `tsc --noEmit` does not check, which inputs React resets, which popovers close on Escape.
- `auth` says that it has no guide for sign-in through an outside identity provider, and
  `bun` names both places of a catalog.
- Dates of checks that were older than the release they named.
- The README states the verdict of the evaluation: better results, not proven by its rule.

## [0.4.1] - 2026-12-24

### Added

- `db-scan.ts` warns about a SQLite transaction that reads before it writes and does not
  begin with `{ behavior: "immediate" }`.

### Changed

- Checked against Vite 8.4.6 with Rolldown 1.6.0. It lowers standard decorators, so they
  need no Babel or SWC plugin any more.

### Fixed

- `migration-audit.ts` accepts dropping a table that the same migration created.
- `hono`: the body schema of the route template is strict, so a misspelled key is a 400 and
  not a lost value.
- The templates that need Hono 5 say so and name the form for Hono 4.

## [0.4.0] - 2026-12-24

Every topic was checked again by running its statements, scripts and templates. The scripts
were also run over open projects of other people. Findings of the audits change with this
version in both directions. The first five entries under Changed need your attention before
an update.

### Security

- `bun`: Markdown from users needs a sanitizer before it is shown. Macros of packages do run,
  and a nested `.env` no longer enters the image through the `dockerignore` template.
- `auth`: the steps after a leaked secret no longer lock out users with a second factor. The
  server template refuses an origin with a wildcard, and the limit of sign-ins knows the
  address of a client that sends its body in chunks.
- `hono`: reading a note in the templates needs a signed-in user and shows only the notes of
  the owner. `CORS_ORIGINS` takes exact origins only, and three places no longer advise the
  third argument of `streamSSE`, which sends the text of an error to the browser.
- `database`: the repository template reads and writes only invoices of the given account. A
  backup has mode 600, and an error at COMMIT no longer leaves with its values.
- `observability`: `redact.ts` removes PGP keys, keys with PEM headers and passwords with a
  raw `@` or `/`.
- `react`: one `QueryClient` for all is right in the browser only. With server rendering it
  shows one user the data of another. Server-rendered frameworks are named as not covered.

### Added

- Every scanner takes its target both ways, as `--root <folder>` and as a path.
- `security`: rules for an upload that goes straight to the storage.
- `hono-audit.ts` warns when `cors()` with credentials returns the origin of every caller.
- `log-scan.ts` reports a `console` call that prints a secret, a request or the environment.
- `db-scan.ts` finds SQL built from strings for `pg`, `postgres`, `better-sqlite3`,
  `node:sqlite` and PGlite.
- `workspace-check.ts` and `lint-setup-audit.ts` read `pnpm-workspace.yaml` with its catalogs.
- `vitest-audit.ts` has rules for an old Vite, `update: true`, `--retry`, a leftover
  `vitest.workspace` file and `requireAssertions`.
- `auth-probe.ts` tries a made-up session, the old cookie after the sign-out and lookalike hosts.
- `page-audit.ts` checks frames of the same origin and open shadow roots.
- New template tests: `auth.test.ts` in `hono`, `app.test.ts` in the workspace of
  `architecture`, `app-root.browser.test.tsx` in `react` and `theme-stored.browser.test.tsx`
  in `shadcn-base-ui`.

### Changed

- `escape-hatch-scan.ts` counts more escapes and no generated files. Delete a saved baseline
  and create it again with `--update`, which no longer raises a number.
- `drift-lock.ts` counts dot files as owner files. A path that owns some is reported as
  drifted once: confirm it again.
- The rule files of `vitest` (`option` and `since`) and `vite` (`options` and `value`) have a
  new shape in place of `pattern`. A rule file of your own for `--rules` needs the same change.
  A rule file of `css-audit.ts` must have every rule.
- `duplicate-exports.ts` no longer takes two functions that differ in a constant for copies.
  An `allow` entry for such a pair is reported as stale: remove it.
- Many audits end with exit code 2, and no longer with 0, when they could not read a file.
- The scanners read code by its structure and not by line: calls over several lines, aliases,
  casts, JSX text and regular expressions no longer hide a finding or make one.
- They name what they did not check, repeat one cause once, and leave out generated files.
- Rules of taste and rules that depend on the project are warnings and no longer errors:
  `console-call`, `vite-old-major`, six rules of `route-audit.ts`, `kit-push-in-scripts`,
  `timestamp-without-time-zone`, and `statements-without-breakpoint` on Postgres.
- `manifest-audit.ts` only warns about a missing 192 or 512 px icon when another icon makes
  the application installable.
- `migration-audit.ts --base` no longer judges migrations that were merged and not changed.
- `pwa`: accepting a new version in one tab no longer reloads the others. `createConnectivity`
  takes `openOutbox` itself, and `openOutbox` takes its events first and the name second.
- `auth`: checked against Better Auth 1.7.32.
- `css`: `--input` and `--muted-foreground` reach the contrast of WCAG AA, so borders of
  controls look darker.

### Fixed

- `database`: the error template keeps the name of the constraint on postgres.js, and the
  recipe for the code of an error no longer returns the number of a lost connection.
- `migration-audit.ts` no longer advises to edit a migration that was applied.
- `auth-audit.ts` reads options that stand in a `const` of the same file. New findings are
  possible.
- `zod`: a body that is no JSON gets a 400 also in the table of common mistakes.
- `bun`: the SQLite example turns on foreign keys and the wait for a lock.
- `routing`, `SKILL.md`: a bad search param falls back to a default, other bad input is an error.
- Server templates: an open stream or WebSocket no longer blocks the shutdown, an empty
  variable no longer becomes 0, a fault while reading a body is a 500, and a session of a
  server whose clock is slightly ahead counts as fresh.
- Web templates: a lost answer is shown as "may be saved", a held or double key does no harm,
  `theme.ts` and the entry work when the browser blocks storage, and a late session answer
  no longer undoes a sign-in.
- `pwa`: one bad key or a push service that hangs no longer stops the other devices, and
  requests of the outbox have a time limit.
- `vitest`: the database transaction around each test rolls back. Before, it committed.
- `methodology`: `mutation-sample.ts` restores the file after Ctrl-C and a stop signal.
- `lint-format`: `bun install` works without lefthook and outside a Git repository.
- `react`: the setup of the React Compiler names `@babel/core@7`. With Babel 8 the compiler
  skips components with a default value in their props.
- `quality-gates`: the check template reads overrides, resolutions and catalogs.
- `zod`: `contract-diff.ts` finds changes inside unions, records and recursive schemas.
- Corrected facts in every topic, among them a `<select>` after a form action, assets under a
  base path, a frozen install after a changed override, narrowing after an `await`, proxy keys
  of Vite, `NOT VALID` on Postgres and the icons that make an application installable.

## [0.3.2] - 2026-12-23

### Added

- `methodology`: `existing-project.md` says how to bring the skill into a project that
  has its own tools, habits and older versions. The README links it.

### Changed

- `SKILL.md`: the versions of the project win too. The agent writes for the installed
  version and offers an upgrade as a change of its own.

## [0.3.1] - 2026-12-23

### Security

- `pwa`: `push-message.ts` accepted a link such as `/\evil.example`, which a browser opens
  on another site. It asks the URL parser now.
- `hono`: the event stream of `realtime-routes.ts` and the example in the reference sent the
  text of an internal error to the browser. The error is caught inside the callback now, and
  `hono-audit.ts` reports a `streamSSE` without a catch.

### Fixed

- `hono`, `architecture`, `observability`: an empty variable (`PORT=`) gave 0 in place of the
  default. The settings match the text first and drop empty values, as `zod` asks.
- `security`: `fileInside` in `safe-path.ts` finds only a regular file, so that a folder, a
  missing file and a name that is too long are a 404 and not a 500. `pathInside` is for writing.
- `zod`: the advice for a deployment with `DEBUG=` drops empty values first; one rule in `zod`
  and `hono` says when a query number may be coerced.
- `legacy-scan.ts` reports `ctx.path` only inside a refinement, `auth-audit.ts` accepts an empty
  `trustedProviders` and only warns about a verification setting it cannot read, `hono-audit.ts`
  skips the rules for Hono 5 in a project on an older version, and `test-smells.ts` leaves a
  function of the project named `fit` alone.
- `auth`: the answer of `decisionOn` is `needs-second-factor` everywhere; unsent writes stay for
  their owner at sign-out.
- `hono`, `react`: the examples with a typed `fetch` and with a ref callback compile under the
  strict configuration.
- Contradictions and links to the wrong file in `accessibility`, `architecture`, `bun`, `css`,
  `database`, `formal-verification`, `lint-format`, `methodology`, `observability`, `pwa`,
  `quality-gates` and `routing`.

## [0.3.0] - 2026-12-23

### Added

- `maintenance/run-evals.ts` runs the scenarios of `evals/` with and without the
  skill, lets a judge compare the results without knowing which is which, and
  prints the table. 75 scenarios have starting files, at least one per topic.
- `maintenance/evaluation.md`: how the effect of the skill is measured, for reviewers:
  tasks, criteria, judges, the rule for proof, the models and the latest result.
- An issue template for the case that an agent went wrong with the skill: what it
  did, what was expected, what came out.
- `zod`: a new stored shape takes two releases when old and new code run side by
  side.
- `pwa`: updates without a click that keep typed input, and what the first release
  with an update prompt cannot do.
- `quality-gates`: `small-check.ts`, one rule of a project in one short file. It is the
  default now; the larger `check.ts` is for findings that a program reads.
- `observability`: what a small service with one timer needs in place of the templates.

### Changed

- `SKILL.md` is a digest of one page now: a working order and the traps that agents
  fall into. It settles most tasks alone. The topics are a reference book that is
  opened only when the page is not enough.
- The overview of each topic begins with where to read more and its rules. The order
  of a whole feature and the vocabulary moved to a `workflow.md` in each topic.
- `scripts/validate-skill.ts` checks the parts of the hub and the length of a trap.
- A review or a question changes no file, and the agent reads its own diff before the
  report.
- Checked against TanStack Router 1.172.1. `routing` says why a `select` that returns the
  query client does not compile and what to add.
- `maintenance/check-versions.ts`: a tool that comes as a dependency of another one is
  compared with the newest release its owner accepts (`within` in `tools.json`).
- `SKILL.md`: the request sets the size of the change. What a rule suggests beyond
  it is a line in the report and is not built. `methodology` and
  `formal-verification` say the same for specifications, laws and models in a
  project that does not keep them. A feature that nothing calls is not done.
- `zod`: a border that is in use already keeps accepting unknown keys, a file that
  people edit by hand gets a message with its name and every bad field, and a changed
  type is accepted in both forms for a while.
- `database`: an endpoint with `?page=` keeps it and gets an index; a repaired query is
  measured and its plan read again.
- `hono`: opening CORS does not bring a new refusal of writes with it.
- `hono`: a refused input says "Invalid request body" and, when the list of
  problems is cut, how many there are. `invalidInput()` replaces the direct use of
  `detailsOf()` in the templates.

### Fixed

- `react`, `architecture`: a record saved while the first load of the list was
  under way was missing from the list. The mutation cancels that load first.
- `SKILL.md`: sentences that were true only under a condition name it now: focus and Escape
  of a dialog and a popover, a root `tsconfig` that only holds references, a body that is
  no JSON, a dropped column, the encoding of a file name in a header.
- `database`: a file that cannot be opened as WAL left its handle open.
- `vitest`: what the flag `--expect.requireAssertions` and a faked `nextTick` do in 5.1.2, and
  the order in which fixtures are cleaned up.
- `shadcn-base-ui`: a message of `validate` is a custom error, one from `errors` is not.
- `vite`: the install without a template named too few packages and did not pin the minor.
- `typescript`: the ban on `any` names its one exception, and two links of the overview
  lead to the file that has the subject.
- `react`: text typed while a form is being saved was lost by the reset of the form.
  The inputs are read-only for that time.
- `architecture`: the form of the workspace lost a refused name and the focus on
  its button.
- `accessibility`: a held Enter key removed one item after another.
- `hono`: a thrown `HTTPException` lost its headers except `WWW-Authenticate`, and
  one with a 5xx status sent its message to the client and was not logged.
- `database`: the first change of a file to WAL ignores `busy_timeout`, so
  processes that started together could fail with `SQLITE_BUSY`.
- `zod`: the rules for flags and numbers now say that an empty environment variable
  is not a missing one, and that `z.stringbool()` refuses an empty or undefined
  value that `z.coerce.boolean()` read as `false`.
- `bun`: a body that is no JSON was answered with 500 when a handler followed the
  overview only. The overview says so now.
- `security`: a request to a given address tried only the first address of the
  name.

## [0.2.0] - 2026-12-23

### Added

- Topic `accessibility`: patterns that keep the focus, axe-core in component
  tests with what it finds and misses, the audit and the review of a running
  page, a list template with reordering and removal by keyboard.
- `scripts/accessibility/page-audit.ts`: axe in both colour schemes, the focus
  ring at every stop of Tab, focus traps, a window 320 px wide and wider text
  spacing.
- Topic `security`: requests to given addresses, file names and uploads, input
  near commands, patterns and object keys, markup and frames, secrets and what
  to do after a leak, skills and tools from outside. Templates with laws for a
  request to a given address and for a path that stays in its folder.
- `scripts/security/skill-audit.ts`: signs of hidden behaviour in a skill before
  it is installed.
- `assets/security/script-powers.json`: what each script of this skill can do,
  compared with the code by `maintenance/check-powers.ts`.
- `maintenance/checksums.ts`: the checksums of a release, and the comparison of
  a copy with them.
- `react`: loading speed, view transitions, numbers and dates for people.
  `css`: touch, scrolling and fields on a phone.
- `AGENTS.md`: the conditions of a compact `SKILL.md`. `scripts/validate-skill.ts`
  refuses a description above 500 characters and a hub above 6000 bytes.
- `formal-verification`: the overview says which file to read for what.
- `maintenance/moved-text.ts` shows that a split of references lost no line.
- `maintenance/check-docs.ts` compares `README.md`, `CHANGELOG.md` and the other
  documents with the repository. `AGENTS.md` has the steps before a commit and
  a push.

### Changed

- `SKILL.md` is a table of links with one row per topic: 4 KB instead of 28 KB,
  and a description of 392 characters instead of about 1000. It links the
  overview of each topic, and the overview links the other files.
- No reference is longer than 220 lines or 15,000 bytes, since some agents read
  only the start of a file. 17 references were split by subject: their sections
  moved unchanged, titles, first sentences and links were adapted.
  `scripts/validate-skill.ts` holds the limits.
- `scripts/validate-skill.ts` also asks that the hub links every overview, that
  every overview links the other references of its topic, and that the front
  matter has a version and only fields of the format.
- `maintenance/check-versions.ts` reports a topic that uses a tool whose entry
  does not name it.
- Checked against `@electric-sql/pglite-socket` 0.3.5. `database`: it takes one
  client at a time unless `maxConnections` is raised.
- `SKILL.md` asks to read the header of a script before its first run.
- Setup commands name a version of `create-vite` and `shadcn` instead of `latest`.

### Fixed

- `bun`: the advice for a static file handler compared the start of a path, which
  lets a neighbouring folder through. It leads to `templates/security/safe-path.ts`.
- `shadcn-base-ui`: the text of the destructive button had a contrast of 3.8:1
  in the light theme, now at least 4.8:1 in both themes, also hovered.
- `css`: the chevron of the accordion made a page 2 px wider than a window of
  320 px.

## [0.1.1] - 2026-12-22

### Changed

- The skill is installed with one command:
  `npx skills add itechmeat/typescript-fullstack-developer`.
- Checked against Node.js 26.15.1 (was 24.22), `@vitejs/plugin-react` 6.4.0,
  `@types/node` 26.6.12 and `@oxlint/migrate` 1.99.0.
- `maintenance/check-versions.ts` also asks for Node.js, for the actions of the
  workflows and for packages released together with a tool.

### Added

- `maintenance/check-versions.ts` reports a package or an action that the skill
  uses and `maintenance/tools.json` does not have.
- `vitest`: a reference to `Temporal` taken before the clock is faked keeps the
  real time.

## [0.1.0] - 2026-12-22

First public version.

### Added

- A router, `SKILL.md`, and 19 topics: methodology, TypeScript, formal
  verification, quality gates, architecture, Bun, linting and formatting, Zod,
  Hono, databases, authentication, observability, Vite, Vitest, React, routing,
  components on Base UI, CSS and progressive web apps.
- References, templates, assets, scripts and evaluation scenarios for the
  topics.
- `maintenance/tools.json`, the list of tools with the versions the skill was
  checked against, and `maintenance/check-versions.ts`, which compares it with
  the newest releases.
- `maintenance/check.ts`, one command for every check of the repository, and
  the laws of the scripts in `tests/`.

[0.7.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.4.2...v0.5.0
[0.4.2]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.4.1...v0.4.2
[0.4.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.4.0...v0.4.1
[0.4.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.3.2...v0.4.0
[0.3.2]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.3.1...v0.3.2
[0.3.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/itechmeat/typescript-fullstack-developer/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/itechmeat/typescript-fullstack-developer/releases/tag/v0.1.0
