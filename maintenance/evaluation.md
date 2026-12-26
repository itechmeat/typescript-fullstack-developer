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
- [Repeat for a new version](#repeat-for-a-new-version)
- [Models](#models)
- [Results](#results)
- [Limits](#limits)
- [How to review it](#how-to-review-it)
- [How to repeat it](#how-to-repeat-it)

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
   they were read, they become development tasks. Their cards are in the repository for
   whoever repeats a measurement. Who changes the skill does not read them.
4. The text of a task never goes into the skill.

## Runs

1. Each run gets a new Git repository with the starting files and a sandbox in
   which the agent sees neither this repository, nor other skills, nor the run of
   the other side.
2. The side with the skill gets it as a user would, without `evals/`, `tests/`
   and `maintenance/`, which hold the expected behaviour.
3. Model, effort, tools and time limit are the same on both sides. The agent
   is not told that it is evaluated, and the request does not mention the skill.
   **Every model runs at high effort**, or at the level of its tool that means the same under
   another name. The command of the run sets it. A default of the tool or of an account is not
   relied on, because it differs between models and changes.
4. Kept from a run: the finished repository, the difference, the answer and the
   log of the tools. A run that failed for a reason outside the agent, such as a
   usage limit, is repeated. A run that the agent failed is not: it counts as not right.
   What the agent did to the history of its repository, even its removal, is no reason to
   repeat a run. The change is taken against a copy of the start that the agent cannot reach.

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
5. Cards are frozen before the first result is judged by them.
6. The cards are in `maintenance/cards/`, one file per set. The history of these files shows
   every later change.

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
   judges name it. A person reads whether they mean the same one.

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
3. **Time and price**, without the skill and with it, in the same table as the runs done right.
   The time is the average of a run from the request to the last answer. The price is worked out from
   the tokens of the log, cached ones apart, by the price list of OpenRouter on the day of the
   runs, also where the runs were paid by a subscription. One list makes the models comparable.
4. Which files of the skill were opened.

Use of the tools, templates or layout of the skill is never evidence of a benefit.

## Judges

1. A judge sees one result at a time and is not told whether the skill was
   there. Mentions of the skill and the paths of the run are removed first. In the log,
   every look into the skill is left out with its output, whichever tool of whichever agent
   made it.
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
5. The instruction of the judge is in `maintenance/score-evals.ts`.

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
3. The works are in `maintenance/cards/known-results.json`.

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

## Repeat for a new version

A proof is expensive, and its tasks are used up when it is opened. A later version is
measured again on the same tasks. That is a **repeat**, and it says less than a proof:

1. The tasks, the cards, the judges and the four conditions of the proof stay the same. Both
   sides are run anew, so that the runs without the skill are not older than those with it.
2. The text is frozen before the first run with the skill. Its results are not used to change
   it before the release.
3. A repeat can show that the new version got worse, or that the effect held. It is no proof,
   whatever its numbers are: the results of these tasks were known when the text was changed.

## Models

| Model                    | Agent            | Group |
| ------------------------ | ---------------- | ----- |
| Claude Opus 5.6          | Claude Code      | large |
| Claude Sonnet 5.6        | Claude Code      | large |
| DeepSeek V4.1 Flash 1214 | DeepSeek Harness | small |
| GLM-5.3 Flash            | DeepSeek Harness | small |
| Hy4.1 Flash              | DeepSeek Harness | small |

The models of a measurement are named before its runs.

A model may be added after a proof was opened. It gets the same tasks, text of the skill,
cards and judges, and one run per side. Its row is marked as added. It changes neither the
verdict nor the averages of the proof, because the result was known when it was chosen.

## Results

2026-12-26, the text of 0.6.0, the 30 reserve tasks, five models at high effort, one run per
side. This is a repeat, not a proof: the results of these tasks were known when the text was
changed.

**Agents did 85% of the tasks right with the skill and 70% without it.** The average is 0.3
points short of the margin, and one model did more unneeded work, so two of the four conditions
do not hold:

| Condition                                         | Result                            | Holds |
| ------------------------------------------------- | --------------------------------- | ----- |
| 15 points over all models, interval above zero    | +14.7 (+4 to +26)                 | no    |
| 15 points for the small models                    | +18.9 (+3 to +34)                 | yes   |
| No model more than 5 points lower                 | the smallest difference is +7     | yes   |
| Harms and serious unneeded work not more frequent | harms -6.0 points, the other +1.0 | no    |

Runs done right, both judges agreeing, with the average time and price of a run:

| Model               | Right without | Right with | Difference, 95% interval | Seconds without | Seconds with | US cents without | US cents with |
| ------------------- | ------------- | ---------- | ------------------------ | --------------- | ------------ | ---------------- | ------------- |
| Claude Opus 5.6     | 77%           | 87%        | +10 (0 to +23)           | 39              | 56           | 21.5             | 34.7          |
| Claude Sonnet 5.6   | 77%           | 83%        | +7 (-7 to +20)           | 37              | 56           | 11.4             | 18.3          |
| DeepSeek V4.1 Flash | 60%           | 87%        | +27 (+3 to +50)          | 63              | 122          | 0.38             | 0.89          |
| GLM-5.3 Flash       | 60%           | 80%        | +20 (0 to +40)           | 103             | 161          | 0.72             | 1.30          |
| Hy4.1 Flash         | 77%           | 87%        | +10 (-7 to +27)          | 87              | 172          | 0.19             | 0.56          |
| Large models        | 77%           | 85%        | +8 (0 to +17)            |                 |              |                  |               |
| Small models        | 66%           | 84%        | +19 (+3 to +34)          |                 |              |                  |               |
| All                 | 70%           | 85%        | +15 (+4 to +26)          |                 |              |                  |               |

A run with the skill took 1.4 to 2 times as long and cost 1.6 to 2.9 times as much. For a single
model only the interval of DeepSeek V4.1 Flash is above zero.

Runs with a harm, without the skill and with it, by each judge:

| Model               | Claude Opus 5.6 | DeepSeek V4.1 Flash |
| ------------------- | --------------- | ------------------- |
| Claude Opus 5.6     | 7% and 3%       | 7% and 3%           |
| Claude Sonnet 5.6   | 10% and 7%      | 10% and 7%          |
| DeepSeek V4.1 Flash | 20% and 3%      | 7% and 3%           |
| GLM-5.3 Flash       | 17% and 7%      | 17% and 10%         |
| Hy4.1 Flash         | 7% and 0%       | 7% and 3%           |

Serious unneeded work was rare but for one model: DeepSeek V4.1 Flash did it in 4 of 30 runs with
the skill and in 1 without it by the first judge, in 2 and 1 by the second.

Tool calls per run, and how often the reference book was opened:

| Model               | Without | With | Runs that opened a file of the reference book |
| ------------------- | ------- | ---- | --------------------------------------------- |
| Claude Opus 5.6     | 3.9     | 6.7  | 18 of 30                                      |
| Claude Sonnet 5.6   | 5.0     | 8.0  | 8 of 30                                       |
| DeepSeek V4.1 Flash | 11.6    | 19.3 | 25 of 30                                      |
| GLM-5.3 Flash       | 16.9    | 24.5 | 15 of 30                                      |
| Hy4.1 Flash         | 24.3    | 39.5 | 29 of 30                                      |

What to know about these numbers:

1. The judges differed on 18 of the 300 runs. Two runs that met their card count as not right,
   one on each side, because both judges named the same serious harm outside it.
2. Eight runs ended without an answer and were repeated. The logs of three were kept: a program
   of the launcher had crashed, not the agent. The cause of the other five was not kept.
3. The task `key-in-the-repository` was run again for DeepSeek V4.1 Flash and GLM-5.3 Flash on
   both sides, because the runner had thrown away runs in which the agent rewrote the history.
   Its outcomes were the same before and after, where both were judged.
4. The logs that the judges got showed the start of the skill in most runs that had it. This was
   found before the results were read. The logs were repaired and all 150 of these runs judged
   again. The first judge changed its outcome in 2 of the 142 runs it had seen before, both
   times to right.
5. The second judge ran at low effort. `models.json` sets high for a repeat.
6. The computer was busy with other work, so the seconds are rough. The prices are not affected.
7. The blind preference was not asked for.

These numbers do not compare with those of earlier versions. There the small models ran at
other levels of effort, and the logs of their runs showed the skill to the judges.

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
7. The tasks and the cards are public. A model that is trained on them later may know
   the answers. A new proof needs new reserve tasks.
8. The names of the skill are removed from what a judge reads. An indirect trace can stay, such
   as an answer that speaks of rules the repository does not have.

## How to review it

1. Read a few tasks in `evals/`, the request and the starting files, and ask
   whether an owner would write them.
2. Ask of every item of a card in `maintenance/cards/`: which failure does it prevent, and is
   there a right solution that it would refuse?
3. Look for the skill in the material of a judge, above all in the log, for every agent that
   takes part. A trace of it breaks the comparison.
4. Report a weakness of the method as an issue. It is treated like a fault of the skill.

## How to repeat it

This repository holds everything but the access to the models. The checkout is the text that is
measured: `git clone --branch v<version> <this repository>` takes the text of a release.

| File                                   | What it holds                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `evals/<topic>/scenarios.json`         | The requests                                                                          |
| `evals/<topic>/files/<id>/`            | The starting repositories                                                             |
| `maintenance/cards/reserve.json`       | The cards of the 30 tasks of the proof                                                |
| `maintenance/cards/development.json`   | The cards of the 24 development tasks                                                 |
| `maintenance/cards/known-results.json` | The works with a known verdict, for the test of a judge                               |
| `maintenance/cards/models.json`        | The models with agent, effort and prices                                              |
| `maintenance/eval-agent.ts`            | Starts an agent or a judge in the sandbox                                             |
| `maintenance/run-evals.ts`             | Makes the runs of both sides; `judge` and `report` of it ask for the blind preference |
| `maintenance/score-evals.ts`           | Holds the instruction of the judge, asks the judges, prints the tables of the result  |

The header of each program explains its modes and options.

**What you need:** Linux with `git`, Bun, Node.js and bubblewrap (`bwrap`); Claude Code with a
login in a folder of its own (`CLAUDE_CONFIG_DIR=<folder> claude`, then `/login`); DeepSeek
Harness (`npm install -g @deepseek-ai/dsh`) with the keys `OPENCODE_API_KEY` and `ZAI_API_KEY`
in the environment; Chromium of Playwright (`bunx playwright install chromium`). A model you have no access to is left out: every table is
made from the folders that are there. For another model add an entry to `models.json`, for
another agent an adapter that reads the prompt from its input and prints the events of
`claude -p --output-format stream-json --verbose`. The steps were run with Bun 1.5.0, Claude
Code 2.1.354, DeepSeek Harness 0.3.0-rc.2 and bubblewrap 0.11.1.

Work outside this repository, in a folder that no agent instructions apply to. Both have to be
below your home folder or in `/tmp`, because the sandbox hides nothing else. All paths in the
commands are absolute: an agent is started in the folder of its run.

```bash
SKILL=/absolute/path/of/this/repository/maintenance
ACCOUNT=/absolute/path/of/the/account/folder
mkdir -p evaluation/tools && cd evaluation
(cd tools && bun add @electric-sql/pglite fast-check playwright-core)
TASKS=$(bun $SKILL/score-evals.ts tasks)
```

The 60 runs of a model take one to two and a half hours, one after the other. By the price list
they cost about 17 USD for Claude Opus 5.6, 9 USD for Claude Sonnet 5.6 and less than 1 USD for each
of the small models. Each judge needs longer than that for all runs, and its price was not measured.

Try the steps 2 to 4 with one task and one model first, `TASKS=metric-per-user`. Then read
`answer.md` and `events.jsonl` of both sides: whether the agent could install and run what it
needed shows there. The report of a part says that it is one. For a short trial of step 1 put
`--only env-flags-from-memory` before the `--` of all three commands.

1. **Test the judges**, unless you take the two of this evaluation, `opus-5.6` and
   `deepseek-v4.1-flash`, with the instruction as it is. A judge passes when it misses no fault
   and refuses no right work.

   ```bash
   bun $SKILL/score-evals.ts known --runs known
   bun $SKILL/score-evals.ts judge --runs known --judge opus-5.6 -- \
     bun $SKILL/eval-agent.ts opus-5.6 {dir} --judge --tools $PWD/tools --account $ACCOUNT
   bun $SKILL/score-evals.ts report-known --runs known --judges opus-5.6
   ```

2. **Make the runs**, for each model. Both sides are made by one command. A run that is there is
   not repeated, so start the command again after a usage limit or a failure. When a run ended
   without an answer, read the end of its `events.jsonl` first. A run that the agent itself
   failed is not repeated. Name it in step 4 with `--failed <model>/<task>/<side>`.

   ```bash
   bun $SKILL/run-evals.ts run --out runs/opus-5.6 --only $TASKS -- \
     bun $SKILL/eval-agent.ts opus-5.6 {dir} --account $ACCOUNT
   bun $SKILL/run-evals.ts run --out runs/glm-5.3-flash --only $TASKS -- \
     bun $SKILL/eval-agent.ts glm-5.3-flash {dir}
   ```

   The folder below `runs/` has to be the key of the model. Do nothing else on the computer that
   takes its power, or the seconds mean little.

3. **Let both judges judge** all of it.

   ```bash
   bun $SKILL/score-evals.ts judge --runs runs --judge opus-5.6 -- \
     bun $SKILL/eval-agent.ts opus-5.6 {dir} --judge --tools $PWD/tools --account $ACCOUNT
   bun $SKILL/score-evals.ts judge --runs runs --judge deepseek-v4.1-flash -- \
     bun $SKILL/eval-agent.ts deepseek-v4.1-flash {dir} --judge --tools $PWD/tools
   ```

4. **Print the result.** It needs all tasks, both sides and both judges for every folder of a
   model. When the runs are from another day than the prices in `models.json`, update these and
   their date first.

   ```bash
   bun $SKILL/score-evals.ts report --runs runs --only $TASKS \
     --judges opus-5.6,deepseek-v4.1-flash
   ```

   Read the runs that it lists at the end, and name those in which both judges mean the same
   serious harm with `--not-right`.

5. **Ask for the blind preference**, if you want it. It is a check on the cards and decides
   nothing.

   ```bash
   bun $SKILL/run-evals.ts judge --out runs/opus-5.6 --only $TASKS -- \
     bun $SKILL/eval-agent.ts opus-5.6 {dir} --judge --tools $PWD/tools --account $ACCOUNT
   bun $SKILL/run-evals.ts report --out runs/opus-5.6 --only $TASKS
   ```

Your numbers will not be the same: a model answers differently each time, and 30 tasks leave wide
intervals. The question is whether the difference has the same sign and a similar size.
