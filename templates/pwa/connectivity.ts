/**
 * Template: saving writes through the outbox and telling the page what is
 * sent and what is not. Place it at src/pwa/connectivity.ts. The offline
 * indicator reads it with useSyncExternalStore.
 *
 * The rules (references/pwa/offline-data.md):
 * - The page says whose data it shows (`showOwner`). A write is stored for
 *   that user, and only the writes of that user are counted and sent. Until
 *   the page has said it, `save()` refuses: a write without a known owner
 *   could go out under the next session.
 * - `save()` stores the write first and only then tries to send it. It
 *   rejects only when the write was not stored.
 * - The store exists before the database is open, so the page can render.
 *   `storage` says when this device cannot keep a write.
 * - Background Sync, where it exists (Chromium), lets the browser send the
 *   outbox later, also after the tab is closed. Everywhere else the page
 *   flushes on start, on the "online" event and when it becomes visible.
 *   Both paths may run; the outbox's Web Lock keeps them from overlapping.
 * - `navigator.onLine === true` only means a network interface is up. The
 *   truth is the result of a request, so `pending` counts what the server
 *   has not confirmed, whatever onLine says.
 *
 * Nothing to edit: the names live in outbox.ts (SUBJECT there).
 * Checked against idb 8.0.4, TypeScript 7.1.2, Vitest 5.1.2 on Node 26.15.1.
 */

import type { SessionUser } from "./outbox-session.ts";
import {
  countByState,
  dropForgotten,
  enqueue,
  flush,
  OUTBOX_SYNC_TAG,
  type OutboxDb,
  type OutboxEvents,
  type Owner,
  type OutboxRequest,
  type Send,
  sendWithFetch,
  type StopReason,
} from "./outbox.ts";

/**
 * Whether this device can keep a write: "blocked" while a tab with older code holds the
 * database, "failed" when it cannot be opened, "closed" when only a reload opens it again.
 */
export type StorageState = "ok" | "blocked" | "failed" | "closed";

export interface ConnectivityState {
  readonly storage: StorageState;
  /** The owner is known and the entries are counted. Before that nothing is said about them. */
  readonly known: boolean;
  /** The browser reports a network interface. Not proof that the server is reachable. */
  readonly online: boolean;
  /** Writes stored on this device and not yet confirmed by the server. */
  readonly pending: number;
  /** Writes the server refused; the user has to look at them. */
  readonly rejected: number;
  readonly sending: boolean;
  /** Why the last flush stopped early, or null. */
  readonly lastStop: StopReason | null;
}

export interface ConnectivityEnvironment {
  readonly isOnline: () => boolean;
  /** Calls back on "online", "offline" and on becoming visible; returns an unsubscribe. */
  readonly onChange: (callback: () => void) => () => void;
  /** The active registration, or undefined when there is none yet. */
  readonly registration: () => Promise<ServiceWorkerRegistration | undefined>;
}

export interface Connectivity {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getSnapshot: () => ConnectivityState;
  /** The outbox, for `listByState`, `discard` and `discardAllOf`. */
  readonly db: Promise<OutboxDb>;
  /** The user whose page this is, or null for nobody. Call it at the start and at every change. */
  readonly showOwner: (owner: Owner) => void;
  /** Rejects only when the write was not stored. */
  readonly save: (request: OutboxRequest) => Promise<void>;
  readonly sendNow: () => Promise<void>;
  readonly stop: () => void;
}

export function browserConnectivity(): ConnectivityEnvironment {
  return {
    isOnline: () => navigator.onLine,
    onChange: (callback) => {
      const visible = () => {
        if (document.visibilityState === "visible") callback();
      };
      window.addEventListener("online", callback);
      window.addEventListener("offline", callback);
      document.addEventListener("visibilitychange", visible);
      return () => {
        window.removeEventListener("online", callback);
        window.removeEventListener("offline", callback);
        document.removeEventListener("visibilitychange", visible);
      };
    },
    registration: async () =>
      "serviceWorker" in navigator ? navigator.serviceWorker.getRegistration() : undefined,
  };
}

export interface ConnectivityPorts {
  readonly sessionUser: SessionUser;
  readonly send?: Send;
}

export function createConnectivity(
  open: (events: OutboxEvents) => Promise<OutboxDb>,
  env: ConnectivityEnvironment,
  { sessionUser, send = sendWithFetch }: ConnectivityPorts,
): Connectivity {
  /** Undefined until the page has said whose it is. */
  let owner: Owner | undefined;
  let state: ConnectivityState = {
    storage: "ok",
    known: false,
    online: env.isOnline(),
    pending: 0,
    rejected: 0,
    sending: false,
    lastStop: null,
  };
  const listeners = new Set<() => void>();
  const set = (change: Partial<ConnectivityState>) => {
    state = { ...state, ...change };
    for (const listener of listeners) listener();
  };
  const opening = async () =>
    open({
      onBlocked: () => set({ storage: "blocked" }),
      onClosed: () => set({ storage: "closed" }),
    });
  const db = opening();
  db.then(
    () => set({ storage: "ok" }),
    () => set({ storage: "failed" }),
  );
  const recount = async () => {
    const counted = owner;
    if (counted === undefined) return;
    const counts = await countByState(await db, counted);
    // The page may show somebody else by now.
    if (counted === owner) set({ ...counts, known: true });
  };

  const sendOnce = async () => {
    set({ online: env.isOnline() });
    if (!state.online || owner === undefined) return;
    const sending = owner;
    set({ sending: true });
    try {
      const result = await flush(await db, { sessionUser, send, owner: sending });
      if (sending === owner) set({ lastStop: result.stoppedBy });
    } finally {
      await recount().finally(() => set({ sending: false }));
    }
  };

  // One round after the other: a write saved during a round goes out in the next one.
  let lastRound: Promise<unknown> = Promise.resolve();
  const sendNow = () => {
    const round = lastRound.then(sendOnce);
    lastRound = round.catch(() => {
      // The caller of this round gets the error. The next round must run all the same.
    });
    return round;
  };

  const askBrowserToSync = async () => {
    try {
      const registration = await env.registration();
      await registration?.sync?.register(OUTBOX_SYNC_TAG);
    } catch {
      // Refused without a permission or in some modes: the page path still runs.
    }
  };

  /** A round that nobody waits for. What it could not send stays, and the state says so. */
  const sendInBackground = () =>
    sendNow().catch(() => {
      // The storage failed under the round: `storage` tells the user.
    });

  const unsubscribe = env.onChange(() => void sendInBackground());

  const startWith = async (who: Owner) => {
    await dropForgotten(await db, who);
    await recount();
    await sendInBackground();
  };

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => state,
    db,
    showOwner: (next) => {
      if (next === owner) {
        // The same person has signed in again: what waited for that can go out.
        if (state.lastStop === "sign-in" || state.lastStop === "other-user")
          void sendInBackground();
        return;
      }
      owner = next;
      // Nothing of the last user stays on the screen while the new counts are read.
      set({ known: false, pending: 0, rejected: 0, lastStop: null });
      startWith(next).catch(() => {
        // Without the database nothing is counted; `storage` tells the user.
      });
    },
    save: async (request) => {
      if (owner === undefined) throw new Error("showOwner() was not called: whose write is this?");
      await enqueue(await db, owner, request);
      // Stored. An error from here on must not make a form offer to save it again.
      await recount().catch(() => {
        // The next round counts again.
      });
      await askBrowserToSync();
      await sendInBackground();
    },
    sendNow,
    stop: unsubscribe,
  };
}
