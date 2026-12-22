/**
 * Template: the reporter in a real browser. The errors are thrown in a frame:
 * it has its own window, so the test runner does not take them for its own.
 *
 * Reading: references/observability/browser.md
 */
import { expect, onTestFinished, test, vi } from "vitest";

import { createBrowserReporter, listen, reportVitals } from "./browser-reporter.ts";
import { ClientReport, type ClientReportItem } from "./client-report.ts";

function setUp() {
  const items: ClientReportItem[] = [];
  const reporter = createBrowserReporter({
    release: "1.4.0",
    page: () => "/",
    send: (body) => void items.push(...ClientReport.parse(JSON.parse(body)).items),
  });
  return { items, reporter };
}

function openFrame(): Window {
  const frame = document.createElement("iframe");
  document.body.append(frame);
  onTestFinished(() => frame.remove());
  if (frame.contentWindow === null) throw new Error("the frame has no window");
  return frame.contentWindow;
}

function runIn(page: Window, code: string): void {
  const script = page.document.createElement("script");
  script.textContent = code;
  page.document.body.append(script);
}

test("an uncaught error and a promise nobody handles are reported", async () => {
  const { items, reporter } = setUp();
  const page = openFrame();
  const stop = listen(reporter, page);
  runIn(page, `setTimeout(() => { throw new TypeError("from a timer"); })`);
  runIn(page, `Promise.reject(new RangeError("nobody waits"))`);
  await vi.waitFor(() => {
    reporter.flush();
    expect(items).toHaveLength(2);
  });
  expect(items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ source: "window", name: "TypeError", message: "from a timer" }),
      expect.objectContaining({ source: "promise", name: "RangeError", message: "nobody waits" }),
    ]),
  );
  stop();
});

test("a page that becomes hidden sends what waits", () => {
  const { items, reporter } = setUp();
  const page = openFrame();
  listen(reporter, page);
  reporter.error("react", new Error("before the end"));
  expect(items).toHaveLength(0);
  Object.defineProperty(page.document, "visibilityState", { value: "hidden" });
  page.document.dispatchEvent(new Event("visibilitychange"));
  expect(items).toHaveLength(1);
});

test("the vitals arrive when the page is hidden", async () => {
  const { items, reporter } = setUp();
  // The library measures this document, and only a page that has painted something.
  document.body.append("Something to paint");
  await reportVitals(reporter);
  // An observer that starts later is served later: when this one has the paint, the library has it.
  await new Promise<void>((resolve) => {
    const observer = new PerformanceObserver(() => {
      observer.disconnect();
      resolve();
    });
    observer.observe({ type: "largest-contentful-paint", buffered: true });
  });
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
  await vi.waitFor(() => expect(items.map((item) => item.kind)).toContain("vital"));
});
