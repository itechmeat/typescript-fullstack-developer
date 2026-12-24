# End-to-end proof: driving the real application

Read this when a statement is about the system as a whole (a user can do
this and that is true afterwards), when writing the one journey of a
critical path, and when asked to show that a feature works and not only
that its tests pass.

Types, laws and models prove the parts. A journey proves that the parts
are connected. It is the smallest and most expensive kind of evidence, so
there are few of them and each is built to be trusted.

## Contents

- What a journey proves and what it does not
- The five parts
- Proof standards
- Seeded state
- Mocks
- Stability
- A map of features
- Prove the harness itself
- Stand-ins and what they leave unverified
- Checklist

## What a journey proves and what it does not

It proves: starting from a known state, through the real entry point,
with the real parts wired together, this action leads to that observable
outcome and those side effects.

It does not prove: that the rule holds for other inputs (a law), that it
holds under other orders of events (a model), or that the outcome is the
one the business wants (a person). One journey per critical path is the
ground truth that the pieces add up. A hundred journeys are a slow,
brittle copy of what laws do better.

## The five parts

A journey, and any scripted way of exercising the running application,
has five parts. Write each down in the repository, as commands, so that
a person or an agent who has never seen the application can follow them
cold.

1. **Launch.** The exact command that starts the application for
   verification, from an empty data folder, including migrations and seed
   data. And how to tell that it is ready. Ready means usable: a process
   that answers a health check while its setup scripts are still running
   is not ready. Use a signal that only a finished start produces.
2. **Doctor.** One read-only check that answers "is this instance worth
   driving?": the process is up, it is the build under test and not a
   stale one, the port belongs to this run, the credentials work. It is
   run first whenever something looks off, before any conclusion about
   the code.
3. **Drive.** The steps, through the surface a user touches: the browser,
   the command line, the HTTP interface. With stable handles: roles and
   labels in a page, route paths, prompt strings. Not coordinates, not
   the order of tab stops, not internal identifiers that a refactoring
   renames.
4. **Evidence.** What is captured as proof, and where it is stored: the
   response, the screenshot, the transcript, the rows written, the
   message sent, the exit code.
5. **Cleanup.** How the instances and the scratch state of the run are
   removed. Stop what the run started, by its process id. Never stop by
   name: another run, or the developer's own session, may own a process
   of the same name. Cleanup never removes the evidence.

When two instances cannot run side by side (a fixed port, one data
folder), say so. Refusing to drive a shared instance is better than
corrupting someone's session.

## Proof standards

- **The real user path.** The journey enters where a user enters. Not an
  internal setter, not a test-only endpoint, not a function called
  directly.
- **The action and the resulting state.** Capture what was done and what
  was true afterwards, not only the final screen.
- **Side effects, not only what is visible.** The row in the database,
  the file on disk, the message in the queue, the email in the test
  inbox. A page that says "saved" while nothing was saved passes a
  journey that only reads the page.
- **Exact outcomes.** The values the specification names. "The page
  loaded" is not an outcome.
- **What must not have happened**, where that is the point: no second
  charge, no change for the other user.
- **A dry-run mode is checked, not trusted.** When the safe way to drive
  something is a test mode, observe what it really leaves out: files,
  network calls, written references. Some dry-runs still call out.
- **A failing journey is a finding.** When the seeded data lacks what the
  journey needs, the journey fails and the reason is recorded. It is
  never weakened to make it pass.

## Seeded state

- Every run starts from a state that the run itself creates: a fresh
  database with fixed seed data, a user created for this test.
- No dependence on what an earlier test left behind, and no shared
  account between tests that run side by side.
- The seed is small and named. Values are chosen so that a wrong
  implementation gives a different result: not a quantity of 1 where
  multiplying and adding agree.
- Time and randomness are fixed or injected.

## Mocks

Mock only what the system does not own and cannot be run locally: a
payment provider, an identity provider, an outgoing mail service. Prefer
the provider's own test mode over a mock; then a recorded or faked server
at the network border, so the application's own client code is still
exercised.

Everything the system owns is real in a journey: its database of the same
engine as production, its queue, its own services.

## Stability

- Wait for the condition, never for a duration: the confirmation text,
  the row, the response. A fixed wait is too short on a slow machine and
  slows every run on a fast one.
- A journey gives the same answer every time. One that fails sometimes
  has a cause: shared state, a race in the test, a race in the product.
  Find it. The last of the three is a real defect that the journey found.
- A journey that is retried until it passes teaches everyone, agents
  included, that red means "run again".
- Run journeys against a local, isolated environment with no dependence
  on outside networks.

In Playwright (each line was run on 1.66.1):

- `await expect(locator).toBeVisible()` waits. `expect(await
  locator.isVisible()).toBe(true)` looks once and fails on the slower machine.
- Find by role and name. Two matches refuse the click ("strict mode violation"):
  make the name exact instead of adding `.first()`.
- `trace: "retain-on-failure"` keeps the recording of a failed run. Read it before
  changing the test. Leave `retries` at 0.

## A map of features

For anything larger than a small service, keep next to the journeys a
short map of the user-facing features: per feature, what it is, how a
user reaches it, how to drive it with the harness, and which observable
end state shows that it works, plus the traps met so far.

The map is what turns "check that it works" from a guess into a
procedure. When it lists three ways into a feature, a proof that drives
the one convenient way is incomplete, and says so.

Keep it true: a feature that changes gets its entry updated in the same
change.

## Prove the harness itself

A scripted way to drive the application that was never executed from
start to end is a draft. Before relying on it:

1. From a clean checkout, run launch, doctor, one journey, capture the
   evidence, clean up.
2. After the cleanup, confirm that the evidence is still at the named
   place.
3. Break the behaviour the journey covers, and see the journey fail.
4. Run the cleanup after every failed attempt as well, so that broken
   runs do not leave processes and ports behind.

If the checkout does not build or start as it is, fix that first or
report it precisely. A procedure written against a broken base teaches
wrong steps.

## Stand-ins and what they leave unverified

When the proof was produced somewhere other than the real target (a
container in place of a fresh machine, a local stack in place of the
hosted one, a test mode in place of the provider), list every step that
the stand-in did for you and the target will not, and every part of the
target the stand-in did not have. Those stay unverified until a run on
the real target covers them, and the report says so.

## Checklist

- The journey starts from state it created.
- It enters through the real entry point.
- It asserts exact outcomes and the side effects.
- It was seen to fail with the behaviour broken.
- It waits for conditions, not durations.
- Only systems outside the team's control are replaced, at the network
  border.
- It cleans up what it started and keeps its evidence.
- There is one per critical path, not one per case.
