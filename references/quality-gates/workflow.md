# Quality gates: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## Why a topic of its own

The usual failure of a gate is not that it is missing. It is that it is
there, green, and checks nothing: the folder it scans was renamed, every
item was filtered out, the tool exited early with code 0, the rule is a
stub with a convincing name. A green run of such a gate is worse than no
gate, because people and agents stop looking.

A rule written as a sentence in an instruction file is followed most of
the time. A rule written as a check is followed every time, and it tells
the author at once. So every rule that matters moves as far towards a
program as it can: a type, then a lint rule, then a check script, and only
what cannot be checked stays prose.

## The workflow for a new check

```
- [ ] 1. State the rule in one sentence, and what breaks when it is violated
- [ ] 2. Choose the cheapest form from the table in overview.md
- [ ] 3. Decide where the list of items comes from: a declaration, not what happens to be on disk
- [ ] 4. Write the check from templates/quality-gates/small-check.ts: one file, no options
- [ ] 5. Only when a program reads its findings or several rules share one run: templates/quality-gates/check.ts and its tests instead
- [ ] 6. Break the rule in the real repository and see the check go red; restore. See it red on nothing to check and on an item it cannot read
- [ ] 7. Run it on the real repository; record existing violations as dated exceptions or fix them
- [ ] 8. Wire it into the one script that the author and the pipeline both call; where there is none, one step in the pipeline
- [ ] 9. Document it where the rule is stated, with the command
```

## Vocabulary

- **Gate**: a check whose failure stops a commit, a merge or a release.
- **Check script** or **guard**: a program of the project that verifies
  one of its own rules.
- **Fail closed**: when in doubt, fail. The opposite, fail open, passes
  when it could not check.
- **Vacuous pass**: a pass that came from checking nothing.
- **Layer**: a group of modules with a position in an order. Imports go
  to the same or a lower layer.
- **Door**: the entry file of a module folder, the only file that code
  outside the folder may import.
- **Ratchet**: a check that lets a number go down and never up.
- **Baseline**: the saved state a ratchet compares with.
