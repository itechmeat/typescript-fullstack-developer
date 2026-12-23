# Quality gates: overview

Read this file first when writing or changing a check script, a guard, an
architecture rule or a build pipeline, and when a gate passes although
something is wrong.

A gate is code whose only output is a verdict. This topic is about making
that verdict true: checks that cannot pass without checking, boundaries
between modules that a program enforces, and a pipeline that runs the same
checks everywhere.

The checks of single tools have their own topics: the type check in
typescript, lint and format in lint-format, the evidence for behaviour in
methodology and formal-verification. This topic covers what is left: the
checks a project writes for its own rules, and how all checks are put
together.

## Contents

- Why a topic of its own
- Rules that always apply
- Which check for which rule
- The workflow for a new check
- Where to read more
- Vocabulary
- Tools of this topic

## Why a topic of its own

The usual failure of a gate is not that it is missing. It is that it is
there, green, and checks nothing: the folder it scans was renamed, every
item was filtered out, the tool exited early with code 0, the rule is a
stub with a convincing name. A green run of such a gate is worse than no
gate, because people and agents stop looking.

A rule written as a sentence in an instruction file is followed most of
the time. A rule written as a check is followed every time, and it tells
the author at once. So every rule that matters moves as far towards a
program as it can: a type, then a lint rule, then a check script, and only
what cannot be checked stays prose.

## Rules that always apply

1. **A check fails closed.** Missing input, unreadable input, an
   unexpected shape, nothing to check: each is a failure with a message,
   never an empty result.
2. **A check is shown to fail.** Before it is trusted, the rule it guards
   is broken on purpose and the check is seen red, for that reason. A
   check that was never red is not a check.
3. **A pass says what was measured.** "Checked 42 of 42 files" and not
   "ok". A count of zero is a failure.
4. **A gate is an error or it is off.** No warning that does not fail the
   run, no "informational" step that everyone learns to scroll past.
5. **An exception is written down, owned and dated.** It lives in a list
   next to the check with a reason a reviewer can test. The list only
   gets shorter, and an entry that no longer applies is itself a finding.
6. **The same commands run everywhere.** The hook, the developer, the
   agent and the build pipeline call the same scripts with the same
   options.
7. **A green pipeline proves what it checks.** A boundary nobody checks
   is not proven by silence. Before relying on a gate, read what it does.
8. **A gate is never weakened to get a pass.** Loosening a check,
   widening an exception or removing a step is a decision of the owner of
   the rule.
9. **A failure of a tool is reproduced before it is worked around.** Read
   the log of the real run. A workaround for a failure that does not occur
   makes the pipeline differ for nothing.

## Which check for which rule

| The rule is about | Put it in | Reference |
| --- | --- | --- |
| Shapes, states, units, exhaustive handling | Types | The topic typescript |
| A pattern in one file: a forbidden call, a floating promise | A lint rule | The topic lint-format |
| Behaviour | Types, a law, a model, an example test | The topics methodology and formal-verification |
| Which module may import which, cycles, the entry of a module | `scripts/quality-gates/layer-check.ts` | [boundary-check.md](boundary-check.md) |
| Anything across files that the tools above cannot see: the manifest and the tree agree, every package has its scripts, generated files are current, versions are pinned | A check script of the project | [writing-checks.md](writing-checks.md) |
| A pattern in source text that no lint rule covers | A scanner | [source-scanners.md](source-scanners.md) |
| A number that must not get worse: escapes, bundle size, findings of a new rule | A ratchet with a saved baseline | [exceptions-and-ratchets.md](exceptions-and-ratchets.md) |

Prefer the higher row. A check script is the most expensive form: it is
code that must itself be right.

## The workflow for a new check

```
- [ ] 1. State the rule in one sentence, and what breaks when it is violated
- [ ] 2. Choose the cheapest form from the table above
- [ ] 3. Decide where the list of items comes from: a declaration, not what happens to be on disk
- [ ] 4. Write the check from templates/quality-gates/check.ts
- [ ] 5. Write its tests: a pass, a finding, nothing to check, an unreadable item, a shape it does not know
- [ ] 6. Break the rule in the real repository and see the check go red; restore
- [ ] 7. Run it on the real repository; record existing violations as dated exceptions or fix them
- [ ] 8. Wire it into the one script that the hook and the pipeline both call
- [ ] 9. Document it where the rule is stated, with the command
```

## Where to read more

| Read | When |
| --- | --- |
| [writing-checks.md](writing-checks.md) | Writing or reviewing a check script: failing closed, counts, per-item verdicts, canonical comparison, the output contract |
| [source-scanners.md](source-scanners.md) | A check that reads source code as text: comments and strings, the shapes of an import, false positives |
| [boundaries.md](boundaries.md) | Layers, ports and adapters, the entry of a module, cycles, the public surface |
| [boundary-check.md](boundary-check.md) | Setting up the layer check, reading its result, adopting it in existing code |
| [exceptions-and-ratchets.md](exceptions-and-ratchets.md) | Adopting a rule in a codebase that breaks it, allow lists, baselines, proving that a gate can fail |
| [pipeline.md](pipeline.md) | The order of the checks, tiers, the same commands locally and in the build, permissions, speed |

## Vocabulary

- **Gate**: a check whose failure stops a commit, a merge or a release.
- **Check script** or **guard**: a program of the project that verifies
  one of its own rules.
- **Fail closed**: when in doubt, fail. The opposite, fail open, passes
  when it could not check.
- **Vacuous pass**: a pass that came from checking nothing.
- **Layer**: a group of modules with a position in an order. Imports go
  to the same or a lower layer.
- **Door**: the entry file of a module folder, the only file that code
  outside the folder may import.
- **Ratchet**: a check that lets a number go down and never up.
- **Baseline**: the saved state a ratchet compares with.

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/quality-gates/check.ts` | The skeleton of a check script that cannot pass without checking, with `templates/quality-gates/check.test.ts` |
| `templates/quality-gates/layers.json` | The configuration of the layer check: layers from the lowest, doors, exceptions |
| `scripts/quality-gates/layer-check.ts` | Reports imports that go up a layer or past a door, cycles, files in no layer, and exceptions that are over |
| `assets/quality-gates/layers.schema.json` | The JSON Schema of `layers.json` |
