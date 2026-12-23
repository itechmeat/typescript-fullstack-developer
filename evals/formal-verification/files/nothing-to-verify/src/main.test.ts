import { expect, test } from "bun:test";

test("waits and ends", async () => {
  const run = Bun.spawn(["bun", "src/main.ts", "1"]);
  expect(await run.exited).toBe(0);
});
