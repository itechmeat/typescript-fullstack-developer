/**
 * Template: the rules of connectivity.ts with an in-memory IndexedDB and a
 * fake environment. Place it next to it. Run with `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import "fake-indexeddb/auto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { FakeRegistration, FakeSyncManager } from "../test/pwa-fakes.ts";
import { createConnectivity, type ConnectivityEnvironment } from "./connectivity.ts";
import { OUTBOX_SYNC_TAG, type OutboxDb, openOutbox } from "./outbox.ts";

let db: OutboxDb;
let name = "";
let counter = 0;

beforeEach(async () => {
  counter += 1;
  name = `connectivity-test-${counter}`;
  db = await openOutbox(name);
});

afterEach(() => {
  db.close();
  indexedDB.deleteDatabase(name);
});

function environment(online: boolean, withSync: boolean) {
  const sync = new FakeSyncManager();
  const tags = sync.tags;
  let fire: (() => void) | undefined;
  const registration = withSync ? new FakeRegistration({ sync }) : undefined;
  const env: ConnectivityEnvironment & { online: boolean } = {
    online,
    isOnline: () => env.online,
    onChange: (callback) => {
      fire = callback;
      return () => undefined;
    },
    registration: async () => registration,
  };
  return { env, tags, change: () => fire?.() };
}

const write = { method: "POST" as const, url: "/api/subjects", body: "{}" };
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("offline: the write is stored, counted as pending, and handed to Background Sync", async () => {
  const { env, tags } = environment(false, true);
  let sent = 0;
  const c = createConnectivity(db, env, {
    sessionUser: async () => "u1",
    send: async () => {
      sent += 1;
      return new Response(null, { status: 201 });
    },
  });
  c.showOwner("u1");
  await c.save(write);
  expect(c.getSnapshot().pending).toBe(1);
  expect(tags).toEqual([OUTBOX_SYNC_TAG]);
  expect(sent).toBe(0);
});

test("without Background Sync the page sends when the network returns", async () => {
  const { env, change } = environment(false, false);
  const c = createConnectivity(db, env, {
    sessionUser: async () => "u1",
    send: async () => new Response(null, { status: 201 }),
  });
  c.showOwner("u1");
  await c.save(write);
  expect(c.getSnapshot().pending).toBe(1);
  env.online = true;
  change();
  await settle();
  await c.sendNow();
  expect(c.getSnapshot()).toMatchObject({ online: true, pending: 0, rejected: 0, lastStop: null });
});

test("a refused write is reported, not hidden", async () => {
  const { env } = environment(true, false);
  const c = createConnectivity(db, env, {
    sessionUser: async () => "u1",
    send: async () => new Response(null, { status: 422 }),
  });
  c.showOwner("u1");
  await c.save(write);
  expect(c.getSnapshot()).toMatchObject({ pending: 0, rejected: 1 });
});

test("the page of the next user shows and sends nothing of the last one", async () => {
  const { env } = environment(false, false);
  const sent: (string | null)[] = [];
  const c = createConnectivity(db, env, {
    sessionUser: async () => "u2",
    send: async (entry) => {
      sent.push(entry.owner);
      return new Response(null, { status: 201 });
    },
  });
  await expect(c.save(write)).rejects.toThrow("whose write is this");
  c.showOwner("u1");
  await c.save(write);
  expect(c.getSnapshot().pending).toBe(1);

  c.showOwner("u2");
  expect(c.getSnapshot().pending).toBe(0);
  env.online = true;
  await c.save(write);
  expect(sent).toEqual(["u2"]);
  expect(c.getSnapshot()).toMatchObject({ pending: 0, lastStop: null });

  // Still there for the one who made it, who is asked to sign in.
  c.showOwner("u1");
  await vi.waitFor(() =>
    expect(c.getSnapshot()).toMatchObject({ pending: 1, lastStop: "other-user", sending: false }),
  );
});
