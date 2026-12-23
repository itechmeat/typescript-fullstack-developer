# Methodology: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## Why these three together

Each one covers the blind spot of the others.

- A specification without a domain model is prose. It is read loosely and
  followed loosely, by people and by agents alike. The model turns its
  nouns into types and its rules into operations, so most of the
  specification is enforced by the compiler.
- A domain model without a specification is an elegant answer to a
  question nobody wrote down. The specification says which behaviour the
  model owes.
- Evidence without the other two proves that the code does what the code
  does. When one author writes the code and its tests from the same
  misunderstanding, both are wrong in the same way and the run is green.
  Evidence derived from the specification, in the vocabulary of the model,
  can disagree with the code.

And the reason for the order of evidence: a suite of example tests grows
with every change, each test checks one point, and every one of them must
be read, kept green and updated for ever. A type costs nothing to run and
covers every call. One law replaces dozens of examples and finds the cases
nobody thought of. Tests written without this order multiply until the
suite is slow, the signal is weak and nobody reads a failure any more.

## The loop of one change

```
- [ ] 1. Specification: find or write the requirement this change serves
- [ ] 2. Language: use the words of the glossary; add a missing word first
- [ ] 3. Model: change the types so that the new rule is expressible and the illegal case is not
- [ ] 4. Evidence plan: for each requirement, the strongest cheap evidence and what is left for examples
- [ ] 5. Evidence first: write the check, run it, read the failure, confirm it fails for the named reason
- [ ] 6. Code: the least that makes the checks pass
- [ ] 7. Refactor with the checks green; keep the behaviour, and move code in a step of its own
- [ ] 8. Challenge the evidence: a seeded fault per law, a mutation sample over the changed lines
- [ ] 9. Prune: delete tests that the new evidence made redundant
- [ ] 10. Report: each requirement with its evidence, what was run, what was not verified
```

Details of the steps: [change-loop.md](change-loop.md).

## Vocabulary

- **Requirement**: one sentence in a specification that says what must
  hold, with at least one scenario that shows it.
- **Scenario**: a concrete case of a requirement: a starting state, an
  action, an outcome.
- **Statement**: a requirement made precise enough that an observation
  could prove it wrong. The unit the formal-verification topic works with.
- **Evidence**: what shows that a statement holds: a type, a law, a model
  check, an example test.
- **Model**: the types and operations that represent the domain in code.
- **Glossary**: the list of the words of one context with their meanings.
- **Context**: a part of the domain inside which every word has one
  meaning.
