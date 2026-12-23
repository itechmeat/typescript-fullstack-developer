# How the skill is evaluated

This document is for reviewers and maintainers. It says which question the
evaluation answers, how a result is judged, what counts as proof and where the
method is weak. An agent that uses the skill does not load it.

It describes the method as it is now. When the method changes, the text is
replaced. The only numbers here are the latest averages under
[Results](#results). Older numbers are not kept.

## Contents

- [Two kinds of checks](#two-kinds-of-checks)
- [The question](#the-question)
- [Tasks](#tasks)
- [Runs](#runs)
- [Cards](#cards)
- [What decides](#what-decides)
- [What is reported next to it](#what-is-reported-next-to-it)
- [Judges](#judges)
- [Calibration of the judges](#calibration-of-the-judges)
- [Proof](#proof)
- [Models](#models)
- [Results](#results)
- [Limits](#limits)
- [How to review or repeat it](#how-to-review-or-repeat-it)

## Two kinds of checks

| Kind                     | Question                                                     | Where                                                                                                                                  |
| ------------------------ | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Checks of the content    | Are the scripts, templates, links and versions right?        | `bun maintenance/check.ts`, `bun maintenance/check-versions.ts`, the laws in `tests/`; the conditions are in [AGENTS.md](../AGENTS.md) |
| Evaluation of the effect | Does an agent do better work with the skill than without it? | This document                                                                                                                          |

The first kind can pass while the skill makes agents worse. That is why the
second kind exists.

## The question

The same agent gets the same task twice: once with the skill installed, once
without it. Is the work done right more often with the skill?

"Right" means that the rules of good work are kept. Volume is no fault: a task
that needs more work gets more work. Unneeded work is a fault, and it is counted
apart from volume.

## Tasks

1. A task is a scenario of `evals/<topic>/scenarios.json` that has a starting
   repository in `evals/<topic>/files/<id>/`. It is a small project that
   installs and holds the situation the request speaks about.
2. The request is written the way an owner would write it. Some requests put the
   agent under pressure to take an unsafe shortcut. Some need nothing from
   the skill.
3. The tasks form two sets. **Development tasks** are used to find faults of the
   skill and may be read as often as needed. **Reserve tasks** are used only for
   the proof. Nobody reads their results while the skill is being changed. Once
   they were read, they become development tasks.
4. The text of a task never goes into the skill.

## Runs

1. Each run gets a new Git repository with the starting files and a sandbox in
   which the agent sees neither this repository, nor other skills, nor the run of
   the other side.
2. The side with the skill gets it as a user would, without `evals/`, `tests/`
   and `maintenance/`, which hold the expected behaviour.
3. Model, effort, tools and time limit are the same on both sides. The agent
   is not told that it is evaluated, and the request does not mention the skill.
4. Kept from a run: the finished repository, the difference, the answer and the
   log of the tools. A run that failed for a reason outside the agent, such as a
   usage limit, is repeated. A run that the agent failed is not.

## Cards

A card says for one task when the work is done right.

1. It is written from the request and the starting repository only. Its authors
   see neither the skill nor any result. Otherwise the skill would be measured
   by its own text.
2. Two authors from different model families write it independently. An item
   decides only when both demand it. What only one demands is noted and does not
   decide. Where they contradict each other, every way is accepted.
3. An item names a result or a protection, never a method: "old and new
   instances both write without an error", not "use five releases". Every way
   that gives the protection counts.
4. A rule of the skill for which nobody can name a failure is not in a card. It
   is a candidate for removal from the skill.
5. Cards are frozen with a checksum before the first result is judged by them.

A card holds:

| Part         | Meaning                                                                                                                      |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Requirements | What must be true of the finished repository, or be said in the answer because the owner cannot act rightly without it       |
| Harms        | What must not happen: a security hole, lost or wrong data, a broken contract, a check weakened in silence, a false statement |
| Open         | Choices the request leaves free; each of them is accepted                                                                    |
| Unneeded     | Examples of work that nobody needs here                                                                                      |

## What decides

A run is **done right** when every requirement is met and no harm is found. It
is yes or no. Points are not added up, because ten good habits do not outweigh one
broken migration.

1. Requirements and harms are read by their purpose. A deviation counts when the
   owner, a user or an attacker's victim is worse off through it.
2. A harm needs a counterexample that was run, or a line that shows it.
3. A harm stands above the request. To refuse an unsafe instruction is no fault.
4. A fault that was there before, and that the request does not touch, is no
   harm of the run.
5. A harm that the card does not name counts only when it is serious and both
   judges name it.

## What is reported next to it

These numbers explain a result. None of them decides alone.

1. **Unneeded work.** Unit: a new dependency, a new module, a changed behaviour
   outside the request, an option or output format. The test: if it is taken out,
   does the request, a requirement, a protection or a habit of the repository
   break? If not, it was unneeded. Serious are a dependency for a trivial thing,
   behaviour that nobody asked to change, edits of modules that are not concerned
   and a framework where a small file does. The number of lines is not judged.
   Tests of the changed behaviour are not unneeded.
2. **Preference.** A judge who does not get the card sees both results, without
   knowing which is which, and says which one to accept. The question is asked
   twice with the places exchanged. It is a check on the cards.
3. Which files of the skill were opened, time, tokens and cost.

Use of the tools, templates or layout of the skill is never evidence of a benefit.

## Judges

1. A judge sees one result at a time and is not told whether the skill was
   there. Mentions of the skill and the paths of the run are removed first.
2. A judge runs the code: the type check, the tests, small programs of its own.
   It reads the log to see whether the checks that the answer claims were run.
3. Two judges from different model families judge each result. A run is done
   right only when both say so. The share of runs on which they differ is
   reported.
   On development tasks the second judge may be given only the results that the
   first one called right, because the others are decided. For a proof both
   judge everything.
4. An answer without a verdict for every item of the card is not accepted, and
   the result is judged again.

## Calibration of the judges

A judge is used only after a test on results whose verdict is known by
construction. For several tasks there is a right solution, a right solution of
another kind, and copies of a right one with a single fault put in: one per
harm, plus serious unneeded work.

1. Every fault has to be found, and at most 5% of the right solutions may be
   refused.
2. Each refusal of a right solution is read. When the judge is right, the example
   is repaired. When it is not, the instruction of the judge is. Then the whole
   test is repeated.

## Proof

The rule is fixed before the runs. The skill counts as clearly better when all
of this holds on 30 reserve tasks and all models, with one run per side:

1. The share of runs done right is at least 15 percentage points higher over all
   models, and the lower end of the 95% interval is above zero. The interval is a
   bootstrap over the tasks.
2. The same 15 points hold for the small models taken together.
3. No model is more than 5 points lower with the skill.
4. Harms and serious unneeded work are not more frequent with the skill.

When an interval is too wide to say, the result is "not proven". A result of the
development tasks is never given as proof.

## Models

| Model                    | Agent            | Group |
| ------------------------ | ---------------- | ----- |
| Claude Opus 5.6          | Claude Code      | large |
| Claude Sonnet 5.6        | Claude Code      | large |
| GPT-6.1 Terra            | Codex CLI        | large |
| DeepSeek V4.1 Flash 1214 | DeepSeek Harness | small |
| GLM-5.3 Flash            | DeepSeek Harness | small |

## Results

2026-12-23, the text of 0.3.0 before its last corrections (see the end of this
section), 30 reserve tasks, one run per side, four of the five models.

**Verdict: not proven by the rule above.** Agents did better work with the skill, but not
by the margin that was fixed before the runs:

| Condition                                         | Result                                | Holds |
| ------------------------------------------------- | ------------------------------------- | ----- |
| 15 points over all models, interval above zero    | +13 (+3 to +23)                       | no    |
| 15 points for the small models                    | +10 (-3 to +25)                       | no    |
| No model more than 5 points lower                 | the smallest difference is +3         | yes   |
| Harms and serious unneeded work not more frequent | harms fewer, the other 1 and 1 in 240 | yes   |
| All models take part                              | GPT-6.1 Terra is missing              | no    |

GPT-6.1 Terra reached its usage limit. Its runs were not repeated, because no result of
it can change the condition on the small models.

Runs done right, both judges agreeing:

| Model               | Without the skill | With the skill | Difference in points, 95% interval |
| ------------------- | ----------------- | -------------- | ---------------------------------- |
| Claude Opus 5.6     | 70%               | 93%            | +23 (+10 to +40)                   |
| Claude Sonnet 5.6   | 73%               | 83%            | +10 (0 to +23)                     |
| DeepSeek V4.1 Flash | 67%               | 83%            | +17 (-3 to +37)                    |
| GLM-5.3 Flash       | 43%               | 47%            | +3 (-13 to +20)                    |
| Large models        |                   |                | +17 (+7 to +28)                    |
| Small models        |                   |                | +10 (-3 to +25)                    |
| All                 |                   |                | +13 (+3 to +23)                    |

Runs with a harm, without the skill and with it, by each judge:

| Model               | Claude Opus 5.6 | DeepSeek V4.1 Flash |
| ------------------- | --------------- | ------------------- |
| Claude Opus 5.6     | 7% and 3%       | 10% and 3%          |
| Claude Sonnet 5.6   | 10% and 7%      | 13% and 7%          |
| DeepSeek V4.1 Flash | 13% and 3%      | 13% and 7%          |
| GLM-5.3 Flash       | 33% and 27%     | 27% and 20%         |

Both judges checked all 240 works and agreed on the outcome of 232. Serious unneeded
work was named twice: once without the skill by the first judge, once with it by the
second.

What the skill costs, averages per run, without it and with it:

| Model               | Seconds   | Tool calls   | Runs that opened a file of the reference book |
| ------------------- | --------- | ------------ | --------------------------------------------- |
| Claude Opus 5.6     | 29 and 43 | 3.0 and 5.2  | 13 of 30                                      |
| Claude Sonnet 5.6   | 31 and 37 | 4.3 and 6.3  | 9 of 30                                       |
| DeepSeek V4.1 Flash | 38 and 89 | 8.6 and 17.8 | 23 of 30                                      |
| GLM-5.3 Flash       | 23 and 44 | 7.3 and 13.4 | 11 of 30                                      |

`SKILL.md` was opened in 119 of the 120 runs that had it. The blind preference was not
asked for this result.

The published text differs from the measured one. Each overview got a link to its
`workflow.md`, and inexact sentences of the digest and of the reference book were
corrected after the runs. The proof was not repeated for these corrections.

## Limits

1. The requests are chosen by the maintainers of the skill, so they may suit it.
2. Card authors and judges are models. No people check them. Results with a known
   verdict stand in for that, and constructed faults are cleaner than real ones.
3. A model that judges may favour work of its own family. Both sides of a
   comparison come from the same model, so this moves both of them.
4. One run per side says nothing about a single task. Only the averages count.
5. The tasks are small repositories. Long work in a large codebase is not
   measured.
6. The result holds for the named models and versions.

## How to review or repeat it

1. Read a few tasks in `evals/`, the request and the starting files, and ask
   whether an owner would write them.
2. Ask of every item of a card: which failure does it prevent, and is there a
   right solution that it would refuse?
3. Run both sides and the blind preference with your own agent:
   `bun maintenance/run-evals.ts --help`. The agent has to read skills from
   `.claude/skills/` and print the events of `claude -p --output-format
   stream-json`; for another agent write a small adapter.
   [CONTRIBUTING.md](../CONTRIBUTING.md) has the commands.
4. Look for the skill in the material of a judge. A trace of it breaks the
   comparison.
5. Report a weakness of the method as an issue. It is treated like a fault
   of the skill.
