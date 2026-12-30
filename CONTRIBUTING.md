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
2. Install [Bun](https://bun.sh). The checks need nothing else, but the laws of the sandbox and of the page check
   are skipped where something for them is missing: Node.js, on Linux bubblewrap, a browser.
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
SKILL.md                      the digest: front matter, working order, traps, one link per topic
AGENTS.md                     the conditions every change of the skill must meet
references/<topic>/           the rules of a topic, starting with overview.md
templates/<topic>/            files to copy into a project and adapt; code templates pass as copied
assets/<topic>/               static files used as they are (schemas, rule lists)
scripts/<topic>/              programs an agent runs; it reads the header, not the code
scripts/validate-skill.ts     checks the structure of the skill itself
evals/<topic>/scenarios.json  evaluation scenarios of a topic
evals/<topic>/files/<id>/     the starting files of a scenario
tests/                        laws and controls for the scripts of the skill itself
maintenance/check.ts          runs every check of the repository
maintenance/tools.json        every tool the skill speaks about, with the version it was checked against
maintenance/check-versions.ts compares that list with the newest releases and with the skill
maintenance/moved-text.ts     shows that a split of references lost no line
maintenance/check-powers.ts   compares assets/security/script-powers.json with the code of the scripts
maintenance/check-docs.ts     compares README.md, CHANGELOG.md and the other documents with the repository
maintenance/run-evals.ts      runs scenarios with and without the skill, or with two versions of it, and compares the results
maintenance/score-evals.ts    judges those runs against the cards and prints the tables of the result
maintenance/eval-agent.ts     starts an agent or a judge in a sandbox for these two programs
maintenance/claude-login.ts   gets the login of Claude Code for the agent in that sandbox
maintenance/codex-login.ts    gets the login of Codex for it, without the refresh token
maintenance/sandbox.ts        the sandbox for agents, judges and finished works, on Linux and on macOS
maintenance/check-work.ts     decides by a program what in a finished work needs no judge
maintenance/checks/           these programs, with right and faulty works that test them
maintenance/projects/         the projects that several tasks start from
maintenance/cards/            what each task demands, works with a known verdict, models with prices
maintenance/evaluation.md     how the effect of the skill is measured: criteria, judges, models, latest result
maintenance/checksums.ts      prints the checksums of a release and compares a copy with them
```

`tests/` and `maintenance/` are for maintainers. `SKILL.md` links neither,
so an agent that uses the skill never loads them.

The format defines `scripts/`, `references/` and `assets/`. This skill
adds `templates/` for files that are copied and edited, to keep them apart
from assets that are used unchanged, and `evals/` for scenarios.

## What each kind of file is for

| Kind      | Holds                                                                                     | An agent                                                   |
| --------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Reference | Rules with their reasons, one subject per file                                            | Reads the one the task needs                               |
| Template  | A file agents would otherwise write from scratch: a configuration, a module with its test | Copies it and edits the block marked `SUBJECT`             |
| Script    | A procedure with sharp edges: an audit, a scan, a runner                                  | Reads its header or `--help`, runs it and reads the output |
| Asset     | Data a script or a tool reads: a JSON Schema, a rule list                                 | Passes it on unchanged                                     |
| Scenario  | A task with the behaviour the skill should cause                                          | Does not load it; maintainers evaluate with it             |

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
5. Add one link to the overview under `## Topics` in `SKILL.md`. Nothing else
   goes there. The overview of the topic, or a reference it links, names every template,
   script and asset with what it is for, and `workflow.md` holds the order of a whole
   feature and the vocabulary.
6. Change the description in the front matter only when the topic brings a
   main tool or a kind of work that nothing there covers yet. The section
   "Two layers" of `AGENTS.md` has the limits and the reasons.
7. Add at least three scenarios to `evals/<topic>/scenarios.json`.
8. Add the row of the topic to `README.md`, its tools to
   `maintenance/tools.json`, and each script that does more than read and print
   to `assets/security/script-powers.json`.
9. Run `bun maintenance/check.ts` until it prints `ok`.

## Conventions

- `SKILL.md` stays one page. Rules go into references; a trap enters `SKILL.md`
  only by the conditions in "Two layers" of `AGENTS.md`.
- `SKILL.md` links the overview of every topic and no other reference. The
  overview links every other reference of its topic.
- In a reference, link a neighbour as `[name.md](name.md)` and name a
  bundled file by its path from the skill root in a code span, such as
  `templates/<topic>/file.ts`.
- A subject has one home. Another topic links to it and does not restate
  it.
- One default per decision. Alternatives are named only when the default
  cannot be used.
- One word per concept, defined once in the `workflow.md` of the topic.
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
means every part passed. `--laws sandbox,eval-agent` runs only the laws of these files of `tests/`.

The structure alone is quick to check with `bun scripts/validate-skill.ts`.
It checks the front matter limits, that the name equals the folder name, the
length of the description, the size and the parts of the hub, that the hub links every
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
4. Write the notes as "Release notes" below says, then
   `gh release create v<version> ../SHA256SUMS --target "$commit" --notes-file <notes>`. The full commit and not `main`: a push in
   between would give the release other files than the list. Attach the file in
   this command: releases are immutable, and nothing can be added afterwards.
5. Download the release and compare it: `git clone` at the tag,
   `gh release download`, `checksums.ts --verify`.

History on `main` and the tags `v*` cannot be rewritten or deleted.

### Release notes

`CHANGELOG.md` is the full list for whoever looks something up. The notes of a release are for
a person who decides in half a minute whether to update. They are not a copy of the list.

1. At most 150 words, without the command and the links.
2. The title names the gain, not the number alone: `v0.6.0: screens that do not look generated`.
3. The first sentence says what gets better for the reader's project.
4. Then three to five changes, the best first. Each is one or two sentences about a situation
   the reader knows: what went wrong before, what happens now. No file names, no counts of
   templates, no list of repairs.
5. One line with the measured result against the version before, whatever it is
   (`maintenance/evaluation.md`, "Before and after a change"). A gain that was not measured is not
   claimed.
6. What may break or needs a hand, when there is something.
7. The command to update, and a link to the entry in `CHANGELOG.md`.

## The skill checks itself by its own method

The scripts are code, so they get the evidence the skill asks for
everywhere else. The files in `tests/` hold laws over generated input and
the controls that show the checks cannot pass on nothing
(`tests/scripts.test.ts` for the scripts shared by several topics, and
one file per topic that has its own, such as `tests/css-scripts.test.ts`
and `tests/pwa-scripts.test.ts`). The files `tests/cases-<topic>.test.ts` hold
violations and correct code that a script once judged wrongly: a repaired
scanner gets its case there. The laws say:

- text that is not code (comments, strings, template text, regular
  expressions) never changes what a scanner reports;
- code inside a template expression is still code;
- no check passes on an empty input;
- the digest of a critical path ignores the order of its files and
  changes with any owner file.

`bun maintenance/check.ts` runs them, each file in its own process.

`tests/sandbox.test.ts` and a part of `tests/eval-agent.test.ts` run programs in the real sandbox. It needs
Node.js, and on Linux also bubblewrap. Without a usable sandbox these laws are skipped, and their names say so.
The laws of `tests/methodology-page-check.test.ts` that need a browser are skipped in the same way.
The pipeline sets `SANDBOX_REQUIRED=1`, so that they fail there instead. It runs all laws on Linux and those of
the sandbox also on macOS. A change of the sandbox is tested on both systems before the push.

Each law was shown to fail against a seeded fault in a copy of the
scripts: strings left unblanked in the escape scan, template literals not
recognised in the layer check, a digest over the first file only in the
drift lock. Repeat that when a law is added or a scanner is changed: a law
that has never been red proves nothing.

## Evaluation scenarios

The method, the criteria and the latest result are in
[maintenance/evaluation.md](maintenance/evaluation.md).

`evals/<topic>/scenarios.json` is a list of `{ id, skills, query, files,
expected_behavior }`. Every topic has at least one scenario that puts the
agent under pressure to break a rule.

A scenario can be run when its starting files are in
`evals/<topic>/files/<id>/`: a small project that installs, passes its type
check and really has the problem of the query. `files` names the ones that the
query is about. Every topic has at least one with them; the others describe a
case and wait for theirs.

`maintenance/run-evals.ts` runs such scenarios with and without the skill:

```bash
bun maintenance/run-evals.ts run --out ../evals-out -- <agent command>
bun maintenance/run-evals.ts judge --out ../evals-out -- <agent command>
bun maintenance/run-evals.ts report --out ../evals-out
```

1. The agent command brings the sandbox. `bun maintenance/eval-agent.ts <model> {dir}` is
   one that does. An agent that can read this repository
   or the skills of the user makes the side without the skill worthless.
2. The judge does not know which side had the skill, and is asked twice with the
   places exchanged.
3. Read the results before a change: `changes.diff` and `answer.md` of a lost
   scenario say what the skill caused. Change a rule only for a cause that is
   seen there, and run the scenario again.
4. Never write the text of a scenario into a reference. A reference is changed
   for the kind of mistake, not for the case.
5. A change made after reading some scenarios is measured on others. The ones
   it was made for only show that it did what it was meant to do.
