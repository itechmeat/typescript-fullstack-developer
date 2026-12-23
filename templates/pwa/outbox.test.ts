/**
 * Template: the rules of outbox.ts against an in-memory IndexedDB. Place it
 * next to it. Needs the dev dependency fake-indexeddb. Run with
 * `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import "fake-indexeddb/auto";
import { deleteDB, openDB } from "idb";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { userOfSession } from "./outbox-session.ts";
import {
  countByState,
  discard,
  enqueue,
  flush,
  listByState,
  type OutboxDb,
  type OutboxEntry,
  discardAllOf,
  dropForgotten,
  openOutbox,
  type Owner,
  type Send,
  sendWithFetch,
} from "./outbox.ts";

let db: OutboxDb;
let name = "";
let counter = 0;

beforeEach(async () => {
  counter += 1;
  name = `outbox-test-${counter}`;
  db = await openOutbox({}, name);
});

afterEach(() => {
  db.close();
  indexedDB.deleteDatabase(name);
});

const write = (url: string) => ({ method: "POST" as const, url, body: JSON.stringify({ url }) });
const KIM = "kim";
const LEE = "lee";
/** A flush of the worker while `user` is signed in. */
const flushAs = (user: Owner, send: Send) => flush(db, { sessionUser: async () => user, send });
const reply = (status: number) => Promise.resolve(new Response(null, { status }));

test("entries are sent in the order they were made, then removed", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  await enqueue(db, KIM, write("/api/b"), 2);
  const seen: string[] = [];
  const result = await flushAs(KIM, (entry) => {
    seen.push(entry.url);
    return reply(201);
  });
  expect(seen).toEqual(["/api/a", "/api/b"]);
  expect(result).toEqual({ sent: 2, rejected: 0, remaining: 0, stoppedBy: null });
});

test("a network error stops the flush and keeps every entry", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  await enqueue(db, KIM, write("/api/b"), 2);
  const result = await flushAs(KIM, () => Promise.reject(new TypeError("Failed to fetch")));
  expect(result).toEqual({ sent: 0, rejected: 0, remaining: 2, stoppedBy: "offline" });
  const [first] = await listByState(db, KIM, "pending");
  expect(first?.attempts).toBe(1);
});

test("a retry keeps the same idempotency key", async () => {
  await enqueue(db, KIM, write("/api/a"), 1, "key-1");
  const keys: string[] = [];
  const send = (entry: OutboxEntry) => {
    keys.push(entry.idempotencyKey);
    return keys.length === 1 ? reply(503) : reply(201);
  };
  expect((await flushAs(KIM, send)).stoppedBy).toBe("server");
  expect((await flushAs(KIM, send)).sent).toBe(1);
  expect(keys).toEqual(["key-1", "key-1"]);
});

test.each([408, 429, 503])("%i is about the server: the entry waits", async (status) => {
  await enqueue(db, KIM, write("/api/a"), 1);
  const result = await flushAs(KIM, () => reply(status));
  expect(result).toEqual({ sent: 0, rejected: 0, remaining: 1, stoppedBy: "server" });
});

test("a conflict is kept as rejected, never dropped, and the rest is sent", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  await enqueue(db, KIM, write("/api/b"), 2);
  const result = await flushAs(KIM, (entry) => reply(entry.url === "/api/a" ? 409 : 201));
  expect(result).toEqual({ sent: 1, rejected: 1, remaining: 0, stoppedBy: null });
  const [rejected] = await listByState(db, KIM, "rejected");
  expect([rejected?.url, rejected?.lastStatus]).toEqual(["/api/a", 409]);
});

const refusal = (status: number, code: string) =>
  Promise.resolve(Response.json({ error: { code, message: "no" } }, { status }));

test.each([
  ["a refused right", 403, "forbidden"],
  ["a conflict of versions", 409, "version_conflict"],
])("%s is about one entry: it is rejected and the rest is sent", async (_, status, code) => {
  await enqueue(db, KIM, write("/api/a"), 1);
  await enqueue(db, KIM, write("/api/b"), 2);
  const send: Send = (entry) => (entry.url === "/api/a" ? refusal(status, code) : reply(201));
  expect(await flushAs(KIM, send)).toMatchObject({ sent: 1, rejected: 1, stoppedBy: null });
  expect(await listByState(db, KIM, "rejected")).toMatchObject([{ url: "/api/a", lastCode: code }]);
});

test("a key that is still running is tried again with the same key", async () => {
  await enqueue(db, KIM, write("/api/a"), 1, "key-1");
  const stopped = await flushAs(KIM, () => refusal(409, "idempotency_key_in_progress"));
  expect(stopped).toEqual({ sent: 0, rejected: 0, remaining: 1, stoppedBy: "server" });
  expect(await flushAs(KIM, () => reply(201))).toMatchObject({ sent: 1, remaining: 0 });
});

