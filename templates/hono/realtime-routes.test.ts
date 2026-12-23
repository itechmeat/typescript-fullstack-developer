/**
 * Template: tests of streams and WebSockets through a real Bun server.
 *
 * `app.request()` cannot upgrade a WebSocket (there is no Bun server behind
 * it), and a stream is better read from a real connection. So these tests
 * start the server on port 0 and 127.0.0.1 and stop it after each test.
 *
 * How to adapt: replace the SUBJECT cases with the events and messages of
 * the real routes; keep the shutdown case.
 *
 * Reading: references/hono/testing.md, references/hono/streaming-and-websockets.md
 */
import { afterEach, expect, test } from "bun:test";

import { websocket } from "@hono/bun";

import { realtimeRoutes } from "./realtime-routes.ts";
import { idleSecondsFor, startServer } from "./server.ts";

const config = {
  PORT: 0,
  HOST: "127.0.0.1",
  CORS_ORIGINS: ["https://app.example"],
  JWT_SECRET: "test-secret-test-secret-test-secret!",
  JWT_ISSUER: "test",
  JWT_AUDIENCE: "api",
  BODY_LIMIT: 1024,
  REQUEST_TIMEOUT_MS: 1000,
};

let running: ReturnType<typeof startServer> | undefined;
afterEach(async () => {
  await running?.stop(0);
  running = undefined;
});

const start = () => {
  running = startServer(config);
  return running.server;
};

/** The body reader of a streaming response; fails the test when there is no body. */
function readerOf(res: Response) {
  if (res.body === null) throw new Error(`no body, status ${res.status}`);
  return res.body.getReader();
}

/** Reads until the first blank line, the end of one event. */
async function readEvent(reader: {
  read(): Promise<{ done: boolean; value?: Uint8Array }>;
}): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  while (!text.includes("\n\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    text += decoder.decode(value, { stream: true });
  }
  return text;
}

// SUBJECT: the events and the messages -------------------------------------------

test("the clock streams events with an id, continuing from Last-Event-ID", async () => {
  const server = start();
  const res = await fetch(new URL("/live/clock", server.url), {
    headers: { "Last-Event-ID": "41" },
  });
  expect(res.headers.get("Content-Type")).toBe("text/event-stream");
  const reader = readerOf(res);
  const event = await readEvent(reader);
  expect(event).toContain("event: tick");
  expect(event).toContain("id: 42");
  await reader.cancel();
});

test("the echo socket answers and refuses an oversized message", async () => {
  const server = start();
  const ws = new WebSocket(new URL("/live/echo", server.url.href.replace(/^http/, "ws")));
  const replies: string[] = [];
  const closed = new Promise<number>((resolve) => {
    ws.addEventListener("close", (event) => resolve(event.code));
  });
  ws.addEventListener("message", (event) => replies.push(String(event.data)));
  await new Promise((resolve) => {
    ws.addEventListener("open", resolve);
  });
  ws.send("hi");
  while (replies.length === 0) await Bun.sleep(5);
  expect(replies).toEqual(["echo:hi"]);
  ws.send("x".repeat(5000));
  expect(await closed).toBe(1009);
});

// ---------------------------------------------------------------------------------

test("a quiet stream sends keep-alive comments between two events", async () => {
  const res = await realtimeRoutes({ tickMs: 60_000, heartbeatMs: 10 }).request("/clock");
  const reader = readerOf(res);
  expect(await readEvent(reader)).toContain("event: tick");
  expect(await readEvent(reader)).toBe(": keep-alive\n\n");
  await reader.cancel();
});

test("Bun waits longer for a silent handler than any budget of config.ts", () => {
  for (const budgetMs of [1, 10_000, 250_000])
    expect(idleSecondsFor(budgetMs) * 1000).toBeGreaterThan(budgetMs);
});

test("a request that outlives the grace period is cut", async () => {
  const { server, stop } = startServer(config);
  // A body that never ends: without the cut the budget would answer 504 after a second.
  const body = new ReadableStream({ start: (sent) => sent.enqueue(new Uint8Array(1)) });
  const outcome = fetch(new URL("/api/notes", server.url), { method: "POST", body }).then(
    (res) => `answered ${res.status}`,
    () => "cut",
  );
  while (server.pendingRequests === 0) await Bun.sleep(5);
  await stop(50);
  expect(await outcome).toBe("cut");
});

test("stopping closes an open socket, so the drain finishes in time", async () => {
  const { server, stop } = startServer(config);
  const ws = new WebSocket(new URL("/live/echo", server.url.href.replace(/^http/, "ws")));
  const closed = new Promise<number>((resolve) => {
    ws.addEventListener("close", (event) => resolve(event.code));
  });
  await new Promise((resolve) => {
    ws.addEventListener("open", resolve);
  });
  const started = performance.now();
  await stop(5000);
  expect(performance.now() - started).toBeLessThan(2500);
  expect(await closed).toBe(1001);
});

test("a socket that opens after the stop began is closed at once", async () => {
  // A connection that was kept alive can still upgrade between the signal and the end.
  const app = realtimeRoutes({ shutdown: AbortSignal.abort() });
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: app.fetch, websocket });
  try {
    const ws = new WebSocket(new URL("/echo", server.url.href.replace(/^http/, "ws")));
    const closed = new Promise<number>((resolve) => {
      ws.addEventListener("close", (event) => resolve(event.code));
    });
    expect(await Promise.race([closed, Bun.sleep(2000)])).toBe(1001);
  } finally {
    await server.stop(true);
  }
});

test("stopping ends open streams, so the drain finishes in time", async () => {
  const { server, stop } = startServer(config);
  const res = await fetch(new URL("/live/clock", server.url));
  const reader = readerOf(res);
  await readEvent(reader);
  const started = performance.now();
  await stop(5000);
  expect(performance.now() - started).toBeLessThan(2500);
});

test("a failing stream sends a code, never the text of the error", async () => {
  const shutdown = new AbortController().signal;
  Object.defineProperty(shutdown, "aborted", {
    get() {
      throw new Error("password of the database");
    },
  });
  const res = await realtimeRoutes({ shutdown }).request("/clock");
  expect(await res.text()).toBe('event: error\ndata: {"code":"stream_failed"}\n\n');
});
