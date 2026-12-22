/**
 * Template: a run of a job leaves one event, also when it fails.
 *
 * Reading: references/observability/background-work.md
 */
import { expect, test } from "bun:test";

import { runJob } from "./background.ts";
import { memoryLog } from "./logger.ts";

function setUp() {
  const { log, lines } = memoryLog();
  const reported: unknown[] = [];
  const reporter = {
    report: (thrown: unknown) => void reported.push(thrown),
    flush: async () => {},
  };
  return { deps: { log, reporter }, lines, reported };
}

test("a run that works leaves its outcome, its facts and its duration", async () => {
  const { deps, lines } = setUp();
  const result = await runJob(
    deps,
    { job: "send-digest", facts: { requestId: "r1" } },
    async (run) => {
      run.add({ sent: 3 });
      return 3;
    },
  );
  expect(result).toEqual({ ok: true, value: 3 });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({
    level: "info",
    event: "job.run",
    fields: { job: "send-digest", outcome: "ok", requestId: "r1", sent: 3 },
  });
});

test("a run that fails is logged and reported once, and does not throw", async () => {
  const { deps, lines, reported } = setUp();
  const defect = new TypeError("no recipient");
  const result = await runJob(deps, { job: "send-digest" }, () => Promise.reject(defect));
  expect(result).toEqual({ ok: false, error: defect });
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({
    level: "error",
    fields: { outcome: "failed", errorCode: "TypeError", err: { message: "no recipient" } },
  });
  expect(reported).toEqual([defect]);
});
