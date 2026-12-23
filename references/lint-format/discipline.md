# Discipline: exceptions, adoption, green runs, the files of a change

Read this before turning a rule off, before lowering anything, when a new
rule has many findings, when a lint or format check blocks a change, and
before formatting in a working tree that holds other work.

## Contents

- A finding is fixed in the code first
- Turning a rule off: only in the configuration, with a reason
- Why never inline
- A gate never becomes a warning
- Adopting a rule in a codebase with many findings
- What an agent never does to get a green run
- Formatting only the files of the change
- The suppression scan

## A finding is fixed in the code first

Read the message and the help line. In order:

1. **The code is wrong.** The usual case. Change the code.
2. **The rule does not fit this kind of file.** For example, a rule about
   module scope applied to small helpers inside tests. Narrow the rule
   with an override for that kind of file, with a reason (next section).
3. **The rule does not fit the project.** Turn it off in the
   configuration, with a reason.

Cases 2 and 3 change the project's contract. An agent proposes them with
the reason and the number of findings, and the person who owns the
configuration decides. They are never done inside the change that
triggered the finding just to make it pass.

## Turning a rule off: only in the configuration, with a reason

```json
{
  "rules": {
    // Side-effect imports register modules and load styles; the rule cannot tell them from a mistake.
    "import/no-unassigned-import": "off"
  }
}
```

1. **The reason is a comment on the line above the entry.** It says why
   the rule is wrong for this code, not that it was noisy. "Too many
   findings" is a reason to adopt, not to switch off.
2. **As narrow as possible.** For one kind of file use an override with
   `files`. A whole category is never turned off to silence one rule.
3. **`off`, never `warn`.** A rule is either a gate or not a rule here.
4. **One entry per rule.** A rule set in two places, top level and an
   override, is set where the reader expects it, with the reason there.
5. `scripts/lint-format/lint-setup-audit.ts` lists every `off` entry
   without a comment above it.

## Why never inline

`// oxlint-disable-next-line`, `/* eslint-disable */`, `// oxfmt-ignore`,
`// prettier-ignore` and their other forms are not used.

1. The decision hides in a file nobody reviews for policy. The person who
   owns the configuration never sees it.
2. It has no reason. A comment form for one exists, nobody writes it.
3. It outlives its cause. The code under it changes and the directive
   silences the next, real finding on that line.
4. It spreads. An agent that sees one copies the pattern.

The configuration can express every legitimate exception: a rule off for
a glob, with its reason. A single file that is a true exception is named
in an override's `files`.

Already present directives are reported by
`options.reportUnusedDisableDirectives: "error"` once they silence
nothing, and listed by the suppression scan below. Remove them by fixing
the code or by moving the exception into the configuration.

## A gate never becomes a warning

Every entry is `error` or `off`. `options.denyWarnings` is `true`. A
warning that does not fail anything:

1. is printed among hundreds of others and read by nobody;
2. grows with every change, because nothing stops it;
3. makes "the build is green" mean nothing about that rule.

Lowering a rule from `error` to `warn` to get a green run is a weakening
of the gate. It is never done; adopt the rule instead.

## Adopting a rule in a codebase with many findings

Goal: the rule protects all new code from the day it is turned on, and
the old findings shrink to zero, without a warning, a directive or a
silent baseline.

1. **Measure.**

   ```bash
   bun <skill>/scripts/lint-format/rule-adoption.ts --rule typescript/no-floating-promises --owner <name>
   ```

   It runs the project's Oxlint with the project's configuration and only
   that rule, and prints the findings per folder.
2. **Few findings: fix them all in one change.** Turn the rule on as
   `error` and fix the code. This is the usual case.
3. **Many findings: turn the rule on as `error` at the top level, and off
   only for the folders that still have findings.** The script prints the
   override block:

   ```json
   {
     "overrides": [
       {
         "files": ["src/legacy/**", "src/reports/**"],
         "rules": {
           // Adoption of typescript/no-floating-promises: 41 findings left on 2026-12-21, owner <name>. Remove a folder when it is clean.
           "typescript/no-floating-promises": "off"
         }
       }
     ]
   }
   ```

   New folders get the rule at once. The list of folders only shrinks.
   Pass `--owner <name>` so the reason names who removes it. When such an
   override is acceptable and what it carries:
   `references/quality-gates/exceptions-and-ratchets.md` "The scope of
   each mechanism".
4. **Fix folder by folder.** Remove a folder from the list, run the script
   again and fix what it finds there: it does not measure the folders
   that are still on the list, and names them. The list of folders and the count
   in the reason go down in the same change.
5. **Done** when the override is empty and deleted.

Never adopt a rule by:

1. setting it to `warn` "for now";
2. adding the old files to `ignorePatterns` (it hides every rule there,
   not just the new one);
3. writing directives in front of every old finding;
4. raising `maxWarnings` to the current count.

## What an agent never does to get a green run

Each of these changes the gate without saying so. When the only way to
green is one of them, the agent stops and reports which one, why, and who
must decide.

1. Turn a rule or a category off, or from `error` to `warn`.
2. Add an inline directive of any form.
3. Add a path to `ignorePatterns`, `.gitignore`, `.prettierignore` or an
   ignore flag to hide findings in written code.
4. Remove `options.typeAware`, `denyWarnings` or
   `reportUnusedDisableDirectives`, or uninstall the backend.
5. Add `--quiet`, `--max-warnings <n>` with `n` above zero, `-A`, or a
   narrower path to the `lint:check` script or another gate script.
6. Run the gate on fewer files than the full gate does and report it as
   the full gate.
7. Skip the Git hook (`--no-verify`, `LEFTHOOK=0`) or remove a job from it
   or from CI.
8. Replace `oxfmt --check` with `oxfmt` in a gate, so it writes instead
   of failing.
9. Apply `--fix-suggestions` or `--fix-dangerously` across the project to
   make findings disappear.
10. Change a tsconfig so the type-aware backend stops building a program.

## Formatting only the files of the change

Another agent, another session or a person may have uncommitted work in
the same working tree. Bare `oxfmt` or `oxlint --fix` rewrites their files
too: the diff of the change now holds edits nobody asked for, and the
other work gets changes its author did not make.

1. Format and fix only the files the task changed:

   ```bash
   bun <skill>/scripts/lint-format/format-changed.ts --write
   ```

   It takes the changed and untracked files from Git (against `HEAD`, or
   against `--base <ref>`, or only staged files with `--staged`), drops
   deleted ones, runs Oxfmt in write mode on them and Oxlint with `--fix`
   on the code files among them, then reports what is left. Without
   `--write` it only checks. A change with no file the tools handle, or
   with ignored files only, is an input error (exit 2), not a pass; so is
   a check with `--staged` of a file that has unstaged changes too.
2. The full gate (`bun run verify`) still runs on the whole project. A
   check reads, it does not write, so it is safe in a shared tree.
3. When the whole repository needs formatting (a new Oxfmt version, a
   first adoption), that is its own change with nothing else in it, made
   when no other work is open.

## The suppression scan

```bash
bun <skill>/scripts/lint-format/suppression-scan.ts --base origin/main
```

It lists the lint and format directives that the change adds, against
the merge base of the given branch. Without `--base` it lists every
directive in the tree. Exit 1 means at least one was found. Each line is
removed by fixing the code or by moving the exception into the
configuration with a reason. A change that touches no file the scan reads
is an input error (exit 2), so a wrong `--base` cannot pass in silence.

TypeScript's own suppressions (`@ts-ignore`, `@ts-expect-error`, casts)
are the subject of the topic about the TypeScript language and its scan.
