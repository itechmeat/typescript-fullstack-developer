/**
 * Template: tests of subject-plugin.ts through a real Vite build, in memory.
 * Place it next to the plugin, at `plugins/subject-plugin.test.ts`;
 * `tsconfig.node.json` checks it. Run with `bun run test`: the plugin is
 * part of the front-end package, so Vitest runs its test, in Node like the
 * build that uses it.
 *
 * Testing through `build()` covers what calling hooks by hand would miss:
 * the filters, the hook context and the order of plugins. Each test makes a
 * temporary project folder and removes it afterwards.
 * SUBJECT: the fixture source and the expected values.
 */

import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { build, type InlineConfig, type Plugin } from "vite";
import { afterEach, beforeEach, expect, test } from "vitest";

import { buildInfo } from "./subject-plugin.ts";

const FIXED_CLOCK = () => new Date("2026-01-02T03:04:05.000Z");

let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "subject-plugin-"));
  await writeFile(
    join(root, "entry.js"),
    'import info from "virtual:build-info";\nexport const label = `${info.version} ${info.mode} ${info.builtAt}`;\n',
  );
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

/** Builds the fixture with the given plugins and returns the code of all chunks. */
async function buildCode(plugins: Plugin[], mode = "production"): Promise<string> {
  const config: InlineConfig = {
    root,
    mode,
    configFile: false,
    envDir: false,
    logLevel: "silent",
    plugins,
    build: {
      write: false,
      minify: false,
      lib: { entry: "entry.js", formats: ["es"], fileName: "out" },
    },
  };
  const result = await build(config);
  const outputs = Array.isArray(result) ? result : [result];
  return outputs
    .flatMap((output) => {
      // build() returns a watcher only when build.watch is set, which this config does not.
      if (!("output" in output)) throw new Error("build() returned a watcher, not the output");
      return output.output;
    })
    .map((item) => (item.type === "chunk" ? item.code : ""))
    .join("\n");
}

test("the virtual module carries version, mode and build time", async () => {
  const code = await buildCode([buildInfo({ version: "1.4.0", now: FIXED_CLOCK })], "staging");
  expect(code).toContain('"version": "1.4.0"');
  expect(code).toContain('"mode": "staging"');
  expect(code).toContain('"builtAt": "2026-01-02T03:04:05.000Z"');
});

test("the same input gives the same output with a fixed clock", async () => {
  const first = await buildCode([buildInfo({ version: "1.4.0", now: FIXED_CLOCK })]);
  const second = await buildCode([buildInfo({ version: "1.4.0", now: FIXED_CLOCK })]);
  expect(second).toBe(first);
});

test("without the plugin the import fails, so the test really exercises it", async () => {
  await expect(buildCode([])).rejects.toThrow();
});
