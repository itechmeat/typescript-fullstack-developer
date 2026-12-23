/**
 * Template: an outbox of writes made offline, in IndexedDB through `idb`.
 * Place it at src/pwa/outbox.ts. It runs in the page and in the service
 * worker (no DOM), so both can flush it.
 *
 * The rules it keeps (references/pwa/offline-data.md):
 * - A write is stored before it is sent, so closing the tab loses nothing.
 * - Entries are sent in the order they were made, one at a time.
 * - Every entry carries one Idempotency-Key for all its attempts: a retry
 *   after a lost response must not create a second record on the server.
 * - Every entry has an owner: the user who made it, or null when nobody was
 *   signed in. It is sent only while the server says that this user is
 *   signed in, and it names the owner in `X-Expected-User`, so that the
 *   server can refuse it when the session has changed in between.
 * - A network error, no answer in time, a redirect, 408, 429 or 5xx stops
 *   the flush and keeps the entry for later. A route for the outbox answers
 *   itself: behind a redirect a sign-in page would answer 200. So do 401 (a sign-in is needed), 403 with the code
 *   `other_user`, and 409 with the code `idempotency_key_in_progress` (the
 *   first attempt is still running).
 * - Any other 4xx (a refused right, a conflict, a validation error) marks
 *   the entry "rejected" and the flush goes on. It is never dropped
 *   silently: the user sees it and decides.
 * - Entries of another owner are not counted, not listed and not sent. They
 *   wait for that user. `dropForgotten` deletes them after a time: they are
 *   private data on a device that somebody else uses now. The age is measured
 *   with the clock of the device: a wrong clock can delete them earlier.
 * - No network call inside an IndexedDB transaction: a transaction closes
 *   when the code awaits anything else.
 *
 * How to adapt: edit the SUBJECT block.
 * Checked against idb 8.0.4, fake-indexeddb 6.2.9, TypeScript 7.1.2,
 * Vitest 5.1.2 on Node 26.15.1.
 */

import { type DBSchema, type IDBPDatabase, openDB } from "idb";

import type { SessionUser } from "./outbox-session.ts";
import { property } from "./push-message.ts";

// SUBJECT: names -------------------------------------------------------------

export const OUTBOX_DB_NAME = "subject-outbox";
/** The Background Sync tag the service worker listens for. */
export const OUTBOX_SYNC_TAG = "outbox-flush";
/** How long the entries of a user who does not come back stay on this device. */
const FORGOTTEN_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
/** How long one request may take. Without a limit one that hangs stops the outbox in every tab. */
const REQUEST_LIMIT_MS = 30_000;

// ----------------------------------------------------------------------------

/** The header that the topic `auth` compares with the session. */
const EXPECTED_USER_HEADER = "x-expected-user";
/** Codes of the error body. The topic `hono` owns the list. */
const OTHER_USER = "other_user";
const KEY_IN_PROGRESS = "idempotency_key_in_progress";

/** The id of a user, or null when nobody was signed in. */
export type Owner = string | null;
export type OutboxMethod = "POST" | "PUT" | "PATCH" | "DELETE";
export type OutboxState = "pending" | "rejected";

export interface OutboxRequest {
  readonly method: OutboxMethod;
  /** Same-origin path, such as /api/subjects. */
  readonly url: string;
  /** JSON text, or null for no body. */
  readonly body: string | null;
}

export interface OutboxEntry extends OutboxRequest {
  readonly id: number;
  readonly owner: Owner;
  readonly idempotencyKey: string;
  readonly createdAt: number;
  readonly attempts: number;
  readonly state: OutboxState;
  /** The HTTP status of the last answer, or null when none came. */
  readonly lastStatus: number | null;
  /** The code of the last error body: why it was refused. */
  readonly lastCode: string | null;
}

type StoredEntry = Omit<OutboxEntry, "id"> & { readonly id?: number };

interface OutboxSchema extends DBSchema {
  outbox: { key: number; value: StoredEntry; indexes: { byState: OutboxState } };
}

export type OutboxDb = IDBPDatabase<OutboxSchema>;

export interface OutboxEvents {
  /** A tab with older code holds the database: opening waits until that tab is closed. */
  readonly onBlocked?: () => void;
  /** The connection is gone, for newer code in another tab or by the browser: reload to write. */
  readonly onClosed?: () => void;
}

