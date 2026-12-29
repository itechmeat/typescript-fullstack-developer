# Methodology: overview

Read this file first when starting a feature, a fix or a refactoring, and
whenever the question is how to go about the work, not how to write a line
of code. It gives the method of this skill and says which other file of
the folder a task needs.

## Contents

- Where to read more
- Rules that always apply
- The method in one page
- Scaling the method to the task
- Tools of this topic

## Where to read more

| Read | When |
| --- | --- |
| [spec-driven.md](spec-driven.md) | Writing, reading or changing a specification; a task with no written requirement; a specification that drifted from the code |
| [domain-modeling.md](domain-modeling.md) | Naming things, drawing module borders, designing the types of a business rule, a glossary |
| [evidence-and-tests.md](evidence-and-tests.md) | Deciding what proves a requirement, what example tests are for, what not to write |
| [test-suite-care.md](test-suite-care.md) | A suite that is too large, which tests to keep and which to delete, reviewing tests |
| [mutation-testing.md](mutation-testing.md) | Showing that tests notice a mistake: the sample, a full run with Stryker, reading survivors |
| [page-check.md](page-check.md) | Seeing a changed page work in a browser: loading, failure, a form, a redirect, without a package or a mock server |
| [change-loop.md](change-loop.md) | The steps of one change in detail, working with agents and reviewers, the report |
| [delegation.md](delegation.md) | Splitting work between agents, writing a brief, receiving a result, reading long output, review rounds that end |
| [existing-project.md](existing-project.md) | A project with its own tools, habits or older versions starts to use this skill, or disagrees with it |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

1. **No code before a requirement.** Every change serves a requirement
   that is written down and that a person can read in a few minutes. When
   there is none, writing it is the first step of the work.
2. **Requirements come from the owner of the problem**, not from the
   implementation. An agent may draft a specification; a person who owns
   the outcome decides what it says.
3. **One language.** The words of the specification are the names in the
   code. A second word for the same thing is a defect.
4. **Evidence before code, and it fails first.** A check that was never
   seen red is not evidence. The failure is read: it must fail for the
   reason the requirement names.
5. **Strongest cheap evidence first.** Types, then a law, then a model,
   then an example. An example test is written only for what the others
   leave open, and the plan says which those are.
6. **The author does not grade the work.** What decides is a check in
   code, or a reviewer in a fresh context. "Done" from the author of the
   change is a claim.
7. **The number of tests is a cost.** Every test must be able to fail for
   a reason that matters, and no two tests fail for the same reason. Tests
   that do neither are deleted.
8. **A check is never weakened to get a green run.** Changing a
   requirement, a statement or a check is a decision of the owner:
   [../formal-verification/change-control.md](../formal-verification/change-control.md).
9. **A person decides what matters.** Which journeys the business cares
   about, whether a counterexample is a defect or intended behaviour, when
   the evidence is enough.

## The method in one page

Development follows three disciplines, each answering one question.

| Discipline | Question | Product |
| --- | --- | --- |
| Spec-driven (SDD) | What must the system do, and how will we know? | A short specification with checkable requirements, agreed before code |
| Domain-driven (DDD) | In which words and shapes does the problem exist? | One language, module borders that follow the domain, a model whose types refuse illegal states |
| Test-driven (TDD) | Is each requirement shown to hold, and was the check seen to fail first? | Evidence written before the code |

The third one is where this skill differs from the usual reading. "Test
first" means **evidence first**, and a test is the last kind of evidence
to reach for, not the first. For every requirement choose the strongest
cheap evidence in this order:

1. **Types.** The wrong program does not compile.
2. **A law.** A property holds for every generated input.
3. **A model.** An invariant holds in every reachable state of a protocol.
4. **An example test.** One named case, written only for what the first
   three do not say.

Which one a requirement gets is decided in
[evidence-and-tests.md](evidence-and-tests.md), here and nowhere else. How the
first three are written is the subject of the topic formal-verification:
[../formal-verification/overview.md](../formal-verification/overview.md).
This topic owns the frame around them: the specification the statements
come from, the model the types express, and the discipline about how many
tests are written at all.

## Scaling the method to the task

The method is the same at every size; the amount of writing is not.

| Task | Specification | Model | Evidence |
| --- | --- | --- | --- |
| A typo, a rename, a dependency bump | One line: what and why | Unchanged | The existing checks stay green. Say so |
| A bug | The requirement that was broken, quoted or written now | Ask why the types allowed it | A check that reproduces the bug, seen failing, then the fix |
| A feature in one module | A short specification: requirements with scenarios | New or changed types first | The evidence plan, step by step |
| A feature across modules, or a protocol | The specification plus a design note on the contexts and their contracts | The contract between contexts | As above, and a model for the protocol |
| A spike to learn something | The question and the stop condition | Throwaway | None. The code is deleted and the finding goes into the specification |

Do not skip the method for a small task; shrink it. One sentence of
requirement and one check seen failing is the method at its smallest.

**The method decides how the asked work is done, not how much work is
done.** The owner has to read, merge and keep every line. In a repository that
does not work this way yet:

1. The requirement stands in the report or the test name. A specification,
   a glossary or a plan becomes a file only where the project keeps such
   files or the owner wants them.
2. The check uses the test tools that are there. A law can be a loop over the
   values around the edge; it brings in a new dependency only when the inputs
   cannot be listed.
3. A check is as small as its failure: the neighbours of a limit and a
   sample, not every combination.
4. A feature is done when it can be used where the request says: the existing
   operation takes the new input, applies the rule and returns what has to be
   stored. A correct module that nothing calls is not the feature.
5. What would be worth adding is named in the report in one line each, with the
   reason, and is not built.

## Tools of this topic

| File | Use |
| --- | --- |
| `templates/methodology/spec.md` | A specification: purpose, requirements with scenarios, what is out of scope |
| `templates/methodology/glossary.md` | The words of one context |
| `templates/methodology/evidence-plan.md` | Requirement by requirement: the evidence chosen and what is left for examples |
| `templates/methodology/aggregate.ts` | A domain aggregate: states as a union, operations that keep the invariants, with `templates/methodology/aggregate.test.ts`, where one law with a simple model replaces a suite of examples |
| `scripts/methodology/mutation-sample.ts` | Makes a few wrong edits to a file and reports which ones the tests miss. Exit code 3: inconclusive, a run ended by time, signal or a broken runner |
| `scripts/methodology/page-check.ts` | Opens a page in a browser of the computer, answers its requests from a plan, clicks and types, and says what the page showed |
| `scripts/methodology/test-inventory.ts` | Counts tests against code and lists the tests that prove little |
