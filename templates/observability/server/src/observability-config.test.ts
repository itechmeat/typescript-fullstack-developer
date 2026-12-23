/** The contract of observability-config.ts. Runs under `bun test`. Nothing to edit. */
import { expect, test } from "bun:test";

import * as z from "zod";

import { intText, observabilityShape, withoutEmpty } from "./observability-config.ts";

const Settings = z.object({ ...observabilityShape, PORT: intText.default(3000) });

test("an empty value means the default, never 0", () => {
  const read = Settings.parse(withoutEmpty({ TRACE_SAMPLE_RATIO: "", PORT: " " }));
  expect(read.TRACE_SAMPLE_RATIO).toBe(1);
  expect(read.PORT).toBe(3000);
});

test("a ratio is a decimal number from 0 to 1", () => {
  expect(Settings.parse({ TRACE_SAMPLE_RATIO: "0.25" }).TRACE_SAMPLE_RATIO).toBe(0.25);
  for (const bad of ["1.5", "1e-1", "-0.1", "x"])
    expect(Settings.safeParse({ TRACE_SAMPLE_RATIO: bad }).success).toBe(false);
});
