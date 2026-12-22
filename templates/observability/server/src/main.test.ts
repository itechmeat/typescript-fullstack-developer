/**
 * Template: the process as the platform sees it. Starts the real program,
 * reads its standard output, and lets it stop and crash.
 *
 * A collector in this file receives what the program exports, so the test
 * proves the whole way: the settings, the SDK, the headers and the shutdown.
 *
 * Reading: references/observability/testing.md
 */
import { afterAll, beforeAll, expect, test } from "bun:test";

import * as z from "zod";

const Attribute = z.object({ key: z.string(), value: z.record(z.string(), z.unknown()) });
const Span = z.object({
  traceId: z.string(),
  spanId: z.string(),
  parentSpanId: z.string().optional(),
  name: z.string(),
  attributes: z.array(Attribute).default([]),
});
type Span = z.output<typeof Span>;
const Traces = z.object({
  resourceSpans: z.array(z.object({ scopeSpans: z.array(z.object({ spans: z.array(Span) })) })),
});
const Metrics = z.object({
  resourceMetrics: z.array(
    z.object({
      scopeMetrics: z.array(z.object({ metrics: z.array(z.object({ name: z.string() })) })),
    }),
  ),
});

const spans: Span[] = [];
const metricNames: string[] = [];
const seenByTranslator: (string | null)[] = [];

const collector = Bun.serve({
  port: 0,
  routes: {
    "/v1/traces": async (request) => {
      const { resourceSpans } = Traces.parse(await request.json());
      spans.push(...resourceSpans.flatMap((r) => r.scopeSpans.flatMap((s) => s.spans)));
      return Response.json({});
    },
    "/v1/metrics": async (request) => {
      const { resourceMetrics } = Metrics.parse(await request.json());
      const all = resourceMetrics.flatMap((r) => r.scopeMetrics.flatMap((s) => s.metrics));
      metricNames.push(...all.map((metric) => metric.name));
      return Response.json({});
    },
    "/translate": (request) => {
      seenByTranslator.push(request.headers.get("traceparent"));
      return new Response("bonjour");
    },
  },
});

const parseLines = (text: string): Record<string, unknown>[] =>
  text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => z.record(z.string(), z.unknown()).parse(JSON.parse(line)));

let lines: Record<string, unknown>[] = [];
let exitCode: number | null = null;

beforeAll(async () => {
  const child = Bun.spawn(["bun", `${import.meta.dir}/main.ts`], {
    env: {
      ...process.env,
      PORT: "0",
      RELEASE: "1.4.0",
      OTEL_EXPORTER_OTLP_ENDPOINT: collector.url.origin,
      TRANSLATOR_URL: new URL("/translate", collector.url).href,
    },
    stdout: "pipe",
    stderr: "inherit",
  });
  let output = "";
  const reading = (async () => {
    for await (const chunk of child.stdout.pipeThrough(new TextDecoderStream())) output += chunk;
  })();
  while (!output.includes("\n") && child.exitCode === null) await Bun.sleep(10);
  const base = `http://127.0.0.1:${String(parseLines(output)[0]?.["port"])}`;
  await fetch(`${base}/api/notes/1/translation?token=s3cr3t`, {
    headers: { traceparent: "00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01" },
  });
  child.kill("SIGTERM");
  exitCode = await child.exited;
  await reading;
  lines = parseLines(output);
});

afterAll(() => collector.stop(true));

test("standard output holds nothing but JSON lines, from the start to the clean end", () => {
  expect(lines.map((line) => line["event"])).toEqual([
    "process.started",
    "http.request",
    "process.stopped",
  ]);
  expect(lines.every((line) => line["release"] === "1.4.0")).toBe(true);
  expect(exitCode).toBe(0);
});

test("one trace joins the request, the query, the outgoing call and the event", () => {
  const byName = (name: string): Span | undefined => spans.find((span) => span.name === name);
  const server = byName("GET /api/notes/:id/translation");
  const query = byName("SELECT notes");
  const outgoing = byName("POST");
  expect(server).toBeDefined();
  expect([query?.parentSpanId, outgoing?.parentSpanId]).toEqual([server?.spanId, server?.spanId]);
  expect(seenByTranslator).toEqual([`00-${outgoing?.traceId}-${outgoing?.spanId}-01`]);
  expect(lines[1]).toMatchObject({ trace_id: server?.traceId, dbCount: 1, httpCount: 1 });
});

test("a stranger cannot choose the trace, and no span holds the query string", () => {
  expect(spans.map((span) => span.traceId)).not.toContain("0af7651916cd43dd8448eb211c80319c");
  expect(JSON.stringify(spans)).not.toContain("s3cr3t");
});

test("the duration of requests is exported, also when the process lived for a second", () => {
  expect(metricNames).toContain("http.server.request.duration");
});

test.each([
  ["a thrown error", "setTimeout(() => { throw new TypeError('late') })", "uncaughtException"],
  ["a promise nobody handles", "void Promise.reject(new TypeError('late'))", "unhandledRejection"],
])("%s ends the process with one fatal line", async (_, code, reason) => {
  const program = `
    import { consoleReporter } from "${import.meta.dir}/error-reporter.ts";
    import { createLogger } from "${import.meta.dir}/logger.ts";
    import { exitOnUnhandledErrors } from "${import.meta.dir}/process-errors.ts";
    const log = createLogger({ service: "s", release: "1", environment: "test" });
    exitOnUnhandledErrors(log, consoleReporter(log));
    ${code};
    setInterval(() => {}, 1000);`;
  const child = Bun.spawn(["bun", "-e", program], { stdout: "pipe", stderr: "pipe" });
  const [output, errors] = await Promise.all([child.stdout.text(), child.stderr.text()]);
  expect(await child.exited).toBe(1);
  expect(errors).toBe("");
  const [crash, ...rest] = parseLines(output);
  expect(crash).toMatchObject({ level: "fatal", event: "process.crash", reason });
  expect(crash?.["err"]).toMatchObject({ type: "TypeError", message: "late" });
  expect(rest.map((line) => line["event"])).toEqual(["error.reported"]);
});
