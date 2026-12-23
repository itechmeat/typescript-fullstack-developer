# Vitest: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. The project has `vitest` in its dependencies, a `vitest.config.*`, or a
   `test` block in `vite.config.*`.
2. The task writes, runs, debugs, speeds up or reviews such tests, sets up
   component tests in a browser, coverage, or a CI job for them.
3. The task decides between Vitest and the Bun test runner for a project.

How Bun's own runner works is the topic `bun`. What a requirement needs as
evidence (types, a law, a model) is the topics `formal-verification` and
`methodology`. This folder covers Vitest only.

## The workflow

```
- [ ] 1. Read the requirement and its evidence plan (topic methodology); list what is left for example tests
- [ ] 2. Write the test; run it: bun run test <file> ; see it fail for the right reason
- [ ] 3. Write the code until it passes
- [ ] 4. Seed a fault (flip a comparison, revert the fix) and see the test catch it
- [ ] 5. While working: bun run test --since-last-run (only what the edits affect)
- [ ] 6. Before done: bun run test (whole suite), bun run typecheck (type tests included)
- [ ] 7. bun <skill>/scripts/vitest/test-smells.ts <changed test files>; answer every error
- [ ] 8. Report the tests added and deleted, and what each new test protects
```

## Vocabulary

- **Project**: one entry of `test.projects`, with its own environment,
  include pattern or browser. Not a repository.
- **Fixture**: a value a test receives from `test.extend`, set up only
  when the test asks for it and cleaned up after its scope.
- **Spy**: a function that records its calls. `vi.fn()` makes a new one,
  `vi.spyOn()` wraps an existing method.
- **Module mock**: a replacement of a whole module for one test file,
  declared with `vi.mock`.
- **Restore**: putting the original back after a spy or a stub. **Clear**:
  forgetting the recorded calls. **Reset**: clear plus going back to the
  implementation the spy was created with.
- **Browser mode**: tests that run inside a real browser driven by a
  provider (Playwright), instead of Node.
- **Type test**: a check made by the compiler, not at run time, usually in
  a `*.test-d.ts` file.
- **Flaky**: a test that gives different results for the same code.
- **Shard**: a part of the test files run on its own machine or process.
