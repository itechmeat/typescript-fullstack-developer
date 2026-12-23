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

## Where to read more

| Read | When |
| --- | --- |
| [writing-checks.md](writing-checks.md) | Writing or reviewing a check script: failing closed, counts, per-item verdicts, canonical comparison, the output contract |
| [source-scanners.md](source-scanners.md) | A check that reads source code as text: comments and strings, the shapes of an import, false positives |
| [boundaries.md](boundaries.md) | Layers, ports and adapters, the entry of a module, cycles, the public surface |
| [boundary-check.md](boundary-check.md) | Setting up the layer check, reading its result, adopting it in existing code |
| [exceptions-and-ratchets.md](exceptions-and-ratchets.md) | Adopting a rule in a codebase that breaks it, allow lists, baselines, proving that a gate can fail |
| [pipeline.md](pipeline.md) | The order of the checks, tiers, the same commands locally and in the build, permissions, speed |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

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
6. **The same commands run everywhere.** The developer, the agent and the
   build pipeline call the same scripts with the same options. Only a hook
   narrows them to the staged files.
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
| A pattern in one file: a forbidden call, a package forbidden in a folder, a floating promise | A lint rule | The topic lint-format |
| Behaviour | Types, a law, a model, an example test | The topics methodology and formal-verification |
| Which module may import which, cycles, the entry of a module | `scripts/quality-gates/layer-check.ts` | [boundary-check.md](boundary-check.md) |
| Anything across files that the tools above cannot see: the manifest and the tree agree, every package has its scripts, generated files are current, versions are pinned | A check script of the project | [writing-checks.md](writing-checks.md) |
| A pattern in source text that no lint rule covers | A scanner | [source-scanners.md](source-scanners.md) |
| A number that must not get worse: escapes, bundle size, findings of a new rule | A ratchet with a saved baseline | [exceptions-and-ratchets.md](exceptions-and-ratchets.md) |

Prefer the higher row. A check script is the most expensive form: it is
code that must itself be right.

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/quality-gates/small-check.ts` | One rule in one file, the default |
| `templates/quality-gates/check.ts` | For findings that a program reads: the skeleton of a check script that cannot pass without checking, with `templates/quality-gates/check.test.ts` |
| `templates/quality-gates/layers.json` | The configuration of the layer check: layers from the lowest, doors, exceptions |
| `scripts/quality-gates/layer-check.ts` | Reports imports that go up a layer or past a door, cycles, files in no layer, and exceptions that are over |
| `assets/quality-gates/layers.schema.json` | The JSON Schema of `layers.json` |
