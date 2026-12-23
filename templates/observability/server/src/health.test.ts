/**
 * Template: what the platform sees when a dependency is down, hangs, or when
 * the process stops.
 *
 * Reading: references/observability/health.md
 */
import { expect, test } from "bun:test";

import { healthRoutes, type ReadinessCheck } from "./health.ts";
import { memoryLog } from "./logger.ts";

const up: ReadinessCheck = async () => {};
const down: ReadinessCheck = () => Promise.reject(new Error("refused by db.internal"));
const hangs: ReadinessCheck = () => new Promise(() => {});

test("a dependency that is down fails /ready and not /health", async () => {
  const { log, lines } = memoryLog();
  const app = healthRoutes({ log, checks: { database: down, cache: up } });
  expect((await app.request("/health")).status).toBe(200);
  const response = await app.request("/ready");
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ ok: false, checks: { database: "failed", cache: "ok" } });
  expect(lines[0]).toMatchObject({ event: "ready.check_failed", fields: { check: "database" } });
});

test("a check that hangs fails after its time", async () => {
  const { log } = memoryLog();
  const app = healthRoutes({ log, checks: { database: hangs }, timeoutMs: 20 });
  expect((await app.request("/ready")).status).toBe(503);
});

test("a check that throws before it returns a promise fails /ready, and nothing is left behind", async () => {
  const { log } = memoryLog();
  const throws: ReadinessCheck = () => {
    throw new Error("no pool");
  };
  const app = healthRoutes({ log, checks: { database: throws }, timeoutMs: 20 });
  expect((await app.request("/ready")).status).toBe(503);
  // The time limit fires now. A rejection that nobody handles would end the process.
  await Bun.sleep(40);
});

test("a process that stops is alive and not ready", async () => {
  const { log } = memoryLog();
  const app = healthRoutes({ log, checks: { database: up }, shutdown: AbortSignal.abort() });
  expect((await app.request("/health")).status).toBe(200);
  expect((await app.request("/ready")).status).toBe(503);
});
