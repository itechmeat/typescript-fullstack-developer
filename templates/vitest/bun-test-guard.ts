/**
 * Template: stops `bun test` in a project that tests with Vitest.
 *
 * `bun test` always starts Bun's own runner. It maps imports from "vitest"
 * onto itself, so most Vitest files run and pass there, under other rules:
 * no browser mode, no fixtures of `test.extend`, other mock hoisting. A
 * green `bun test` in a Vitest project proves little, and an agent that
 * sees it reports a suite it never ran.
 *
 * How to use: copy to the project root and add to `bunfig.toml`:
 *
 *   [test]
 *   preload = ["./bun-test-guard.ts"]
 *
 * A `bun test` started in this folder then fails at once with the message
 * below. Bun reads `bunfig.toml` only from the folder it starts in: a run
 * from a sub-folder or from the root of a monorepo is not stopped.
 * `bun run test` runs the `test` script, that is Vitest, and is not affected.
 *
 * Reading: references/vitest/setup-and-config.md
 */
throw new Error("This project tests with Vitest. Run `bun run test`, not `bun test`.");
