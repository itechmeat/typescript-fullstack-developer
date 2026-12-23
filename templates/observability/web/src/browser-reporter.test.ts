/**
 * Template: laws and cases of the browser reporter, without a browser.
 *
 * The first law ties the two sides together: whatever is thrown or measured,
 * the API accepts the report. It runs the schema of the server and compares the
 * size with what a beacon and the route take.
 *
 * Reading: references/observability/browser.md
 */
import * as fc from "fast-check";
import { expect, test, vi } from "vitest";

import { type BrowserReporterOptions, createBrowserReporter } from "./browser-reporter.ts";
import { ClientReport } from "./client-report.ts";

function setUp(options: Partial<BrowserReporterOptions> = {}) {
  const sent: string[] = [];
  const reporter = createBrowserReporter({
    release: "1.4.0",
    page: () => "/notes/$noteId",
    send: (body) => void sent.push(body),
    ...options,
  });
  return {
    reporter,
    sent,
    reports: () =>
      sent.map((body) => {
        expect(new Blob([body]).size).toBeLessThanOrEqual(64 * 1024);
        return ClientReport.parse(JSON.parse(body));
      }),
  };
}

test("law: the API accepts whatever was thrown, on any page", async () => {
  // Any short text, made longer than every limit of the contract in half of the runs.
  const text = fc
    .tuple(fc.string(), fc.constantFrom(0, 6_000))
    .map(([start, length]) => start.padEnd(length, "x"));
  const thrown = fc.oneof(
    fc.anything(),
    fc.record({ message: text, stack: text, name: text }).map((parts) => {
      const { message, ...rest } = parts;
      return Object.assign(new Error(message), rest);
    }),
  );
  const measured = fc.array(fc.double({ min: 0, noNaN: true }), { maxLength: 3 });
  await fc.assert(
    fc.property(fc.array(thrown, { minLength: 1, maxLength: 30 }), text, measured, (...given) => {
      const [values, page, vitals] = given;
      const { reporter, reports } = setUp({ page: () => page });
      for (const value of values) reporter.error("window", value);
      for (const value of vitals) reporter.vital({ name: "INP", value, rating: "poor" });
      reporter.flush();
      const items = reports().flatMap((report) => report.items);
      expect(items.length).toBeLessThanOrEqual(values.length + vitals.length);
    }),
  );
});

test("many errors with long stacks go out in several reports, and none is lost", () => {
  const { reporter, reports } = setUp();
  for (let index = 0; index < 20; index++) {
    const error = new Error(`number ${index}`);
    error.stack = `Error: number ${index}\n${"    at ü (https://a.example/app.js:1:1)\n".repeat(200)}`;
    reporter.error("window", error);
  }
  reporter.flush();
  expect(reports().flatMap((report) => report.items)).toHaveLength(20);
});

test("one defect is sent once, and a page load has a limit", () => {
  const { reporter, reports } = setUp();
  const defect = new TypeError("x is null");
  reporter.error("react", defect);
  reporter.error("window", defect);
  reporter.flush();
  expect(reports().flatMap((report) => report.items)).toHaveLength(1);

  for (let index = 0; index < 200; index++) reporter.error("window", new Error(`number ${index}`));
  reporter.flush();
  expect(reports().flatMap((report) => report.items)).toHaveLength(50);
  expect(new Set(reports().map((report) => report.load)).size).toBe(1);
});

test("no query and no fragment leaves the browser", () => {
  const { reporter, sent } = setUp({ page: () => "/reset?token=t0ken" });
  const error = new Error(
    "GET https://a.example/x?token=t0ken#t0ken failed, " +
      "https://a.example/cb?next=https://b.example/x&at=12:30&q=(a)'\"&token=t0ken too",
  );
  error.stack = "Error: x\n    at f (https://a.example/app.js?v=t0ken:10:5)";
  reporter.error("promise", error);
  reporter.flush();
  expect(sent.join("")).not.toContain("t0ken");
  // The position in the file stays: the source map needs it.
  expect(sent.join("")).toContain("https://a.example/app.js:10:5");
});

test("noise is not sent", () => {
  const { reporter, sent } = setUp();
  const extension = new Error("oops");
  extension.stack = "Error: oops\n    at chrome-extension://abc/content.js:1:1";
  reporter.error("window", extension);
  reporter.error("window", "Script error.");
  reporter.error("promise", new DOMException("left the page", "AbortError"));
  reporter.flush();
  expect(sent).toEqual([]);
  // Our own code below a function that an extension has wrapped.
  const own = new Error("ours");
  own.stack =
    "Error: ours\n    at f (https://a.example/app.js:1:1)\n    at chrome-extension://abc/x.js:1:1";
  reporter.error("window", own);
  reporter.flush();
  expect(sent).toHaveLength(1);
});

test("items wait and go out together, and a failing transport harms nobody", () => {
  vi.useFakeTimers();
  const { reporter, reports } = setUp();
  reporter.error("window", new Error("one"));
  reporter.vital({ name: "LCP", value: 1200, rating: "good" });
  vi.advanceTimersByTime(4_999);
  expect(reports()).toHaveLength(0);
  vi.advanceTimersByTime(1);
  expect(reports()[0]?.items).toHaveLength(2);

  const broken = createBrowserReporter({
    release: "1.4.0",
    page: () => {
      throw new Error("no router yet");
    },
    send: () => {
      throw new Error("no network");
    },
  });
  broken.error("window", new Error("one"));
  expect(() => broken.flush()).not.toThrow();
  vi.useRealTimers();
});
