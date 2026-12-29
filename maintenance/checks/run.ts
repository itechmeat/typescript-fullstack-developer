#!/usr/bin/env bun
/**
 * Runs the hidden check of one task inside the sandbox of check-work.ts and prints what it found
 * as JSON. Not for use outside of it: it runs the code of the work.
 *
 *   bun run.ts <task> <work> <base> <tools>
 *
 * Exit codes: 0 the check came to its end, 1 it did not, 2 input error.
 */
import type { Check } from "./lib.ts";

const [task, dir, base, tools] = process.argv.slice(2);
if (task === undefined || dir === undefined || base === undefined || tools === undefined) {
  console.error("Usage: bun run.ts <task> <work> <base> <tools>");
  process.exit(2);
}
try {
  /* oxlint-disable-next-line typescript/no-unsafe-type-assertion -- every file here exports a check */
  const { check } = (await import(`./${task}.ts`)) as { check: Check };
  console.log(JSON.stringify(await check({ dir, base, tools })));
  process.exit(0);
} catch (error) {
  console.error(error);
  process.exit(1);
}