export function openOutbox(
  { onBlocked, onClosed }: OutboxEvents = {},
  name: string = OUTBOX_DB_NAME,
): Promise<OutboxDb> {
  return openDB<OutboxSchema>(name, 2, {
    upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        const store = db.createObjectStore("outbox", { keyPath: "id", autoIncrement: true });
        store.createIndex("byState", "state");
        return;
      }
      // Version 1 did not store whose an entry is. Nobody can tell now, so it has no owner:
      // it is still sent in an app without sign-in, and never under a session.
      const disown = async () => {
        for await (const cursor of tx.objectStore("outbox"))
          await cursor.update({ ...cursor.value, owner: null, lastCode: null });
      };
      disown().catch(() => {
        // A failure here aborts the upgrade, and openOutbox rejects with it.
      });
    },
    // Another tab with newer code waits for this connection to close.
    blocking: (_current, _blocked, event) => {
      if (event.target instanceof IDBDatabase) event.target.close();
      onClosed?.();
    },
    blocked: () => onBlocked?.(),
    terminated: () => onClosed?.(),
  });
}

/**
 * Stores a write for sending. Returns its id. Rejects a write that no request could
 * carry (a URL that does not parse, an owner that is no header value, such as one with
 * letters outside Latin-1): it would stay first and stop every later one.
 */
export async function enqueue(
  db: OutboxDb,
  owner: Owner,
  request: OutboxRequest,
  now: number = Date.now(),
  idempotencyKey: string = crypto.randomUUID(),
): Promise<number> {
  if (!URL.canParse(request.url, "https://app.invalid"))
    throw new TypeError(`not a URL: ${request.url}`);
  if (owner !== null) new Headers().set(EXPECTED_USER_HEADER, owner);
  const entry: StoredEntry = {
    ...request,
    owner,
    idempotencyKey,
    createdAt: now,
    attempts: 0,
    state: "pending",
    lastStatus: null,
    lastCode: null,
  };
  return db.add("outbox", entry);
}

export async function countByState(
  db: OutboxDb,
  owner: Owner,
): Promise<Record<OutboxState, number>> {
  const entries = await db.getAll("outbox");
  const count = (state: OutboxState) =>
    entries.filter((entry) => entry.owner === owner && entry.state === state).length;
  return { pending: count("pending"), rejected: count("rejected") };
}

/** The entries of one owner. There is no way to list those of all. */
export async function listByState(
  db: OutboxDb,
  owner: Owner,
  state: OutboxState,
): Promise<OutboxEntry[]> {
  const entries = await db.getAllFromIndex("outbox", "byState", state);
  return entries
    .filter((entry): entry is OutboxEntry => entry.id !== undefined && entry.owner === owner)
    .toSorted((a, b) => a.id - b.id);
}

/** Removes an entry the user has dealt with (for example a rejected one). */
export function discard(db: OutboxDb, id: number): Promise<void> {
  return db.delete("outbox", id);
}

async function deleteWhere(
  db: OutboxDb,
  matches: (entry: StoredEntry) => boolean,
): Promise<number> {
  const tx = db.transaction("outbox", "readwrite");
  let deleted = 0;
  for await (const cursor of tx.store) {
    if (!matches(cursor.value)) continue;
    await cursor.delete();
    deleted += 1;
  }
  await tx.done;
  return deleted;
}

/** For a sign-out, after the user has agreed to lose what was not sent. */
export const discardAllOf = (db: OutboxDb, owner: Owner): Promise<number> =>
  deleteWhere(db, (entry) => entry.owner === owner);

/** Deletes old entries of everybody but `owner`. Entries of `owner` never end by time. */
export const dropForgotten = (db: OutboxDb, owner: Owner, now = Date.now()): Promise<number> =>
  deleteWhere(db, (entry) => entry.owner !== owner && now - entry.createdAt > FORGOTTEN_AFTER_MS);

export type Send = (entry: OutboxEntry) => Promise<Response>;

/** Sends an entry with fetch, carrying its idempotency key and its owner. */
export const sendWithFetch: Send = (entry) =>
  fetch(entry.url, {
    method: entry.method,
    headers: {
      "content-type": "application/json",
      "idempotency-key": entry.idempotencyKey,
      ...(entry.owner === null ? {} : { [EXPECTED_USER_HEADER]: entry.owner }),
    },
    body: entry.body,
    credentials: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_LIMIT_MS),
  });

