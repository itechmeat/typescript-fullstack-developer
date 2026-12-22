/**
 * Template: a request leaves one event, whatever happens to it.
 *
 * The first test is the statement for every outcome. Add a row for each route
 * that answers in a new way.
 *
 * Reading: references/observability/request-event.md, references/observability/testing.md
 */
import { describe, expect, test } from "bun:test";

import type { ErrorPlace } from "./error-reporter.ts";
import { memoryLog } from "./logger.ts";
import { createObservedApp, type ObservedAppDeps } from "./observed-app.ts";

function setUp(overrides: Partial<ObservedAppDeps> = {}) {
  const { log, lines } = memoryLog();
  const reported: { readonly thrown: unknown; readonly place: ErrorPlace }[] = [];
  const app = createObservedApp({
    log,
    reporter: {
      report: (thrown, place) => void reported.push({ thrown, place }),
      flush: async () => {},
    },
    checks: {},
    clientOf: () => "203.0.113.7",
    findNote: async (id) => {
      if (id === "broken") {
        throw Object.assign(new Error("query failed", { cause: new Error("disk") }), {
          code: "database-unavailable",
        });
      }
      return undefined;
    },
    translatorUrl: "http://127.0.0.1:9/translate",
    ...overrides,
  });
  return {
    app,
    lines,
    reported,
    events: () => lines.filter((line) => line.event === "http.request"),
  };
}

describe("every request leaves one event", () => {
  const cases = [
    ["GET", "/api/notes/n1/translation", 404, "refused", "/api/notes/:id/translation"],
    ["GET", "/api/notes/broken/translation", 500, "failed", "/api/notes/:id/translation"],
    ["GET", "/nothing-here", 404, "refused", "unmatched"],
    ["DELETE", "/health", 405, "refused", "unmatched"],
  ] as const;
  test.each(cases)("%s %s is %i, %s", async (method, path, status, outcome, route) => {
    const { app, events } = setUp();
    const response = await app.request(path, { method });
    expect(response.status).toBe(status);
    expect(events()).toHaveLength(1);
    expect(events()[0]?.fields).toMatchObject({
      method,
      status,
      outcome,
      route,
      requestId: response.headers.get("X-Request-Id") ?? "missing",
    });
  });
});

test("a failure is logged once, with code and cause, and reported once", async () => {
  const { app, lines, reported } = setUp();
  const response = await app.request("/api/notes/broken/translation");
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatchObject({
    level: "error",
    fields: {
      noteId: "broken",
      dbCount: 1,
      errorCode: "database-unavailable",
      err: { message: "query failed", causes: [{ message: "disk" }] },
    },
  });
  expect(reported).toHaveLength(1);
  expect(reported[0]?.place).toMatchObject({ name: "GET /api/notes/:id/translation" });
  // The client learns nothing of it.
  expect(await response.text()).not.toContain("query failed");
});

test("a refusal is no error: level info, a code, no stack, no report", async () => {
  const { app, events, reported } = setUp();
  await app.request("/api/notes/n1/translation");
  expect(events()[0]).toMatchObject({ level: "info", fields: { errorCode: "not_found" } });
  expect(events()[0]?.fields).not.toHaveProperty("err");
  expect(reported).toEqual([]);
});

test("the path is written only when no route matched, and never the query", async () => {
  const { app, events } = setUp();
  await app.request("/api/notes/n1/translation?token=s3cr3t");
  await app.request("/nothing-here?token=s3cr3t");
  expect(events()[0]?.fields).not.toHaveProperty("path");
  expect(events()[1]?.fields).toMatchObject({ path: "/nothing-here" });
  expect(JSON.stringify(events())).not.toContain("s3cr3t");
});

test("a quiet route is logged only when it fails", async () => {
  const { app, events } = setUp({ checks: { database: () => Promise.reject(new Error("down")) } });
  await app.request("/health");
  expect(events()).toHaveLength(0);
  await app.request("/ready");
  expect(events()[0]?.fields).toMatchObject({ route: "/ready", status: 503, outcome: "failed" });
});

test("a client that leaves is an outcome, not an error", async () => {
  const reached = Promise.withResolvers<void>();
  const { app, lines, reported } = setUp({
    findNote: async () => {
      reached.resolve();
      await Bun.sleep(50);
      return undefined;
    },
  });
  // A real connection: `app.request()` has no client that could leave.
  using server = Bun.serve({ port: 0, fetch: app.fetch });
  const leaving = new AbortController();
  const call = fetch(new URL("/api/notes/n1/translation", server.url), { signal: leaving.signal });
  await reached.promise;
  leaving.abort();
  await call.catch(() => {});
  while (lines.length === 0) await Bun.sleep(5);
  expect(lines[0]).toMatchObject({ level: "info", fields: { outcome: "aborted" } });
  expect(reported).toEqual([]);
});
