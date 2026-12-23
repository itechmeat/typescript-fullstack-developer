# Contributing

Thank you for helping. This file has the layout of the repository, the
steps for a change and the commands. [`AGENTS.md`](AGENTS.md) has the
conditions every change must meet, for people and for agents.

## Ways to help

- **A wrong or outdated fact.** Open an issue with the tool, its version and
  what you saw, or a pull request that corrects the reference.
- **A template or script that fails.** Say which one, the versions and the
  output.
- **A new topic or rule.** Open an issue first: a rule needs a reason and a
  failure it prevents.

Report a security problem privately: see [`SECURITY.md`](SECURITY.md).

## Making a change

1. Fork the repository and clone it into a folder named
   `typescript-fullstack-developer`: the validator requires that name.
2. Install [Bun](https://bun.sh). Nothing else is needed for the checks.
3. Make the change under the conditions of `AGENTS.md`.
4. Raise `metadata.version` in `SKILL.md` and add the change to
   [`CHANGELOG.md`](CHANGELOG.md) under the same version.
5. Run `bun maintenance/check.ts` until it prints `ok`.
6. Go through "Before a commit and a push" of `AGENTS.md`.
7. Open a pull request. Say what was run to show that a new fact, template
   or check is right, and how the check was seen failing.

Contributions are accepted under the [MIT License](LICENSE).

## Layout

```
SKILL.md                      the router: front matter, how to use, one table row per topic
AGENTS.md                     the conditions every change of the skill must meet
references/<topic>/           the rules of a topic, starting with overview.md
templates/<topic>/            files to copy into a project and adapt; code templates pass as copied
assets/<topic>/               static files used as they are (schemas, rule lists)
scripts/<topic>/              programs an agent runs instead of reading
scripts/validate-skill.ts     checks the structure of the skill itself
evals/<topic>/scenarios.json  evaluation scenarios of a topic
tests/                        laws and controls for the scripts of the skill itself
maintenance/check.ts          runs every check of the repository
maintenance/tools.json        every tool the skill speaks about, with the version it was checked against
maintenance/check-versions.ts compares that list with the newest releases and with the skill
maintenance/moved-text.ts     shows that a split of references lost no line
maintenance/check-powers.ts   compares assets/security/script-powers.json with the code of the scripts
maintenance/check-docs.ts     compares README.md, CHANGELOG.md and the other documents with the repository
maintenance/checksums.ts      prints the checksums of a release and compares a copy with them
```

`tests/` and `maintenance/` are for maintainers. `SKILL.md` links neither,
so an agent that uses the skill never loads them.

The format defines `scripts/`, `references/` and `assets/`. This skill
adds `templates/` for files that are copied and edited, to keep them apart
from assets that are used unchanged, and `evals/` for scenarios.

## What each kind of file is for

| Kind | Holds | An agent |
| --- | --- | --- |
| Reference | Rules with their reasons, one subject per file | Reads the one the task needs |
| Template | A file agents would otherwise write from scratch: a configuration, a module with its test | Copies it and edits the block marked `SUBJECT` |
| Script | A procedure with sharp edges: an audit, a scan, a runner | Runs it and reads the output, never the source |
| Asset | Data a script or a tool reads: a JSON Schema, a rule list | Passes it on unchanged |
| Scenario | A task with the behaviour the skill should cause | Does not load it; maintainers evaluate with it |

## Adding a topic

1. Choose a short lowercase name with hyphens, for example `react`.
2. Create `references/<topic>/overview.md`. It says when the topic applies,
   gives the rules that always hold, and links every other file of the
   folder with the case it is for.
3. Add more reference files, one subject each. A file above 100 lines
   starts with a `## Contents` list. 220 lines and 15,000 bytes are the
   limit.
4. Add templates, assets and scripts in the folders of the same topic name
   where they save work. Every code template must pass as copied. Every script
   prints its usage with `--help`, names its exit codes and handles its
   own errors.
5. Add one row for the topic to the table in `SKILL.md`: a link to the
   overview and a short phrase that says when to open it. Nothing else goes
   there. The overview of the topic names every template, script and asset
   in a table "Tools of this topic".
6. Change the description in the front matter only when the topic brings a
   main tool or a kind of work that nothing there covers yet. The section
   "The hub is compact" of `AGENTS.md` has the limits and the reasons.
7. Add at least three scenarios to `evals/<topic>/scenarios.json`.
8. Add the row of the topic to `README.md`, its tools to
   `maintenance/tools.json`, and each script that does more than read and print
   to `assets/security/script-powers.json`.
9. Run `bun maintenance/check.ts` until it prints `ok`.

## Conventions

- The hub stays short. Rules go into references, never into `SKILL.md`.
- `SKILL.md` links the overview of every topic and no other reference. The
  overview links every other reference of its topic.
- In a reference, link a neighbour as `[name.md](name.md)` and name a
  bundled file by its path from the skill root in a code span, such as
  `templates/<topic>/file.ts`.
- A subject has one home. Another topic links to it and does not restate
  it.
- One default per decision. Alternatives are named only when the default
  cannot be used.
- One word per concept, defined once in the overview of the topic.
- Nothing that depends on one project, one machine or one person.
- Facts about tools are checked against the installed newest version
  before they are written down. A version-specific fact is marked as such.
- Only the front matter fields of the format are used, and no feature of
  one agent, so the skill stays portable.

## Checking the skill

One command runs every check, locally and in the pipeline:

```bash
bun maintenance/check.ts
```

It creates a temporary project with the versions of `maintenance/tools.json`
and runs these parts at the same time: the structure of the skill, the
stated tool versions, the powers of the scripts, signs of hidden code, the
documents against the repository, the formatter and the linter with the configuration
the skill ships, the type check, and the laws of the scripts. Exit code 0
means every part passed.

The structure alone is quick to check with `bun scripts/validate-skill.ts`.
It checks the front matter limits, that the name equals the folder name, the
length of the description and the size of the hub, that the hub links every
overview and every overview the other references of its topic, that every link
and path resolves, the size of every reference, that long references have a
contents list, that no bundled file is unnamed, and that each topic has
scenarios. Exit code 0 means no error.

The templates of a topic are checked by running them in a scratch project
outside this repository, with the newest versions of their dependencies.
The overview of each topic, or its tooling reference, gives the commands
and the versions the topic was last checked against. The pattern is the
same everywhere:

```bash
bun add -d typescript @types/bun <the dependencies of the topic>
cp <skill>/templates/<topic>/* .        # keep the layout the topic describes
bun run typecheck                       # or the type check the topic names
bun test                                # or the runner the topic names
bun <skill>/scripts/<topic>/<audit>.ts  # the audits of the topic
```

A template must also pass the audits of the other topics it touches: a
CSS Module in any topic passes the stylesheet audit of `css`, a schema in
any topic passes the scans of `zod`, a `package.json` fragment passes the
audits of `bun` and `lint-format`. Topics are written separately and meet
in one project, so the seams are checked on purpose.

## Tools and their versions

The skill states facts about tools, and the facts age with every release.
`maintenance/tools.json` lists each tool with its package, the version the
skill was last checked against, the topics that speak about it and the
page with its release notes. The newest release comes from the npm
registry, for Node.js from its list of LTS releases and for an action of a
workflow from GitHub. What no program can look up (Java, the browsers, the
Agent Skills format) is listed under `manual` with the place to look.

```bash
bun maintenance/check-versions.ts            # everything at once, a few seconds
bun maintenance/check-versions.ts --offline  # only the list against the skill
```

It reports a tool with a newer release together with the topics to
revisit, and every place in the skill that states another version of a
tool than the list does. A place that does so on purpose (an example, a
range, the release in which a behaviour changed) is listed under
`otherVersions` of the tool with its reason. Exit 0 means every tool is at
its newest release and the skill agrees with the list.

When a tool has a newer release:

1. Read its release notes from the version in the list to the new one.
2. In a scratch project with the new version, run the templates and the
   scripts of every topic the list names for the tool.
3. Correct the references: changed defaults, renamed options, removed
   APIs, new features that replace a pattern the skill teaches.
4. Edit the version in `maintenance/tools.json` and the date, and the
   "checked against" line of the topics.
5. Run the check again until it prints `ok`.

A new tool that a topic starts to speak about gets its entry in the same
change. A package that a template or a reference installs or imports,
and an action that a workflow uses, is a finding while the list does not
have it, and so is a topic that uses a tool whose entry does not name it.

## What the scripts can do

`assets/security/script-powers.json` names every script that writes, starts
programs, uses the network, loads code of the project or reads the
environment, with the reason. A user reads it before the first run, so it must
be true: `maintenance/check-powers.ts` compares it with the code. A script gets
the fewest powers that do the work. `scripts/security/skill-audit.ts` runs over
the skill itself: a sign in it is removed, not explained.

## Making a release

1. The steps of "Before a commit and a push" in `AGENTS.md` are done, and the
   change is on `main` with green checks.
2. `commit=$(git rev-parse HEAD)`. It is the commit whose checks are green
   (`gh run list --commit "$commit"`), and after `git fetch` it is on
   `origin/main`.
3. `bun maintenance/checksums.ts > ../SHA256SUMS` in the clean tree of it.
4. `gh release create v<version> ../SHA256SUMS --target "$commit" --notes-file <notes>`
   with the entry of `CHANGELOG.md`. The full commit and not `main`: a push in
   between would give the release other files than the list. Attach the file in
   this command: releases are immutable, and nothing can be added afterwards.
5. Download the release and compare it: `git clone` at the tag,
   `gh release download`, `checksums.ts --verify`.

History on `main` and the tags `v*` cannot be rewritten or deleted.

## The skill checks itself by its own method

The scripts are code, so they get the evidence the skill asks for
everywhere else. The files in `tests/` hold laws over generated input and
the controls that show the checks cannot pass on nothing
(`tests/scripts.test.ts` for the scripts shared by several topics, and
one file per topic that has its own, such as `tests/css-scripts.test.ts`
and `tests/pwa-scripts.test.ts`):

- text that is not code (comments, strings, template text, regular
  expressions) never changes what a scanner reports;
- code inside a template expression is still code;
- no check passes on an empty input;
- the digest of a critical path ignores the order of its files and
  changes with any owner file.

`bun maintenance/check.ts` runs them, each file in its own process.

Each law was shown to fail against a seeded fault in a copy of the
scripts: strings left unblanked in the escape scan, template literals not
recognised in the layer check, a digest over the first file only in the
drift lock. Repeat that when a law is added or a scanner is changed: a law
that has never been red proves nothing.

## Evaluation scenarios

`evals/<topic>/scenarios.json` is a list of `{ id, skills, query, files,
expected_behavior }`. Run each query with and without the skill and compare
the behaviour with the list. Every topic has at least one scenario that
puts the agent under pressure to break a rule. The scenarios of this
repository have not been run through an automated harness.