export type StopReason = "offline" | "server" | "sign-in" | "other-user";

export interface FlushResult {
  readonly sent: number;
  readonly rejected: number;
  readonly remaining: number;
  /** Why the flush stopped early, or null when the outbox was emptied. */
  readonly stoppedBy: StopReason | null;
}

const RETRY_LATER = new Set([408, 429]);

/** The code of the error body of the API, or null when the body is something else. */
async function codeOf(response: Response): Promise<string | null> {
  const body: unknown = await response.json().catch(() => {
    // Not JSON, such as the page of a proxy: the answer has no code, and its status decides.
    return null;
  });
  const code = property(property(body, "error"), "code");
  return typeof code === "string" ? code : null;
}

/** Why the flush must stop at this answer, or null when the answer is about this entry only. */
function stopAt(status: number, code: string | null): StopReason | null {
  if (status >= 500 || RETRY_LATER.has(status)) return "server";
  if (status === 409 && code === KEY_IN_PROGRESS) return "server";
  if (status === 401) return "sign-in";
  return status === 403 && code === OTHER_USER ? "other-user" : null;
}

/** Changes an entry that is still there: the user may have discarded it during its request. */
async function update(
  db: OutboxDb,
  entry: OutboxEntry,
  change: Partial<StoredEntry>,
): Promise<void> {
  const tx = db.transaction("outbox", "readwrite");
  if ((await tx.store.get(entry.id)) !== undefined) await tx.store.put({ ...entry, ...change });
  await tx.done;
}

export interface FlushOptions {
  readonly sessionUser: SessionUser;
  readonly send?: Send;
  /** Whose entries the page shows. The worker leaves it out: then it is whoever is signed in. */
  readonly owner?: Owner;
}

async function flushNow(
  db: OutboxDb,
  { sessionUser, send = sendWithFetch, ...asked }: FlushOptions,
): Promise<FlushResult> {
  let sent = 0;
  let rejected = 0;
  const end = async (owner: Owner, stoppedBy: StopReason | null): Promise<FlushResult> => {
    const { pending } = await countByState(db, owner);
    return { sent, rejected, remaining: pending, stoppedBy: pending === 0 ? null : stoppedBy };
  };

  let signedIn: Owner;
  try {
    signedIn = await sessionUser();
  } catch {
    // Nobody knows whose cookie the browser would add, so nothing is sent. The worker, which
    // names no owner, hears of any pending entry: a "nothing left" would end its retries.
    if (asked.owner !== undefined) return end(asked.owner, "offline");
    const remaining = await db.countFromIndex("outbox", "byState", "pending");
    return { sent, rejected, remaining, stoppedBy: remaining === 0 ? null : "offline" };
  }
  const { owner = signedIn } = asked;
  if (owner !== signedIn) return end(owner, signedIn === null ? "sign-in" : "other-user");

  for (const entry of await listByState(db, owner, "pending")) {
    // The list is from the start of the round. What the user has discarded since is not sent.
    if ((await db.get("outbox", entry.id)) === undefined) continue;
    let response: Response;
    try {
      response = await send(entry);
    } catch {
      // No answer, whatever the reason: the entry keeps its key and is sent again.
      await update(db, entry, { attempts: entry.attempts + 1, lastStatus: null, lastCode: null });
      return end(owner, "offline");
    }
    if (response.ok) {
      await discard(db, entry.id);
      sent += 1;
      continue;
    }
    const { status } = response;
    const code = await codeOf(response);
    const stop = stopAt(status, code);
    await update(db, entry, {
      attempts: entry.attempts + 1,
      lastStatus: status,
      lastCode: code,
      state: stop === null ? "rejected" : "pending",
    });
    if (stop !== null) return end(owner, stop);
    rejected += 1;
  }
  return end(owner, null);
}

/**
 * Sends the pending entries of the signed-in user in order. The page and the
 * service worker may both call it, in any number of tabs: a Web Lock lets one
 * run at a time, and the next one waits, so it also sends what was stored
 * during the run before it.
 */
export async function flush(db: OutboxDb, options: FlushOptions): Promise<FlushResult> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  if (locks === undefined) return flushNow(db, options);
  return locks.request("outbox-flush", () => flushNow(db, options));
}
