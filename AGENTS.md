# Working on this skill

This repository is one agent skill, `typescript-fullstack-developer`. The
product is the text and the files an agent loads, so every change is judged
by what a reading agent will do with it. `CONTRIBUTING.md` has the layout and the
steps for adding a topic. This file has the conditions that every change
must meet.

## What the skill is

1. A composite skill: one topic per side of development (the language,
   the runtime, the frameworks, verification), each in its own folders.
2. `SKILL.md` is a router. It holds the front matter, how to use the
   skill and one section per topic with links. It holds no rules.
3. The rules of a topic live in `references/<topic>/`, starting with
   `overview.md`. Files to copy live in `templates/<topic>/`, static data
   in `assets/<topic>/`, programs in `scripts/<topic>/`, scenarios in
   `evals/<topic>/scenarios.json`.

## Conditions

1. **Universal.** Nothing that depends on one company, project, machine or
   person: no product names, internal package names, private paths, team
   processes. The files about the repository itself (`README.md`,
   `MAINTAINERS.md`, `.github/`) may name it and its maintainers. Source material from other skills is input to learn from. It
   is never copied, and its origin is not named.
2. **Portable.** The front matter uses only the fields of the Agent Skills
   format (`name`, `description`, `license`, `compatibility`, `metadata`,
   `allowed-tools`). No feature that works in one agent only: no argument
   substitution, no command injection in the body, no agent-specific
   fields. Paths are relative to the skill root with forward slashes.
3. **Checked facts.** A statement about a tool is run against the
   installed version before it is written. A fact that depends on a
   version names the version. A fact that could not be checked is not
   written.
4. **One default per decision.** Give the default and the reason. Name an
   alternative only for the case where the default cannot be used.
5. **Rules with reasons.** A rule says what to do, why, and what the
   failure looks like. A rule the agent already follows without being told
   is left out.
6. **Code over prose.** A procedure with sharp edges becomes a script. A
   file that agents would otherwise write from scratch becomes a template.
   A list that a program reads becomes an asset.
7. **Templates pass as copied.** Every code template compiles and its
   tests pass in an empty project before any edit, and it passes the
   skill's own gate: formatted by the formatter and clean under the
   linter with the configuration of the `lint-format` topic. A skill that
   teaches a gate and ships code that fails it teaches the opposite. The
   place to edit is marked `SUBJECT`.
8. **Scripts are tools.** A script runs under Bun with no install step,
   never prompts, prints usage with `--help`, writes results to stdout and
   diagnostics to stderr, documents its exit codes in its header, and
   changes nothing unless a flag asks for it.
9. **Progressive loading.** The hub stays under 150 lines. A reference
   covers one subject, sits directly in its topic folder, is linked from
   the hub, and starts with `## Contents` when it is longer than 100
   lines. No reference is reachable only through another reference.
10. **Topics do not repeat each other.** A subject has one home. Another
    topic links to it instead of restating it.
11. **Topics meet in one project.** A decision that several topics share
    has one owner and the others follow it: the names of the
    `package.json` scripts and the type check command (`bun` and
    `typescript`), the test runner of a package (`vitest`), tokens, themes
    and layers (`css`), the gate and its exceptions (`quality-gates`),
    the order of evidence (`methodology`). A template passes the audits
    of every other topic it touches, and a change to a shared decision is
    made in all topics in the same change.
12. **Plain English.** Short sentences, one word per concept, no
    exclamation marks, a plain hyphen instead of a long dash. Every
    artifact of the repository is in English.

## The skill is verified by its own method

The skill asks for evidence before code. Its own code is held to the same
rule, wherever a statement can be checked by a program.

1. **Scripts are code with a contract.** Before a script is written or
   changed, its statements are written down: what it must report, what it
   must refuse, which exit code each outcome has. The header of the script
   is that contract.
2. **Evidence in the order of the skill.** Types first: scripts compile
   under the strict configuration of the `typescript` topic. Then laws
   where a statement says "for every": a scanner gives the same result
   whatever comments and strings surround the code, a check never passes
   on an empty input, a digest does not depend on the order of the files.
   Example tests only for what is left: the named cases of the contract.
3. **Every check is shown to fail.** A script that reports findings is
   run on an input with a seeded violation and must report it, and on a
   clean input and must not. A script that guards against an empty pass is
   run on nothing and must fail. The run is part of the change, not an
   assumption.
4. **Templates are statements about a tool.** A code template compiles and
   its tests pass in an empty project with the newest versions. Where a
   template claims that something does not compile, a line under
   `@ts-expect-error` proves it. A template with a law carries the seeded
   fault that the law catches.
5. **Facts in references are statements too.** A sentence about what a
   compiler, a runtime or a tool does is run against the installed newest
   version before it is written. What could not be run is left out or
   marked as read from the documentation and not run.
6. **The laws of the scripts live in `tests/`.** A new scanner or check
   adds its law there, and the law is shown to fail against a seeded fault
   in a copy of the script. `CONTRIBUTING.md` has the commands.
7. **The validator is a gate and follows the rules for gates.** It fails
   closed, it is shown red by breaking the rule it checks, and it is never
   loosened to let a change through.
8. **Where verification does not apply, say so.** Prose that states a
   convention or a judgement has no check. Do not invent one; do not
   claim one.

## Before a change is done

1. `bun maintenance/check.ts` prints `ok`. It runs the validator, the
   formatter, the linter, the type check and the laws.
2. Every changed template was copied into a scratch project outside this
   repository and passed there: the type check of the project
   (`bun run typecheck`, which covers a root that only holds references;
   a bare `tsc --noEmit` checks nothing there), the tests with the runner
   its topic names, and the lint and format gate of the `lint-format`
   topic with the configuration that topic ships.
3. Every changed script was run with `--help`, on a good input, on an
   input with a seeded violation and on a broken input, and gave the exit
   codes its header names. A script that changes a file was shown to
   restore it.
4. A new topic has at least three scenarios, and at least one of them
   puts the agent under pressure to break a rule of the topic.
5. `metadata.version` in `SKILL.md` is raised: patch for corrections,
   minor for a new topic, reference, template or script. That field is the
   only place of the version. `CHANGELOG.md` gets an entry under the same
   version in the same change.
6. `README.md` and `CONTRIBUTING.md` still tell the truth: the table of
   topics, the layout and the commands.
7. The audits and scans of the other topics were run over the changed
   templates, and one project that merges the changed templates with
   those of the neighbouring topics still passes its checks.

## Keeping the skill true

0. Every tool a topic speaks about is in `maintenance/tools.json` with
   the version the topic was checked against. A change that adds a tool,
   or checks a topic against a newer version, updates that file in the
   same change, and `bun maintenance/check-versions.ts` prints `ok`
   before the change is done. That file and `tests/` are for maintainers:
   nothing an agent loads may link to them.

1. One home per rule. When a rule moves, the old place gets a link, not a
   second copy.
2. A correction or a new fact about a tool goes into the reference that
   owns the subject in the same change that met it, with the version it
   was checked against.
3. A rule that turned out wrong is fixed or removed. It is not left next
   to a newer line that contradicts it.

## What does not belong here

1. Plans, task lists, notes of a working session and reports.
2. Dependencies. The repository has no `package.json`: scripts need only
   Bun, and templates are checked in a scratch project.
3. Generated output: build folders, caches, logs.