describe("a write goes out only as the user who made it", () => {
  test("under another session nothing is sent, and nothing is lost", async () => {
    await enqueue(db, KIM, write("/api/a"), 1);
    await enqueue(db, null, write("/api/b"), 2);
    const send = vi.fn<Send>(() => reply(201));
    for (const user of [LEE, "somebody"]) await flushAs(user, send);
    expect(send).not.toHaveBeenCalled();
    expect(await flushAs(KIM, send)).toMatchObject({ sent: 1 });
    // Without sign-in there is no owner to invent.
    expect(await flushAs(null, send)).toMatchObject({ sent: 1 });
    expect(send.mock.calls.map(([entry]) => entry.url)).toEqual(["/api/a", "/api/b"]);
  });

  test("when nobody can say who is signed in, nothing is sent", async () => {
    await enqueue(db, KIM, write("/api/a"), 1);
    const send = vi.fn<Send>(() => reply(201));
    const answers = [
      new Response(null, { status: 503 }),
      new Response("<!doctype html>"),
      Response.json({}),
    ];
    for (const answer of answers) {
      vi.stubGlobal("fetch", async () => answer);
      const result = await flush(db, { sessionUser: userOfSession, send });
      expect(result).toMatchObject({ remaining: 1, stoppedBy: "offline" });
    }
    vi.unstubAllGlobals();
    expect(send).not.toHaveBeenCalled();
  });

  test("a session that changes after the question is refused by the server, and it stops", async () => {
    await enqueue(db, KIM, write("/api/a"), 1, "key-1");
    await enqueue(db, KIM, write("/api/b"), 2);
    const expected: (string | null)[] = [];
    vi.stubGlobal("fetch", (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      expected.push(headers.get("X-Expected-User"), headers.get("Idempotency-Key"));
      // A sign-in page behind a redirect is no answer, and a server that hangs has an end.
      expect([init.redirect, init.signal instanceof AbortSignal]).toEqual(["error", true]);
      return refusal(403, "other_user");
    });
    expect(await flushAs(KIM, sendWithFetch)).toMatchObject({
      rejected: 0,
      remaining: 2,
      stoppedBy: "other-user",
    });
    expect(expected).toEqual([KIM, "key-1"]);
    vi.unstubAllGlobals();
  });

  test("in the end: discarded with consent, or forgotten when the user stays away", async () => {
    const day = 24 * 60 * 60 * 1000;
    await enqueue(db, KIM, write("/api/a"), 0);
    await enqueue(db, KIM, write("/api/b"), 5 * day);
    expect(await dropForgotten(db, KIM, 99 * day)).toBe(0);
    expect(await dropForgotten(db, LEE, 31 * day)).toBe(1);
    expect(await discardAllOf(db, LEE)).toBe(0);
    expect(await discardAllOf(db, KIM)).toBe(1);
  });

  test("entries of the version without owners are never sent under a session", async () => {
    const old = `${name}-old`;
    const before = await openDB(old, 1, {
      upgrade: (created) =>
        created
          .createObjectStore("outbox", { keyPath: "id", autoIncrement: true })
          .createIndex("byState", "state"),
    });
    await before.add("outbox", { ...write("/api/a"), idempotencyKey: "k", state: "pending" });
    before.close();
    const upgraded = await openOutbox({}, old);
    const send = vi.fn<Send>(() => reply(201));
    await flush(upgraded, { sessionUser: async () => KIM, send });
    expect(send).not.toHaveBeenCalled();
    await flush(upgraded, { sessionUser: async () => null, send });
    expect(send).toHaveBeenCalledTimes(1);
    upgraded.close();
    await deleteDB(old);
  });
});

test("an expired session stops the flush and keeps the data", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  const result = await flushAs(KIM, () => reply(401));
  expect(result.stoppedBy).toBe("sign-in");
  expect(await countByState(db, KIM)).toEqual({ pending: 1, rejected: 0 });
});

test("an empty outbox sends nothing and reports nothing left", async () => {
  let calls = 0;
  const result = await flushAs(KIM, () => {
    calls += 1;
    return reply(201);
  });
  expect([calls, result.remaining, result.stoppedBy]).toEqual([0, 0, null]);
});

test("a second flush waits for the first and sends what was stored in between", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  const other = await openOutbox({}, name);
  const seen: string[] = [];
  const first = flushAs(KIM, async (entry) => {
    seen.push(entry.url);
    // Another tab stores a write after this run has read its list.
    if (entry.url === "/api/a") await enqueue(other, KIM, write("/api/b"), 2);
    return reply(201);
  });
  const second = flush(other, {
    sessionUser: async () => KIM,
    send: (entry) => {
      seen.push(entry.url);
      return reply(201);
    },
  });
  expect((await first).sent).toBe(1);
  expect(await second).toMatchObject({ sent: 1, remaining: 0, stoppedBy: null });
  expect(seen).toEqual(["/api/a", "/api/b"]);
  other.close();
});

test("what the user discards during a run is not sent and does not come back", async () => {
  await enqueue(db, KIM, write("/api/a"), 1);
  await enqueue(db, KIM, write("/api/b"), 2);
  const send = vi.fn<Send>(async (entry) => {
    await discardAllOf(db, KIM);
    await discard(db, entry.id);
    return reply(422);
  });
  await flushAs(KIM, send);
  expect(send).toHaveBeenCalledTimes(1);
  expect(await countByState(db, KIM)).toEqual({ pending: 0, rejected: 0 });
});

test("a write that no request can carry is refused before it is stored", async () => {
  await expect(enqueue(db, KIM, write("http://["))).rejects.toThrow(TypeError);
  await expect(enqueue(db, "\u017Dofie", write("/api/a"))).rejects.toThrow(TypeError);
  expect(await db.count("outbox")).toBe(0);
});

test("a tab with older code is told that its connection is closed", async () => {
  const onClosed = vi.fn();
  const old = await openOutbox({ onClosed }, `${name}-closed`);
  const newer = await openDB(`${name}-closed`, 99);
  expect(onClosed).toHaveBeenCalledTimes(1);
  await expect(enqueue(old, KIM, write("/api/a"))).rejects.toThrow();
  newer.close();
});
