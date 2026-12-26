# Exceptions, ratchets and proof that a gate can fail

Read this when a new rule meets a codebase that breaks it, when a check
needs an exception, and before trusting a gate you did not write.

## Contents

- A rule lands whole or with a list
- The shape of an exception
- The scope of each mechanism
- Ratchets
- Baselines
- Proving that a gate can fail
- Gates that guard gates
- What never to do

## A rule lands whole or with a list

A new rule in an existing codebase has findings. There are two honest
ways to adopt it:

1. Fix every finding in the same change. Right for a small number.
2. Turn the rule on as an error, and record each existing violation as an
   exception that is owned and dated. From that moment nothing new gets
   in, and the list is worked down.

The dishonest ways all look like the second and are not: setting the rule
to a warning, turning it off for whole folders with no list of what is in
them, silencing each finding with a comment in the code, or leaving the
rule off "until the cleanup". Each of them lets new violations in while
the old ones are still there.

## The shape of an exception

An exception lives in a file next to the check, not in the code it
excuses.

| Field | Why |
| --- | --- |
| What exactly is excepted: the file, the item, the edge | A pattern as narrow as the violation. An exception for a folder excuses the next violation in it too |
| The reason | A sentence a reviewer can test. "Legacy" and "temporary" are not reasons |
| The owner | Who will remove it |
| A date or an objective condition | "Until 2027-01-31", or "until no import from outside remains" |

And the check itself keeps the list honest:

- an entry that matches nothing any more is a finding, so the list cannot
  keep permissions nobody needs;
- an entry past its date is a finding;
- an entry without a reason is a configuration error;
- a check refuses additions unless they come with all fields.

`scripts/quality-gates/layer-check.ts` does this for its `allow` list, but
does not demand `owner` and `until`, nor a narrow pattern: write them.
Build the same into any check that has exceptions.

Adding an exception is a decision of the owner of the rule. An author
whose change trips a gate does not add an entry to get past it; the
finding is fixed, or the question goes to the owner.

Code that is imported, generated once and then edited, copied in from
elsewhere or moved from another repository is the code of this repository
from that moment. It gets the same gates. "It came from outside" is not
an exception; an entry in the list with a reason and a date is.

## The scope of each mechanism

Three mechanisms excuse a finding. Each has one job; used for another job
it becomes one of the dishonest ways above.

| Mechanism | Acceptable when | It must carry | Never for |
| --- | --- | --- | --- |
| A list of exceptions in a file next to the check | The default: known violations of a rule that is on, item by item | The fields of the table above; the check reports stale, expired and reasonless entries | Excusing a new violation to get a change through |
| A folder-level lint override that turns one rule off | Only while that rule is being adopted: it is on as `error` at the top level, and the override names only the folders that had findings when it was measured | One rule per override; a comment above the rule naming the rule, the count of findings left, the date, the owner and the end condition ("remove a folder when it is clean"); the list of folders only shrinks | A rule that is not being adopted, a new folder, a whole tree, a second rule in the same block |
| An inline ignore of an audit of this skill (`css-audit-ignore`, `component-audit-ignore`, `auth-audit-ignore`, `db-scan-ignore`) | The audit cannot see a fact that makes this line right, and the fact holds as long as the line does | The rule id and a reason that states the fact, on the line itself or alone on the line above; it covers that one line. After a closing brace of the code it is not alone | A real violation, a backlog, a deadline |

1. **The folder override is printed by a script.**
   `scripts/lint-format/rule-adoption.ts --rule <rule> --owner <name>`
   measures the rule and prints the block with its reason; without
   `--owner` the reason holds `owner SUBJECT`, which is filled in before
   the block is pasted. The steps of an adoption are in
   `references/lint-format/discipline.md`.
2. **An inline ignore is a statement about the code, not a debt.** It has
   no date because it is true as long as the line stays as it is. When the
   line changes so that the audit no longer reports it, the marker
   silences nothing, and the audit reports it as the error
   `ignore-unused`. A marker without a reason is an error too.
