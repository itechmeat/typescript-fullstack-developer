# Delegating work to agents and answering for the result

Read this when a task is split between several agents, when writing a
brief for another agent or a subagent, when receiving a result back, and
when deciding whether something reported as done is done.

It applies to any mix of executors: a subagent of the same session, a
second session, another model, a person.

## Contents

- Who answers
- When to delegate
- The brief
- One writer per working copy
- Waiting
- Receiving a result
- Reading output without being misled
- Review rounds that end
- Presenting the work
- Keeping the work safe
- Mistakes that recur

## Who answers

The one who hands the work out answers for the result. A report from an
executor is evidence, not acceptance.

- Before a brief is sent, it is compared with the words of the person who
  asked: does it ask for what they asked, all of it, and nothing more?
- Before a result is reported upward, it is compared with those words
  again, and spot-checked against the source: the diff, the files, a run
  of the checks.
- "The subagent said it passed" is not a finding. What was run and what
  it printed is.

## When to delegate

Delegate what is independent and can be described completely: a search
across many files, a module with a clear contract, a review that should
not be anchored on the author's view.

Keep what needs the whole picture, and anything small. A handful of tool
calls is cheaper done than explained: every handoff loses detail in both
directions, and the result comes back in the same confident tone whether
it is right or wrong.

Choose the executor before the first step, by the class of the task, and
remember what failed: a class of task that an executor got wrong goes to
it again only with a changed brief.

## The brief

A brief is the whole world of the one who receives it. Write it for a
capable colleague who has never seen the project.

1. **The goal**, in one or two sentences, and why it matters.
2. **The requirements it covers**, by reference to the specification.
3. **What is already known and ruled out**, so it is not rediscovered.
4. **The exact paths**: what to read first, what may be changed.
5. **What must not be touched**: files, the specification, existing
   checks, other people's work in the same tree, anything outside the
   repository.
6. **The evidence owed**: which checks to write, and that each is seen to
   fail first.
7. **Done criteria as commands** with their expected result.
8. **Stop conditions**: what to bring back as a question instead of
   deciding (a missing requirement, a check that can only pass by being
   weakened, a change of scope).
9. **The report**: its place, its shape, and that it is written first,
   before the final summary: what changed, the commands run with their
   output, what was not verified, deviations with reasons.

Point at files instead of retyping them. Give facts, not conclusions,
when asking for a review: a reviewer handed the author's hypothesis tends
to return it confirmed.

Keep one brief to what one run can finish and one reader can check.
Several small briefs beat one that covers everything.

## One writer per working copy

- One agent changes a given branch or working copy at a time. The brief
  names the working copy.
- Two agents in one tree overwrite each other's files and run each
  other's half-edited code through the checks. Results from such a run
  mean nothing.
- Before continuing someone's unfinished work, make sure the earlier
  executor is really gone: no process of it, no file changed for a while,
  no script it started still running.
- Readers may be many. Reviews and searches run side by side.

## Waiting

- Wait for an event, not by polling in a loop that spends attention: a
  small program with no model in it watches the log or the process and
  wakes the session when something happens.
- A watcher tells apart: still working, finished, stopped without
  finishing, silent for too long. It reports; it does not kill.
- A wait that reaches its cap is set again. It is not a failure of the
  work.
- Killing a run on a timer loses its unfinished work. Prefer a watcher
  and a decision.

## Receiving a result

1. Read the report, then the diff. The whole diff, not its statistics.
2. Check scope: only the files the brief allowed were changed.
3. Run the done criteria yourself. An executor's "all green" is a claim
   until the command was seen.
4. Check what the new tests assert, and that each could fail:
   [evidence-and-tests.md](evidence-and-tests.md).
5. A deviation that the report names is judged on its merit. One that the
   report hides fails the result.
6. Rework goes back to the same executor first, with the concrete
   findings. Fixing it silently yourself, or handing it to someone else
   without saying so, teaches nothing and loses the trail.
7. When the same finding comes back twice, the brief is what needs
   rewriting, or the task needs a stronger executor.

## Reading output without being misled

Long output gets cut, by tools and by attention. Conclusions drawn from a
cut are the most confident wrong statements there are.

- **Count first.** How many items are there? Then one line per item.
  Then the full text of the ones that matter, one at a time.
- **Go through every page.** A first page that shows nothing says nothing
  about the second.
- **A statement that something is absent carries its coverage**: "no
  objection in 14 of 14 comments read", not "no objections".
- **People before programs.** In a stream of automated messages, the one
  from a person is the one that must not be lost.
- **A fact taken from a report has a source.** A name guessed from a
  nickname, a cause guessed from a symptom: say that it is a guess, or
  check it.

## Review rounds that end

A cycle of review and repair needs a bound, or it runs until attention
runs out.

- An initial review and a small fixed number of repair rounds, two as a
  default. Then stop and report what is still open.
- Two rounds in a row with no progress on a finding mean the approach is
  wrong, not that a third round is owed. Change the approach or ask.
- A finding that is not fixed is reported as open, with the reason. It is
  not dropped from the list to make the round look clean.
- Agreed scope is done in full. When it does not converge, that is the
  status to report. Scope is not cut quietly to reach "done".

## Presenting the work

- After the last change, run the documented way of starting and using the
  thing, in a fresh shell, before saying it is ready. All gates can be
  green while the command in the documentation no longer works.
- A visual or behavioural fix is done when a measured value matches the
  contract: the computed style, the size of the box, the output of the
  check. "It looks right" is where regressions hide.
- A date or "ready" is said after a clean pass, not before it.
- The description of a change is in plain words: what changed for the
  user or the caller, the scope, the trade-offs taken, what was not
  verified.

## Keeping the work safe

- Stage files by path. Never "add everything": local state of tools and
  the edits of another session end up in the change.
- Work that exists only locally does not live in a temporary folder. A
  restart can remove the only copy.
- A working copy is removed only after a fixed check: the tree is clean,
  nothing is stashed, its commits exist somewhere else.
- Code that is imported, copied in or moved gets the same review and the
  same gates as code that was written. Its origin is not an exemption.

## Mistakes that recur

1. Reporting "done" from a summary without looking.
2. Cutting agreed scope quietly, or asking again whether to cut it.
3. Acting where a question was asked. A question is answered first; it is
   not an instruction to change the thing it asks about.
4. Widening scope: another repository, extra clean-up, a neighbouring
   feature.
5. Stating a guess as a fact.
6. Fixing the one instance a reviewer pointed at and leaving its
   siblings.
7. A green report on a check that fails sometimes. A flaky check is an
   open finding until its cause is found, also when a second run passed.
8. Review loops that never converge.
9. A fix in the wrong layer: a symptom is hidden where it shows, and the
   defect stays where it is caused. A patch outside the causing layer is
   called a workaround out loud and needs a decision.
10. A gate that exists and is wired into nothing.
