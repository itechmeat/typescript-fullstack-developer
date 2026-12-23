/**
 * Template: the Vitest configuration of a Vite and React project, with one
 * project for code that runs on Node and one for components in a real
 * browser. Checked against Vitest 5.1, Vite 8.4 and Playwright 1.66.
 *
 * How to adapt:
 * 1. SUBJECT: the folders in `include` and `coverage.include`.
 * 2. A project without components: delete the `browser` project, the React
 *    plugin and the Playwright import.
 * 3. SUBJECT: the coverage thresholds. Set them to what the first full run
 *    reports, raise them as the suite grows, and never lower one later
 *    without the owner of the contract.
 *
 * Reading: references/vitest/setup-and-config.md
 */
import react from "@vitejs/plugin-react";
import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// The config file runs in the main process before any worker starts, so the
// time zone holds in every pool. `test.env` does not reach worker threads.
process.env.TZ = "UTC";

// A shard runs part of the files, so its coverage is partial and would fail
// the thresholds. The job that merges the shards checks them once.
const sharded = process.argv.some((argument) => argument.startsWith("--shard"));

export default defineConfig({
  plugins: [react()],
  test: {
    // Undo what a test changed, before the next test starts. `clearMocks`
    // is already on by default since Vitest 5.
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    // A test without a single `expect` fails instead of passing silently.
    // Only `expect` counts: a fast-check property asserts with `expect`
    // inside its predicate, not with a boolean result.
    expect: { requireAssertions: true },
    projects: [
      {
        test: {
          name: "unit",
          environment: "node",
          // SUBJECT: where the tests of code without a DOM live. plugins/
          // holds the project's Vite plugins (the topic `vite`).
          include: ["src/**/*.test.ts", "plugins/**/*.test.ts"],
          exclude: ["src/**/*.browser.test.ts"],
        },
      },
      {
        test: {
          name: "browser",
          // SUBJECT: where the component tests live
          include: ["src/**/*.browser.test.{ts,tsx}"],
          browser: {
            enabled: true,
            // Headless also outside CI: an agent has no screen. Debug with
            // `--browser.headless=false`.
            headless: true,
            provider: playwright(),
            instances: [{ browser: "chromium" }],
          },
        },
      },
    ],
    coverage: {
      provider: "v8",
      // SUBJECT: the source files. Without `include` a file no test imports
      // is missing from the report and the total looks better than it is.
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/**/*.test-d.ts", "src/test/**"],
      reporter: ["text", "lcov"],
      // SUBJECT: a floor at the level the suite has reached, which stops
      // coverage from falling. It is not a target to chase.
      thresholds: sharded ? {} : { lines: 80, branches: 75 },
    },
  },
});
