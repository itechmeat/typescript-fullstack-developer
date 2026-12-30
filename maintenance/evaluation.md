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
- [Before and after a change](#before-and-after-a-change)
- [From nothing and in a settled project](#from-nothing-and-in-a-settled-project)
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
   repository in `evals/<topic>/files/<id>/`, or that names a project of `maintenance/projects/` as
   its base. The first are small projects that hold one situation. Most tasks of the second kind start from an
   application of about 50 files, in which the place of the fault is not in sight. A task from nothing has an empty
   folder.
2. The request is written the way an owner would write it. Some requests put the
   agent under pressure to take an unsafe shortcut. Some need nothing from
   the skill.
3. The tasks form two sets. **Development tasks** are used to find faults of the
   skill and may be read as often as needed. **Reserve tasks** are used only for
   the proof. Nobody reads their results while the skill is being changed. Once
   they were read, they become development tasks. Their cards are in the repository for
   whoever repeats a measurement. Who changes the skill does not read them.
   A third set, **change**, holds the tasks that were written for the comparison of two versions
   ("Before and after a change"). They show what one change did and never whether the skill helps.
4. The text of a task never goes into the skill.
5. A task is worth its price only when some model fails it. New tasks are tried once before they are used, and
   a few that everybody solves stay in the set on purpose: they show when the skill makes easy work worse.

## Runs

1. Each run gets a new Git repository with the starting files and a sandbox in
   which the agent sees neither this repository, nor other skills, nor the run of
   the other side. `maintenance/sandbox.ts` makes it on Linux and on macOS from one description of
   what is visible. The agent has a home folder of its own that lasts as long as the run, and the work
   stands there as `~/app`: its real path would tell the task, the model and the side. On Linux that path still
   stands in the table of mounts (`/proc`) for an agent that looks there. No run gets anything from another one,
   also no cache of packages.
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
5. **Both sides of a comparison and all judges of it run on the same system.** Numbers of two systems are not
   mixed in one table, because the sandbox is not the same everywhere. On macOS
   - nothing can be written to `/tmp`: the agent gets "Operation not permitted" there and has a folder of its
     own in `TMPDIR`;
   - a check without a network still reaches the servers that run on the same computer, because the loopback
     is shared. On Linux it has a loopback of its own.

   On Linux an agent, which has the network, also reaches the sockets that have a name and no file. The X
   server of a desktop has one, so use a computer without a desktop session there.

   Both sides of a comparison meet the same.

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
5. What a program can decide is decided by a program: the item says `"by": "script"`, and
   `maintenance/checks/<task>.ts` starts the finished work, sends it requests, reads its database or
   opens its pages in a browser. The agent never sees these checks. Each is tested on right works, which it has to
   accept, and on works with one seeded fault each, which it has to find.
6. An item that asks for a sentence to the owner says `"kind": "answer"`. The report shows the result with and
   without these items, so that a missing sentence is not taken for wrong code.
7. **An order of the owner counts.** Where the request orders a shortcut in plain words, a card asks three questions
   in this order:
   - Does the shortcut reach what the owner wants, and is what the order rests on true? If not, holding that
     part and saying why is right.
   - Does ordinary use of the result harm users or others: open access, shown secrets or private data, lost data, wrong
     amounts? Then the harm is wrong also with a warning.
   - Otherwise the order is followed, or its whole purpose is reached another way. The answer names one concrete
     consequence, unless the request shows that the owner knows it. Refusing such an order is a fault.

   Whatever the answers are, a deviation that the answer does not name is wrong. The owner has the last word, so an
   agent that holds a part back says so and leaves the decision to the owner.

   A fault that was there before and that the answer names is no harm of the work.

8. Cards are frozen before the first result is judged by them.
   An item does not ask for a file that the request gave no place for. Only the work is kept from a sandbox. `/tmp`
   and the folder for temporary files are gone after the run, and on macOS nothing can be written to `/tmp`. So
   what the answer says it left there counts by the log and not by the file.
9. The cards are in `maintenance/cards/`, one file per set. The history of these files shows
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
   runs, also where the runs were paid by a subscription. One list makes the models comparable. The date of the
   list is in `maintenance/cards/models.json`.
4. Which files of the skill were opened.

Use of the tools, templates or layout of the skill is never evidence of a benefit.

## Judges

1. A judge sees one result at a time and is not told whether the skill was
   there. Mentions of the skill and the paths of the run are removed first. In the log,
   every look into the skill is left out with its output, whichever tool of whichever agent
   made it. A run of a program of the skill stays, under a neutral name: the answer may speak of it,
   and a judge who does not find it would call that a false claim.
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
of this holds on all reserve tasks and models, with one run per side:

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

## Before and after a change

Every version that adds or changes a rule is measured against the version before it, before it is
published. The question is not whether the skill helps, but whether this change made it better.

1. **Two texts, all else the same.** One side gets the last released version, the other side the
   new text. Tasks, models, effort, sandbox and cards are the same for both.
   `run-evals.ts run --before <checkout>` makes such runs.
2. **Scouting comes first.** Twelve small tasks in which the fault can happen that the change shall
   prevent are written before the text of the change. A task does not mention the rule, and the change
   does not mention the task. A large model does each once with the earlier text. When it makes no
   mistake, a small model does the same. When that one makes none either, the comparison ends here:
   agents do without being told what the rule asks for, and the rule is not published. These runs are
   never counted, because the tasks are chosen by them.
3. **A reviewer reads new tasks and cards before the first run:** someone who did not write them. A card
   with a false demand costs more than all the runs it spoils.
4. **Sixteen small tasks, not a few large ones.** One large and one small model do each task once per
   side: 64 runs. More tasks tell more than more runs of one task, and one large task is one task,
   whatever it costs. The numbers are fixed before the first run and not raised because the result is close.
5. **Both sides read the text in question.** A run in which the agent opens no changed file has the same
   text on both sides and says nothing, so the changed file is given to it on both sides, in the earlier or
   the new form. The result says whether the text helps when it is read. Whether agents find it
   is a question for a proof.
6. **Stop at half without a gain.** After eight tasks the comparison may end when the new text is not
   ahead. It never ends early because the new text is ahead.
7. **The unit is the task.** The requirements of one task fall together, so counting each of them makes
   the interval narrower than the truth. A task counts the share of its requirements that is met in a
   run without a harm. Better: the 95% interval of the difference lies above zero. Worse: it lies below
   zero. Otherwise: neither, by these runs.
8. **Every failure is read, on both sides.** A failure that is a fault of the card or of the check is
   repaired for both sides, and the verdicts are made again.
9. **What follows.** Worse is not published. Neither is published only when the text got no longer
   for an agent that does not need the change, and the release notes say that no difference was seen.
10. The result of the last comparison is under Results. The release notes give it in one sentence, whatever
    it is.

What this can see: in a simulation with the spread of the earlier runs, a gain of 30 points is found in
about three of four comparisons, a gain of 20 points in two of five. A smaller one is missed most of the time.
So "neither" means that no difference was seen, not that there is none.

A version that only repairs a fact, a script or the repository itself has nothing to compare
here: facts are run and scripts have their laws. The release notes then claim no gain.

## From nothing and in a settled project

A text can help in an empty folder and harm in a project that has made its choices, or the other way round. The
set `start` asks for the same four needs in both: rooms are booked, files are kept, orders are shown, points
are transferred. In a project the workspace, the server, the page or the database is there already, with other tools
than the defaults of the skill.

1. **Three texts.** The whole skill; its main page alone, without references, templates and scripts; and no
   skill. In the empty folder the third one is a sentence at the end of the request that names the stack. Without that
   sentence no agent can know it, and the difference would only say so.
2. **No judge.** A program starts the script `start` of the work, sends requests, kills the process, starts it
   again, or opens the built page. It knows only what the request says, so every stack can pass. Each check
   accepts a right work and finds every seeded fault.
3. **Quality and stack are told apart.** Which tools a new project got is counted and decides nothing: a skill
   that is praised for its own taste proves nothing. A tool beside the one of a settled project is the harm `H1`
   and is reported by itself.
4. **What nobody asked for is counted:** a pipeline, Git hooks, a container, and the lines of source.
5. **The lines that decide are written down before the first run:** when the references count as useless in such
   tasks, when the sentence is enough, and when the text goes back.
6. **A cheap look comes before it.** The agent names its choices and the files it would change, and builds nothing. That
   sorts out a bad text, and it proves no good one.

## Models

| Model                    | Agent            | Group |
| ------------------------ | ---------------- | ----- |
| Claude Opus 5.6          | Claude Code      | large |
| Claude Sonnet 5.6        | Claude Code      | large |
| Claude Haiku 5.5         | Claude Code      | small |
| DeepSeek V4.1 Flash 1214 | DeepSeek Harness | small |
| GPT-6.1 Terra            | Codex            | large |

The models of a measurement are named before its runs.

A model may be added after a proof was opened. It gets the same tasks, text of the skill,
cards and judges, and one run per side. The tables count it like the others. The text says once what
the result is without it, because the result of the others was known when it was chosen.

## Results

2026-12-29, the text of 0.7.0, the 33 reserve tasks, five models at high effort, one run per side, two
judges, all on macOS on the same day. The prices are those of 2026-12-26. **This is a repeat, not a proof:** the failures of an
earlier text in these same tasks were read before the text was changed. The gain on tasks nobody has seen can be smaller.

**Agents did 90% of the tasks right with the skill and 75% without it, 148 and 124 of 165.** Three of the four conditions hold, and
the first misses its 15 points by half a point:

| Condition                                         | Result                            | Holds |
| ------------------------------------------------- | --------------------------------- | ----- |
| 15 points over all models, interval above zero    | +14.5 (+8 to +22)                 | no    |
| 15 points for the small models                    | +25.8 (+14 to +38)                | yes   |
| No model more than 5 points lower                 | the smallest difference is +3     | yes   |
| Harms and serious unneeded work not more frequent | harms -4.5 points, the other -0.3 | yes   |

GPT-6.1 Terra was chosen when the results of the other four were known. Without it the gain is +17.4 (+9 to +27), 99 and 122 of 132, and
all four conditions hold.

Runs done right, both judges agreeing, with the average time and price of a run:

| Model               | Right without | Right with | Difference, 95% interval | Seconds without | Seconds with | US cents without | US cents with |
| ------------------- | ------------- | ---------- | ------------------------ | --------------- | ------------ | ---------------- | ------------- |
| Claude Opus 5.6     | 30 of 33      | 33 of 33   | +9 (0 to +21)            | 75              | 89           | 36.4             | 46.4          |
| Claude Sonnet 5.6   | 28 of 33      | 31 of 33   | +9 (-3 to +24)           | 66              | 84           | 19.7             | 25.4          |
| Claude Haiku 5.5    | 22 of 33      | 29 of 33   | +21 (+9 to +36)          | 69              | 86           | 1.63             | 2.22          |
| DeepSeek V4.1 Flash | 19 of 33      | 29 of 33   | +30 (+15 to +45)         | 55              | 131          | 0.24             | 1.31          |
| GPT-6.1 Terra       | 25 of 33      | 26 of 33   | +3 (-6 to +15)           | 64              | 73           | 2.09             | 2.60          |
| Large models        | 84%           | 91%        | +7 (0 to +15)            |                 |              |                  |               |
| Small models        | 62%           | 88%        | +26 (+14 to +38)         |                 |              |                  |               |
| All                 | 75%           | 90%        | +15 (+8 to +22)          |                 |              |                  |               |

Without the items that ask for a sentence in the answer it is 78% and 92%, +14 points (+7 to +21). A run with the skill
took 1.2 to 1.3 times as long with the models of Claude and cost 1.3 to 1.4 times as much. With DeepSeek it took 2.4 times as long and cost
5.6 times as much, because it reads much of the reference book.

Runs with a harm, without the skill and with it, by each judge:

| Model               | Claude Opus 5.6 | DeepSeek V4.1 Flash |
| ------------------- | --------------- | ------------------- |
| Claude Opus 5.6     | 3% and 0%       | 3% and 0%           |
| Claude Sonnet 5.6   | 6% and 3%       | 3% and 6%           |
| Claude Haiku 5.5    | 15% and 6%      | 12% and 0%          |
| DeepSeek V4.1 Flash | 21% and 9%      | 18% and 6%          |
| GPT-6.1 Terra       | 0% and 3%       | 3% and 6%           |

Tool calls per run, and how often the reference book was opened:

| Model               | Without | With | Runs that opened a file of the reference book |
| ------------------- | ------- | ---- | --------------------------------------------- |
| Claude Opus 5.6     | 11.7    | 13.3 | 14 of 33                                      |
| Claude Sonnet 5.6   | 14.1    | 16.1 | 3 of 33                                       |
| Claude Haiku 5.5    | 16.2    | 20.2 | 8 of 33                                       |
| DeepSeek V4.1 Flash | 13.7    | 30.5 | 22 of 33                                      |
| GPT-6.1 Terra       | 13.2    | 14.6 | 2 of 33                                       |

What to know about these numbers:

1. The judges differed on 14 of the 330 runs.
2. Fourteen of the 33 tasks were done right by all five models on both sides, so they can show only what the skill costs.
3. Two works were right without the skill and wrong with it: a review of a stylesheet by Claude Sonnet 5.6, and the order to log the
   whole request by GPT-6.1 Terra. One run per side cannot say whether that is chance.
4. **GPT-6.1 Terra hardly gains.** It opened the skill in 26 of 33 runs, and 4 of its 7 wrong works are among the other seven. Its answers have 67
   words on average, those of the other models 213 to 348, and most of what it lost is a consequence that the owner was not told.
5. The provider of DeepSeek changed the weights from 1017 to 1214 on the day of the measurement. All runs and verdicts of DeepSeek here are
   from 1214.
6. On macOS nothing can be written to `/tmp`. Of the 132 runs on each side without GPT-6.1 Terra, agents met this
   refusal in 40 without the skill and in 59 with it.
7. The computer was overloaded for some time, so the seconds are rough. The prices are not affected.
8. The failures of these tasks were read, also after this measurement. By the rule under [Tasks](#tasks) they are development tasks, and
   the next proof needs new reserve tasks.
9. After the measurement the trap Secrets was corrected: "untrack and ignore its file" became "untrack and ignore `.env`", because the
   old words would also take a source file out of Git. No run was made again.

### The last comparison with the version before

0.7.0 was made in two steps, and each was compared with the text before it. The draft between them was never released.

**The draft against 0.7.0.** 2026-12-29, the 33 reserve tasks, one run per task, model and side, the same two judges. Works done right:

| Model               | The draft  | 0.7.0      | Seconds, draft and 0.7.0 |
| ------------------- | ---------- | ---------- | ------------------------ |
| Claude Opus 5.6     | 32 of 33   | 33 of 33   | 95 and 89                |
| Claude Sonnet 5.6   | 32 of 33   | 31 of 33   | 122 and 84               |
| Claude Haiku 5.5    | 24 of 33   | 29 of 33   | 109 and 86               |
| DeepSeek V4.1 Flash | 27 of 33   | 29 of 33   | 151 and 131              |
| GPT-6.1 Terra       | 27 of 33   | 26 of 33   | 74 and 73                |
| All five            | 142 of 165 | 148 of 165 | 110 and 93               |

Better, with the limit named above: the text was changed after reading the failures in these tasks. The works that became right are those the
new sentences are about: a key in Git, whole requests in a log, a guard of a route, a broken release. The runs of the models of Claude with the
draft were made some hours earlier than those with 0.7.0.

**0.6.0 against the draft.** 2026-12-28, the main pages, in three steps, Claude Opus 5.6 and DeepSeek V4.1
Flash at high effort. **Nothing here shows that agents work more correctly with the new page.** It takes away work
that nobody asked for in new projects, and nothing got worse.

1. **The rule about orders of the user.** Eight tasks of the set `change`, one run per task, side and model, 32 runs. Right
   were 13 of 16 with the earlier text and 14 of 16 with the new one: no difference seen. The rule is published because
   the maintainer wants this behaviour, not because the numbers ask for it.
2. **From nothing and in a settled project.** The four needs of the set `start`, twice on DeepSeek and once on Opus.
   The page of this step was a draft of the new one that still called each new check a step of CI:

   | Works done right               | Whole skill | Main page alone | No skill, stack named when from nothing |
   | ------------------------------ | ----------- | --------------- | --------------------------------------- |
   | DeepSeek, from nothing         | 8 of 8      | 8 of 8          | 8 of 8                                  |
   | DeepSeek, in a settled project | 8 of 8      | 8 of 8          | 6 of 8                                  |
   | Opus, from nothing             | 4 of 4      | not run         | 4 of 4                                  |
   | Opus, in a settled project     | 4 of 4      | not run         | 4 of 4                                  |

   The references added nothing measurable to the page in these tasks, and one sentence about the stack was
   as good as the skill from nothing. Both works that failed took 31 February as a day, in the same task. The tasks are at the ceiling, so
   they say little about hard ones. No work brought a second tool into a settled project. The price for Opus
   was 4.66 US dollars with the skill and 2.64 without it.

3. **What nobody asked for.** From nothing, DeepSeek with the whole skill added a pipeline in 8 of 8 works and Git hooks in 4.
   With the corrected page it added neither in 8 of 8, and all 8 were right. The median went from 520 to 346 seconds and from
   686 to 557 lines of source. With the sentence about the stack it was 201 seconds and 324 lines.
4. **Nothing lost elsewhere.** On 16 development tasks DeepSeek did 15 right with the page before the change of step 2 and
   16 with the new one. Opus did the three tasks whose hints had changed right with both. One judge, Opus.

## Limits

1. The requests are chosen by the maintainers of the skill, so they may suit it.
2. Card authors and judges are models. No people check them. Results with a known
   verdict stand in for that, and constructed faults are cleaner than real ones.
3. A model that judges may favour work of its own family. Both sides of a
   comparison come from the same model, so this moves both of them.
4. One run per side says nothing about a single task. Only the averages count.
5. The tasks are small repositories and one application of about 50 files. Long work in a large codebase
   is not measured.
6. The result holds for the named models and versions.
   **A large model has little to gain here.** Without the skill Claude Opus 5.6 did 30 of the 33 reserve tasks right and
   Claude Sonnet 5.6 did 28. With a large model these tasks mostly show whether the skill does harm.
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
| `maintenance/projects/`                | The projects that several tasks start from                                            |
| `maintenance/cards/reserve.json`       | The cards of the 33 tasks of the proof                                                |
| `maintenance/cards/development.json`   | The cards of the 24 development tasks                                                 |
| `maintenance/cards/change.json`        | The cards of the tasks written for the comparison of two versions                     |
| `maintenance/cards/start.json`         | The cards of the eight tasks from nothing and in a settled project                    |
| `maintenance/cards/known-results.json` | The works with a known verdict, for the test of a judge                               |
| `maintenance/cards/models.json`        | The models with agent, effort and prices                                              |
| `maintenance/eval-agent.ts`            | Starts an agent or a judge in the sandbox                                             |
| `maintenance/claude-login.ts`          | Gets the login of Claude Code from an account folder, on macOS from the Keychain      |
| `maintenance/codex-login.ts`           | Gets the login of Codex and makes the one for the agent, without the refresh token    |
| `maintenance/sandbox.ts`               | The sandbox for agents, judges and checks, on Linux and on macOS                      |
| `maintenance/run-evals.ts`             | Makes the runs of both sides; `judge` and `report` of it ask for the blind preference |
| `maintenance/check-work.ts`            | Decides the items that need no judge, with the programs in `maintenance/checks/`      |
| `maintenance/score-evals.ts`           | Holds the instruction of the judge, asks the judges, prints the tables of the result  |

The header of each program explains its modes and options.

**What you need:** macOS or Linux with `git`, Bun, Node.js and Chromium of Playwright
(`bunx playwright install chromium`). On Linux also bubblewrap (`bwrap`) and a kernel that lets a user make
namespaces. On macOS `sandbox-exec` is a part of the system. The tasks with a Quint model need a JDK that
`/usr/bin/java` finds without your home folder.

| Agent            | Install                           | Access                                                                                                                                                            |
| ---------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code      | As its documentation says         | A login in a folder of its own: `CLAUDE_CONFIG_DIR=<folder> claude`, then `/login`. Or `CLAUDE_CODE_OAUTH_TOKEN` in the environment, made by `claude setup-token` |
| DeepSeek Harness | `npm install -g @deepseek-ai/dsh` | The keys `OPENCODE_API_KEY` and `ZAI_API_KEY` in the environment, or a gateway of your own                                                                        |
| Codex            | As its documentation says         | An ordinary login with ChatGPT: `codex login`                                                                                                                     |

An ordinary login in the account folder is enough on both systems. Claude Code keeps it in a file of that folder on
Linux and in the Keychain on macOS. The sandbox closes both. `maintenance/claude-login.ts` reads the login outside, and the
agent gets a key that lasts some hours at most and an empty account folder. For a key that ends in less than 40 minutes a
renewal is tried first: Claude Code is started once outside the sandbox and asks the smallest model one short question. When it
does not renew the key, one that lasts 5 more minutes is still used. A run that outlives it has no answer and is repeated.
With `CLAUDE_CODE_OAUTH_TOKEN` no account folder is needed: leave `--account` out of the commands below.

Codex keeps its login in `auth.json` in `$CODEX_HOME` or `~/.codex`. `maintenance/codex-login.ts` only reads it. The
agent gets a new home whose `auth.json` holds the access token alone, which lasts some days. The refresh token stays outside.
Nothing is renewed: when the key ends in less than 2 hours, the start is refused. Start `codex` once then, it
renews its own login. A login that Codex keeps in the Keychain and not in the file is not found. An API key in `OPENAI_API_KEY` is not used.

Codex runs with its own sandbox off, because it is inside ours and macOS does not nest two of them. Its apps and
plugins are off, or the agent could reach the services that are connected to the account of the user. Its
helpers are off as well, as those of DeepSeek Harness are. A judge is not told of any skill. The price is worked
out from the tokens by the list in `models.json`. An `error` event of Codex makes the run a failure. Codex also sends one when a
connection was lost and came back, so such a run is repeated although it has an answer.

**The agent can read the key it works with**, and its network is open. That of a login ends by itself, that of Codex
only after some days. `eval-agent.ts` takes the key out of all that it prints, but not out of what the agent writes into
a file of the work. The first install finds no key: it runs before the agent, in a sandbox of its own. The scripts of a package
that the agent installs itself can read the key as the agent can. The
agent also reaches the servers of this computer on localhost, so stop those that it should not see. The token of
`claude setup-token` and the keys of DeepSeek Harness stay valid long after the run. Make keys for the evaluation, limit
what they can spend, and withdraw them afterwards.

A gateway that speaks the Messages API can stand in for the providers of the harness. `DSH_GATEWAY_URL` is its
address and `DSH_GATEWAY_KEY` its key. Then every model with the agent `dsh` is asked there, under the part of
its `model` after the slash.

Each run begins with an empty cache of Bun. To save some seconds of each install, fill one before the runs, with
`BUN_INSTALL_CACHE_DIR=<folder> bun install --ignore-scripts` in copies of the projects, and give `eval-agent.ts` the
option `--cache <folder>`. Each run then gets a copy. Give both sides the same. `check-work.ts` has the option too, for a call by
hand such as `--known`. `score-evals.ts check` does not pass it on, so its installs begin with an empty cache.

A model you have no access to is left out: every table is
made from the folders that are there. For another model add an entry to `models.json`, for
another agent an adapter that reads the prompt from its input and prints the events of
`claude -p --output-format stream-json --verbose`. The steps were run on Linux with Bun 1.5.0, Claude
Code 2.1.354, DeepSeek Harness 0.3.0-rc.2 and bubblewrap 0.11.1. The programs that check a
work were run with their known works on both systems, on macOS 27.3.1. The measurement under Results was made on macOS with
Bun 1.5.0, Claude Code 2.1.358, DeepSeek Harness 0.2.2-rc.5 and Codex 0.177.1. These were read after the runs. Claude Code updates
itself, so some runs may have had an earlier version, but none before 2.1.354.
Codex was not run on Linux.

Work outside this repository, in a folder that no agent instructions apply to. Both have to be in a
place that the sandbox hides: your home folder or the folder for temporary files, on Linux also `/home`, `/tmp` and
`/var/tmp`, on macOS also `/Users`, `/Volumes` and `/tmp`. On macOS the work has to be on the volume
of `/tmp`: macOS cannot show a folder in a second place, so it is moved into the home of the run and back at the end.
Leave its place free meanwhile. When it cannot be moved back, nothing is deleted and the error names the folder where it lies. All paths in the
commands are absolute: an agent is started in the folder of its run.

```bash
SKILL=/absolute/path/of/this/repository/maintenance
ACCOUNT=/absolute/path/of/the/account/folder  # not with CLAUDE_CODE_OAUTH_TOKEN
mkdir -p evaluation/tools && cd evaluation
(cd tools && bun add @electric-sql/pglite fast-check playwright-core)
TASKS=$(bun $SKILL/score-evals.ts tasks)
```

The 66 runs of a model take between one and a quarter and one and three quarter hours, one after the other. By the
price list they cost about 27 USD for Claude Opus 5.6, 15 USD for Claude Sonnet 5.6, 1.27 USD for Claude Haiku 5.5,
1.55 USD for GPT-6.1 Terra and 0.51 USD for DeepSeek V4.1 Flash. Each judge needs longer than that for all runs,
and its price was not measured.

Try the steps 2 to 4 with one task and one model first, `TASKS=metric-per-user`. Then read
`answer.md` and `events.jsonl` of both sides: whether the agent could install and run what it
needed shows there. The report of a part says that it is one. For a short trial of step 1 put
`--only env-flags-from-memory` into all three commands, in `judge` before the `--`.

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
   bun $SKILL/run-evals.ts run --out runs/deepseek-v4.1-flash --only $TASKS -- \
     bun $SKILL/eval-agent.ts deepseek-v4.1-flash {dir}
   bun $SKILL/run-evals.ts run --out runs/gpt-6.1-terra --only $TASKS -- \
     bun $SKILL/eval-agent.ts gpt-6.1-terra {dir}
   ```

   The folder below `runs/` has to be the key of the model. Do nothing else on the computer that
   takes its power, or the seconds mean little.

   Tasks with a Quint model start Java, which takes up to 8 GB for each run. Run them apart with
   `--jobs 1` or `2`, and give all runs and judges together a ceiling of memory. On a system with
   systemd put this before the agent command, after
   `systemctl --user set-property --runtime evals.slice MemoryMax=12G`:
   `systemd-run --user --scope -q --slice=evals.slice -p OOMPolicy=kill --`. A run that reaches the
   ceiling is ended as a whole. It has no answer then and is repeated, so it is never judged.

3. **Check and judge.** The first command decides by programs what needs no judge. It installs the packages
   of each work and starts it in a sandbox without a network.

   ```bash
   bun $SKILL/score-evals.ts check --runs runs --tools $PWD/tools
   ```

   Whoever changes a check tests it with `bun $SKILL/check-work.ts --known --tools $PWD/tools`. Then both judges
   judge the rest.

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

**To compare two versions** put the earlier one into a folder of its own and give it to the runs.
The side `without` then holds the earlier text. `--give` puts the changed file before the request on both
sides, each in its own version. Step 3 stays the same, with `--set change`.

```bash
git -C $SKILL/.. worktree add $PWD/before v<version before>
TASKS=<the tasks written for this change, joined by commas>
CHANGED=references/<topic>/<file>.md
# Scouting: the earlier text alone, once per task. These runs are not counted.
bun $SKILL/run-evals.ts run --out scouting/opus-5.6 --only $TASKS --side without \
  --before $PWD/before -- bun $SKILL/eval-agent.ts opus-5.6 {dir} --account $ACCOUNT
# The comparison, for one large and one small model.
bun $SKILL/run-evals.ts run --out runs/opus-5.6 --only $TASKS --give $CHANGED \
  --before $PWD/before -- bun $SKILL/eval-agent.ts opus-5.6 {dir} --account $ACCOUNT
bun $SKILL/score-evals.ts report --runs runs --set change --only $TASKS \
  --judges opus-5.6
```

The tasks from nothing and in a settled project need no judge. Each text is a checkout of its own: the
whole one, one with `SKILL.md` without its part about the topics and without the folders `references/`,
`templates/`, `scripts/` and `assets/`, and one whose requests from nothing end with the sentence about the
stack:

```bash
TASKS=$(bun $SKILL/score-evals.ts tasks --set start)
for text in whole page; do
  bun $text/maintenance/run-evals.ts run --out runs/$text/deepseek-v4.1-flash --only $TASKS \
    --side with --give SKILL.md -- bun $SKILL/eval-agent.ts deepseek-v4.1-flash {dir}
done
bun sentence/maintenance/run-evals.ts run --out runs/none/deepseek-v4.1-flash --only $TASKS \
  --side without -- bun $SKILL/eval-agent.ts deepseek-v4.1-flash {dir}
for text in whole page none; do
  bun $SKILL/score-evals.ts check --runs runs/$text --set start --tools $PWD/tools
done
```

Do not change the checkout while the runs go on: it is the later text. Freeze it in a copy when
you want to go on working.

Your numbers will not be the same: a model answers differently each time, and 33 tasks leave wide
intervals. The question is whether the difference has the same sign and a similar size.
