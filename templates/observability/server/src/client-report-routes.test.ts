/**
 * Template: the public route for reports takes what the contract allows and
 * nothing more.
 *
 * Reading: references/observability/browser.md
 */
import { expect, test } from "bun:test";

import { Hono } from "hono";
import { requestId } from "hono/request-id";

import { clientReportRoutes, type ClientReportDeps } from "./client-report-routes.ts";
import type { ClientReport } from "./client-report.ts";
import { onError } from "./errors.ts";
import { memoryLog } from "./logger.ts";
import { requestEvent, type RequestEventEnv } from "./request-event.ts";

const report = {
  release: "1.4.0",
  load: "0123456789abcdef0123456789abcdef",
  items: [
    {
      kind: "error",
      source: "promise",
      name: "TypeError",
      message: "x is null",
      page: "/notes/$id",
    },
    { kind: "vital", name: "INP", value: 312, rating: "needs-improvement", page: "/notes/$id" },
  ],
} satisfies ClientReport;

function setUp(deps: Partial<ClientReportDeps> = {}) {
  const { log, lines } = memoryLog();
  const reporter = { report: () => {}, flush: async () => {} };
  const app = new Hono<RequestEventEnv>()
    .use(requestId())
    .use(requestEvent({ log, reporter }))
    .route(
      "/reports",
      clientReportRoutes({ clientOf: (c) => c.req.header("x-test-client") ?? "a", ...deps }),
    );
  app.onError(onError);
  const send = async (body: unknown, headers: Record<string, string> = {}): Promise<number> => {
    const response = await app.request("/reports", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return response.status;
  };
  return { send, browserLines: () => lines.filter((line) => line.event.startsWith("browser.")) };
}

test("an error becomes a warning and a vital an information, with the release of the page", async () => {
  const { send, browserLines } = setUp();
  expect(await send(report)).toBe(204);
  expect(browserLines()).toMatchObject([
    {
      level: "warn",
      event: "browser.error",
      fields: { errorType: "TypeError", clientRelease: "1.4.0", page: "/notes/$id" },
    },
    { level: "info", event: "browser.vital", fields: { name: "INP", value: 312 } },
  ]);
});

const [item] = report.items;
test.each([
  ["an unknown field", { ...report, userName: "Ann" }],
  ["an address with a query", { ...report, items: [{ ...item, page: "/reset?token=1" }] }],
  ["a message without end", { ...report, items: [{ ...item, message: "x".repeat(501) }] }],
  ["too many items", { ...report, items: Array.from({ length: 21 }, () => item) }],
  ["no items", { ...report, items: [] }],
])("%s is refused and leaves no browser line", async (_, body) => {
  const { send, browserLines } = setUp();
  expect(await send(body)).toBe(400);
  expect(browserLines()).toEqual([]);
});

test("a large body and a request of another site are refused", async () => {
  const { send } = setUp();
  expect(await send({ ...report, padding: "x".repeat(70_000) })).toBe(413);
  expect(await send(report, { "Sec-Fetch-Site": "cross-site" })).toBe(403);
});

test("one client cannot use up the log or the limit of the others, and neither can many", async () => {
  let time = 0;
  const { send, browserLines } = setUp({ perClient: 2, inTotal: 4, now: () => time });
  const from = (client: string) => send(report, { "X-Test-Client": client });
  expect([await from("a"), await from("a"), await from("a")]).toEqual([204, 204, 429]);
  expect([await from("b"), await from("c"), await from("d")]).toEqual([204, 204, 429]);
  const limited = browserLines().filter((line) => line.event === "browser.reports_limited");
  expect(limited).toHaveLength(1);
  time = 60_000;
  expect(await from("a")).toBe(204);
});
