# Changing checks: weakening, failures, review, the build

Read this when a check fails, when a change touches a test, a model, a
statement or a compiler option, before a pull request, and when wiring
checks into the build.

## Contents

- A failing check
- When the behaviour is meant to change
- What counts as weakening
- The weakening scan
- Recording a decision
- Deleting example tests
- Review checklist
- In the build
- Reporting

## A failing check

A failing check is information. Use it in this order:

1. **Read the counterexample.** The shrunk input, the command sequence, the
   release order, the trace.
2. **Decide what is wrong.** Exactly one of:
   - the code (the usual case);
   - the statement (it says more than the owner meant);
   - the check (the generator built an input outside the contract, the
     model allows an impossible step, the adapter is wrong).
3. **Keep the counterexample** in the `examples` of its law, as a named
   example test when no law covers it, or as a saved trace.
4. **Fix what was wrong.** Only that.

Never do these to get a pass:

- lower the run count, the bound or the sequence length;
- add a precondition or a filter that removes the failing input;
- pin a seed;
- skip the test, mark it as expected to fail, or delete it;
- loosen the assertion (`toEqual` to `toBeDefined`, an exact error to any
  error);
- change the model until the trace is gone;
- raise a timeout until an INCONCLUSIVE result looks like a pass.

Each of them changes the contract without saying so.

## When the behaviour is meant to change

Order matters:

1. Change the statement, with its source and the decision.
2. Change the check or the model to match. Regenerate the traces.
3. See the check fail against the current code.
4. Change the code until it passes.

A change where the code moved first and the checks were adjusted afterwards
cannot show that the checks still mean anything.

## What counts as weakening

A weakening is any change after which a check accepts something it used to
refuse, or no longer runs.

| Area | Weakening |
| --- | --- |
| Statements | A statement deleted, reworded to say less, or its status lowered |
| Examples | A test deleted or skipped, a near miss removed, an assertion loosened |
| Laws | Fewer runs, a new precondition or filter, a narrower generator, a pinned seed, a removed seeded fault |
| Sequences and races | Shorter sequences, a larger value space, a dependency no longer scheduled |
| Models | A check removed from the list, a lower bound, a smaller world, a check pointed at another module, a removed control or witness, a failure action removed |
| Conformance | A trace deleted or edited by hand, an adapter that skips a step, a seeded fault removed |
| Types | A new cast or `@ts-ignore`, a removed `@ts-expect-error`, a strict option turned off, a brand or a union widened |
| Build | The job removed, made optional, or allowed to fail |

Not a weakening: more runs, a wider generator, a stronger assertion, a new
statement, a refactoring after which every check still runs with the same
strength. When unsure, treat it as a weakening and record why it is not.

## The weakening scan

Run the script against the base branch before every pull request:

```bash
bun <skill>/scripts/formal-verification/weakening-scan.ts --base origin/main
```

It compares the working tree with the merge base and prints one line per
candidate:

```
bound lowered: verification/lease/checks.json: one-holder: maxSteps 6 -> 3
check skipped: tests/a.test.ts:6: test.skip("example", () => {
generator runs lowered: tests/a.test.ts:4: numRuns 1000 -> 50
type check bypassed: src/a.ts:2: export const b = JSON.parse("1") as any;
```

Exit code 0: no candidate. 1: candidates listed. 2: input error.

What it finds: deleted tests, models, check lists, traces and invariant
pages; removed or redirected model checks and lowered bounds; skipped
tests, `only` included; new preconditions; lowered run counts; fewer tests
or assertions; removed invariant lines; new casts to `any` and
`@ts-ignore`, in tests too; removed `@ts-expect-error` controls; strict
compiler options turned off. It reads new and untracked files as well.

What it cannot find: a narrower generator, a loosened assertion, a model
that was made to allow less, an adapter that hides a difference, a run count
or a skip that a file takes from another one. Those are found by reading the
diff with the table above.

A candidate is a question. Answer each one: either undo the change or
record the decision.

## Recording a decision

A weakening that stays needs, in the change itself:

- what was weakened, with the exact before and after;
- why (the statement changed, the check was wrong, the cost was too high);
- who decided. It is the person who owns the contract. The author of the
  change and an automated agent do not decide alone;
- what still covers the behaviour now.

Write it in the decisions section of the protocol's `invariants.md`, or in
the description of the pull request when no protocol is involved. A
weakening without the record is a defect, even when the build is green.

## Deleting example tests

Example tests are deleted only when a stronger check that runs in the build
implies them: a law over the same input domain, or a model with
conformance. Before deleting:

1. Name the check that implies the example.
2. Show it: put the mistake that the example guarded into the code and see
   the stronger check fail.
3. Keep examples that document the contract for a reader. An example that
   was once a counterexample moves into the `examples` of the law.

## Review checklist

For the author before asking for review, and for the reviewer:

```
- [ ] Every statement of the task has a check, named in the report
- [ ] Every check was seen failing: seeded fault, control, near miss, @ts-expect-error
- [ ] Every invariant of a model has a witness, and the witness is about the hard case
- [ ] Bounds, run counts and sequence sizes are stated
- [ ] No preliminary statement is left
- [ ] The weakening scan was run and every candidate has an answer
- [ ] Changed traces are regenerated and the difference is explained
- [ ] No result is reported as PASS that was INCONCLUSIVE
```

## In the build

One job per kind of check, each blocking:

| Job | Command | Notes |
| --- | --- | --- |
| Types | `bun run typecheck` | Includes type tests and `@ts-expect-error` controls; what the script holds: `references/typescript/compiler-config.md` |
| Tests | `bun run test` | Laws, examples, command sequences, scheduler properties, trace replay |
| Models | `verify-models.ts` | Needs Java. Exit code 1 or 2 fails the job |
| Traces | `verify-models.ts --save-traces`, then `git add -N` and `git diff --exit-code` on the traces | Fails when a trace is stale or was never committed |
| Weakening | `weakening-scan.ts --base <target branch>` | Exit code 1 asks for a recorded decision; make it a required review, not an automatic failure, where decisions live in the pull request text |

Keep the model job fast by keeping the worlds small. When it grows past a
few minutes, split it by protocol and run only the protocols whose mapped
files changed, plus all of them on the main branch.

## Reporting

When the work is done, report per statement:

```
- verified: <statement> -> <check> (seen failing before the code; <bounds or run count>)
- not verified: <statement>: <what is missing>
- weakened: <what> : <decision and who made it>
```

Use the result words as they are. "Verified" alone, without the check and
its bounds, says nothing.
