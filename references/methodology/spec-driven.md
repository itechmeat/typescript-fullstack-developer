# Spec-driven development

Read this when a task has no written requirement, when writing or changing
a specification, or when a specification and the code disagree.

## Contents

- What a specification is for
- What it contains
- How to write a requirement
- Size
- Where it lives and how it changes
- From specification to work
- When the specification and the code disagree
- When discovery comes first
- Mistakes

## What a specification is for

A specification is the agreement on behaviour, made before the code and
kept after it. It answers three things: what the system does as seen from
outside, how anyone will know that it does, and what it deliberately does
not do.

It is the source of the statements that the checks prove. A statement read
off the implementation repeats the bugs of the implementation; a statement
read off the specification can contradict it. That is the whole value.

It is not a design document, not a task list and not documentation of the
code. How the system is built belongs in a design note and in the code.

## What it contains

Use `templates/methodology/spec.md`. Its parts:

1. **Purpose.** Two or three sentences: who needs this and what changes
   for them.
2. **Requirements.** Each one a sentence with "must", and under it one or
   more scenarios.
3. **Out of scope.** What a reader might expect and will not get. This
   section stops the most scope creep per line written.
4. **Open questions.** What is not decided, each with the person who
   decides. A question may not stay open into the implementation.

When the project already uses a specification tool or format, use that
one. The parts above exist in every such format under some name.

## How to write a requirement

A requirement is a sentence that an observation could prove wrong.

```
### Requirement: an order cannot be changed after it is placed

The system must refuse every change to the lines of a placed order.

#### Scenario: adding a line to a placed order
- Given an order with one line that has been placed
- When a line is added
- Then the change is refused with the reason "not-open"
- And the order is unchanged
```

- **One behaviour per requirement.** "And" in the sentence usually means
  two requirements.
- **Observable.** It names what can be seen from outside: a response, a
  stored value, a message, a refusal. "Must be robust" and "must handle
  errors gracefully" are not requirements.
- **Exact where it matters.** Give the numbers and the edges: "free
  shipping from a total of 50.00, so 50.00 is free and 49.99 is not". An
  edge left open is decided by whoever writes the code, usually without
  noticing that a decision was made.
- **Every requirement has a refusal.** For each thing that must work,
  write the near miss that must be refused. The pair is what pins the
  edge.
- **In the words of the glossary.** A requirement that needs a new word
  adds it to the glossary first.
- **Keep the condition loose and the outcome exact.** A scenario says
  precisely what must be true afterwards, and does not prescribe the
  steps of the implementation that lead there.

Some requirements say "for every": every input, every order of events,
every sequence of operations. Write them as such. They become laws and
invariants, not lists of examples:
"for every order, the total equals the sum of its lines".

## Size

A specification is read by a person before the work starts and by a
reviewer after it. Size it for that.

- A feature fits in one to three pages. When it does not, it is several
  features: split it.
- The work of one change should be reviewable in one sitting. A plan that
  produces a change nobody can read has not saved time: the cost of
  review, not of writing, dominates.
- A requirement that takes more than a short paragraph is a design
  hiding in the specification.
- Do not generate volume. A folder of long specifications that nobody
  reads is worse than none, because it looks like agreement.

## Where it lives and how it changes

- In the repository, next to the code it describes, in plain text. It is
  versioned and reviewed like code.
- One current specification per capability says what is true now. A
  change is proposed as a difference against it: requirements added,
  changed, removed. When the change is merged, the current specification
  is updated in the same change.
- The specification changes first. When behaviour is meant to change:
  edit the requirement, see the existing check fail or write the new one,
  then change the code. A change of behaviour that arrives without a
  change of the specification is either a defect or an undocumented
  decision.
- Record why. A requirement that replaced another one says in one line
  what was rejected and why, so that a later change does not quietly
  bring the rejected behaviour back.

## From specification to work

1. Read the whole specification, including "out of scope".
2. Turn each requirement into statements and choose the evidence for
   each: [evidence-and-tests.md](evidence-and-tests.md). Record it with
   `templates/methodology/evidence-plan.md`.
3. Split the work into steps that each leave the checks green. A step
   names the requirements it satisfies.
4. Anything discovered on the way that the specification does not answer
   goes back into it as an open question. Do not decide it silently in
   code.

A task handed to an agent names the requirements it covers, the files it
may change, the evidence it owes and the command that shows it is done.
"Implement the specification" is not a task.

## When the specification and the code disagree

Do not pick a side alone.

1. Establish what each says, with the line of the specification and a
   run of the code.
2. Find out which one is intended. The history of both and the owner of
   the feature decide, not the author of the current change.
3. Fix the wrong one, and say in the report which it was. If the code was
   right, the specification is corrected in the same change.

A check that fails after a change of the code is this same question in
small. It is answered the same way, never by editing the check until it
passes.

## When discovery comes first

Sometimes the right behaviour is not known until something has been
built. That does not cancel the method; it adds a step before it.

- Run a spike: the question to answer, a time limit, a stop condition.
- Its code is throwaway. It is written without the method and it is not
  merged.
- Its result is knowledge: write it into the specification as
  requirements, then build the real thing by the method.

A dry run of a plan in a throwaway copy serves the same purpose for a
large change: the surprises go back into the plan before the real edit.

## Mistakes

- A specification written after the code, to match it. It proves nothing.
- Requirements that restate the design ("uses a queue") in place of the
  behaviour ("no job is processed twice").
- No refusals: only the cases that work are described.
- Vague outcomes that any implementation satisfies.
- An agent that writes the specification, the code and the tests in one
  pass, with nobody deciding what the specification should say.
- A specification that is never updated, so that the code becomes the
  only truth and the specification a trap for the next reader.
