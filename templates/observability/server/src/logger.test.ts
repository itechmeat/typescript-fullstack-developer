/**
 * Template: tests of the logger. The law says that no caller can break or
 * forge a line; the cases pin the shape that the platform reads.
 *
 * Reading: references/observability/logging.md, references/observability/testing.md
 */
import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";
import * as z from "zod";

import { createLogger, type Log, type LogLevel, memoryLog } from "./logger.ts";

const identity = { service: "notes-api", release: "1.4.0", environment: "test" };

function capture(level: LogLevel = "info"): { readonly log: Log; readonly written: string[] } {
  const written: string[] = [];
  const log = createLogger({
    ...identity,
    level,
    correlation: () => ({ trace_id: "t1" }),
    destination: { write: (line) => void written.push(line) },
  });
  return { log, written };
}

const parse = (line: string | undefined): Record<string, unknown> =>
  z.record(z.string(), z.unknown()).parse(JSON.parse(line ?? "null"));

test("law: whatever the fields are, one call writes one line that names its real origin", async () => {
  await fc.assert(
    fc.property(fc.dictionary(fc.string(), fc.anything()), fc.string(), (fields, event) => {
      const { log, written } = capture();
      // The types refuse most of these. A cast or a JavaScript caller does not.
      Reflect.apply(log.child({ requestId: "r1" }).info, undefined, [event, fields]);
      expect(written).toHaveLength(1);
      expect(written[0]?.trimEnd()).not.toContain("\n");
      expect(parse(written[0])).toMatchObject({
        ...identity,
        level: "info",
        requestId: "r1",
        trace_id: "t1",
      });
    }),
  );
});

describe("a line", () => {
  test("has the level as a word, the time in ISO 8601, the event and the fields", () => {
    const { log, written } = capture();
    log.info("note.created", { noteId: "n1", at: new Date(0) });
    const line = parse(written[0]);
    expect(line).toMatchObject({ level: "info", event: "note.created", noteId: "n1" });
    expect(line["at"]).toBe("1970-01-01T00:00:00.000Z");
    expect(line["time"]).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
  });

  test("holds a thrown value under err, with its causes", () => {
    const { log, written } = capture();
    log.error("job.run", {}, new Error("outer", { cause: new TypeError("inner") }));
    log.error("job.run", {}, "a string was thrown");
    expect(parse(written[0])["err"]).toMatchObject({
      type: "Error",
      message: "outer",
      causes: [{ type: "TypeError", message: "inner" }],
    });
    expect(parse(written[1])["err"]).toBe("a string was thrown");
  });

  test("loses the secrets of an event name that was built from values", () => {
    const { log, written } = capture();
    log.info("sent to ann@example.com with Bearer abcdefghijkl");
    expect(parse(written[0])["event"]).toBe("sent to [email] with Bearer [redacted]");
  });

  test("moves a field with a reserved name aside", () => {
    const { log, written } = capture();
    log.info("note.created", { level: "fatal", event: "forged", time: "never" });
    expect(parse(written[0])).toMatchObject({
      level: "info",
      event: "note.created",
      field_level: "fatal",
      field_event: "forged",
    });
  });

  test("keeps the bound id when a caller passes another one", () => {
    const { log, written } = capture();
    log.child({ requestId: "r1" }).info("note.created", { requestId: "forged" });
    expect(parse(written[0])).toMatchObject({ requestId: "r1" });
  });

  test("below the level is not written", () => {
    const { log, written } = capture("warn");
    log.info("quiet");
    log.warn("loud");
    expect(written.map((line) => parse(line)["event"])).toEqual(["loud"]);
  });
});

test("the types refuse what must not be logged", () => {
  const { log } = memoryLog();
  const request = new Request("https://example.com/");
  // @ts-expect-error a whole request holds cookies and tokens
  log.info("bad", { request });
  // @ts-expect-error a function has nothing to print
  log.info("bad", { callback: () => {} });
  // @ts-expect-error fields are an object, not a sentence
  log.info("bad", "note 5 created");
  expect(request.url).toBe("https://example.com/");
});