3. **Inline directives of the linter and of the compiler are not this
   mechanism.** An `oxlint-disable` or a `@ts-expect-error` that hides a
   finding follows the rules of the topics `lint-format` and
   `typescript` and is listed by their scans.

## Ratchets

Some rules are about a number that should not get worse: the count of
escapes from the type checker, the findings of a rule being adopted, the
size of a bundle, the duration of a suite.

A ratchet stores the current number and fails when a run measures more.

- The number may go down freely. When it does, the stored value is
  lowered, so the gain is locked in.
- It may go up only through an edit of the stored value, which a reviewer
  sees in the change.
- One number per kind. A total over several kinds lets one kind grow
  while another shrinks.
- The stored value is a file in the repository, reviewed like code.

`scripts/typescript/escape-hatch-scan.ts` with `--baseline` is a ratchet
over the escapes. Run it with `--update` after a count went down and commit the
file, or the old allowance stays. `--update` never raises a number: that is an
edit by hand. The same shape fits any count.

A ratchet is the right tool when fixing everything at once is not
possible and listing every instance is not practical. Where instances can
be listed, an exception list is better, because it says which ones.

## Baselines

A comparison against a saved state is only as good as that state.

- **Resolve the baseline before using it.** A branch that does not exist,
  a snapshot that is missing, a version that cannot be fetched: an input
  error. A missing baseline read as "empty" makes everything look new or
  everything look fine, and exits 0 either way.
- **Know what the baseline depends on.** A stored result that embeds the
  output of a tool changes when the tool is upgraded, although no source
  file changed. List those inputs (the lockfile, the tool version) among
  the reasons to recompute.
- **Updating the baseline is a visible act.** A separate flag, a separate
  commit, a sentence in the description. A run that updates its own
  baseline as a side effect has no baseline.
- **Compare like with like.** The same command, options and scope for the
  baseline and for the run.

## Proving that a gate can fail

Every gate is shown red once before it is trusted, in the real
repository, for the reason it exists.

1. Break the rule on purpose: add the forbidden import, remove the
   required field, introduce the escape.
2. Run the gate exactly as the pipeline runs it.
3. See it fail, and read the message: it names the thing you broke.
4. Restore, and see it pass.

Do this when the gate is written, and again after a change to its
configuration, its scope or the tool underneath. A change of an exclude
pattern or an upgrade of the tool is the usual moment a gate goes quiet.

The same holds for claims in a report. "Nothing was lost" and "no
regression" are statements with a check behind them, or they are not
made.

## Gates that guard gates

Some properties of the gates themselves are worth a test, because their
failure is silent:

- **Parity.** Every tool the hook runs is also in the script the pipeline
  runs, with the same configuration. A test reads both and compares.
- **Nesting of tiers.** When there is a fast and a full set of checks,
  the full set contains the fast one. A test asserts it.
- **Pinned patterns.** An exclude pattern that once fixed an incident is
  asserted literally in a test, so that reverting it fails the suite and
  does not wait for the incident to return.
- **Sync of hand-kept lists.** A list that mirrors the output of a rule
  is compared with that output.

Keep these few. They are for the places where a quiet change would
disable a gate.

## What never to do

To get a green run, an author or an agent may not:

- lower a rule from error to warning;
- add an exception, widen a pattern of one, or extend its date;
- raise a stored number of a ratchet;
- add a comment in the code that silences a finding;
- delete or disable the check, or the test that proves it;
- rewrite the code into a form the check happens not to see;
- narrow the scope of the check so the offending file falls outside;
- catch the failure of the tool and continue.

Each of these is a decision about the rule. It goes to the person who
owns the rule, with the finding, the reason the code cannot comply and
what the exception would be. See
[../formal-verification/change-control.md](../formal-verification/change-control.md)
for the same discipline applied to tests and models.
