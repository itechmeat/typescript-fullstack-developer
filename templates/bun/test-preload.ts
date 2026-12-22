/**
 * Template: the test preload named in templates/bun/bunfig.toml.
 *
 * It runs before the test files (once per file under --isolate or
 * --parallel), so keep it cheap. It resets what Bun does not reset between
 * tests of one file: fake timers and the system time
 * (references/bun/test-doubles.md). `restoreMocks = true` in bunfig.toml
 * already restores spies.
 *
 * SUBJECT: add the project's own resets, never a slow global setup.
 */
import { afterEach, jest, setSystemTime } from "bun:test";

afterEach(() => {
  jest.useRealTimers();
  setSystemTime();
});
