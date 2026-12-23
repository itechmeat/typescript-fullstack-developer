# Data that works offline

Read this when the app must read or change data without a connection. The
templates are `templates/pwa/outbox.ts` (the queue),
`templates/pwa/connectivity.ts` (saving and the state the page shows) and
`templates/pwa/OfflineIndicator.tsx`. Checked against idb 8.0.4,
fake-indexeddb 6.2.9, Vitest 5.1.2 on Node 26.15.1 and TypeScript 7.1.2 by
running the template tests; browser support from MDN browser-compat-data 8.1.14.

## Contents

- The offline-first shell
- IndexedDB through a small typed wrapper
- The outbox: queuing writes
- Whose write it is
- Sending: Background Sync and its fallback
- Conflicts
- Telling the user the truth
- Testing
- Mistakes agents make

## The offline-first shell

1. The app starts from the precached shell (see [caching.md](caching.md)),
   then renders from local data, then asks the network. A screen that
   waits for the network before it shows anything is not offline-first.
2. Decide per feature what works offline: reading recent items, drafting,
   queuing changes. Some things must not: payments, sign-in, anything the
   server must confirm before the user acts on it. Disable those offline
   with a reason in words.
3. Local data is a cache of the server's truth plus the user's pending
   changes. The server stays the authority; the local copy can be thrown
   away and rebuilt.

## IndexedDB through a small typed wrapper

1. Use `idb` (8.0.4): promises over IndexedDB, small, with typed
   schemas with `DBSchema`. Do not write raw `IDBRequest` code, and do not
   keep app data in `localStorage` (synchronous, strings only, no worker
   access).
2. Open with a version and an `upgrade` callback that creates stores and
   indexes. Raise the version for every schema change; `upgrade` gets
   `oldVersion` to migrate step by step.
3. A transaction closes when the code awaits anything that is not part of
   it. Never `await fetch()` inside a transaction: read in one
   transaction, call the network, write in a new one (the outbox does).
4. Key per-user data by the user id, or keep one database per user, and
   delete it at sign-out. The outbox is the exception ("Whose write it is").
5. `blocked` and `blocking` callbacks of `openDB`: a second tab with the
   old version blocks an upgrade. Close the database in `blocking` and ask
   the user to reload (`onClosed`). Never let the first render wait for the
   database: it can be blocked or refused, and the page stays blank.
6. IndexedDB exists in the worker too, so the worker can flush the outbox.

## The outbox: queuing writes

What `outbox.ts` does and why:

1. `enqueue` stores the write (method, URL, JSON body) with its owner and a new
   `crypto.randomUUID()` idempotency key before anything is sent. Closing
   the tab loses nothing.
2. `flush` sends pending entries in the order they were made, one at a
   time, each with `Idempotency-Key`. A server that stores the key with the
   result and answers a repeated key with the stored result does not create a
   second record after a lost response. Without that work on the server
   ([../architecture/async-work.md](../architecture/async-work.md)) the header
   does nothing.
3. Outcomes. The code is the one in the error body; the topic `hono` owns the
   list ([../hono/errors.md](../hono/errors.md)):

| Answer | Entry | Flush |
| --- | --- | --- |
| 2xx | Deleted | Goes on |
| Network error, no answer in 30 seconds, a redirect (fetch throws) | Kept, `attempts + 1` | Stops (`offline`) |
| 408, 429, 5xx | Kept, `attempts + 1` | Stops (`server`) |
| 401 | Kept | Stops (`sign-in`): data is never dropped because a session expired |
| 403 `other_user` | Kept | Stops (`other-user`): the session changed |
| 409 `idempotency_key_in_progress` | Kept, `attempts + 1` | Stops (`server`): the first attempt is still running |
| Any other 4xx (400, 403, 404, 409, 412, 422) | Marked `rejected` with its code, kept | Goes on |

4. Rejected entries are shown to the user and removed only when the user
   has dealt with them (`discard`). Silent loss of a write is the worst
   outcome of an offline app.
5. Only one flush runs at a time, in all tabs and the worker together:
   `navigator.locks.request` (Web Locks: Chrome 69, Firefox 96, Safari 15.4).
   The next caller waits and then sends what was stored in the meantime. So
   each request has a time limit: one that hangs would stop every tab.
6. Order matters when writes depend on each other (create, then edit).
   Stopping at the first retryable failure keeps the order; do not send
   later entries past a stuck one. A refused right is not stuck: it concerns one
   entry, and a queue that stops at it never sends the others.

## Whose write it is

The browser adds the cookie of the moment of sending. A write that one person
saved offline would go out as the next person who signs in. The rule belongs to
the topic `auth`
([../auth/pwa-and-shared-devices.md](../auth/pwa-and-shared-devices.md)); this
is how the outbox keeps it:

1. Every entry has an `owner`: the id of the user, or `null` when the
   application has no sign-in. The page says whose it is with
   `connectivity.showOwner(...)`. Before that `save()` rejects: a write without
   a known owner is not stored. With the session query of the topics `routing`
   and `auth` one place in `main.tsx` covers every way the user can change:

   ```ts
   queryClient.getQueryCache().subscribe(() => {
     const session = queryClient.getQueryData(sessionOptions.queryKey);
     if (session !== undefined) connectivity.showOwner(session.user?.id ?? null);
   });
   // Offline the session query has no data: start with the user that `claimUserData` noted.
   const lastOwner = localStorage.getItem("user-data-owner");
   if (lastOwner !== null) connectivity.showOwner(lastOwner);
   ```

2. `flush` asks `sessionUser` (`outbox-session.ts`) before each round, in the page
   and in the worker, and sends the entries of that user only. When the server
   cannot tell, nothing is sent.
3. `sendWithFetch` names the owner in `X-Expected-User`. The server compares it with
   the session and answers 403 `other_user` before it does anything.
4. Lists and counts are of one owner. There is no function that shows the entries
   of all.
5. Entries of another user stay for that user. `dropForgotten` deletes them
   30 days after they were made (`FORGOTTEN_AFTER_MS`, by the clock of the device: a
   wrong one can delete them earlier); entries of the user who is
   signed in never end by time. `discardAllOf` is for a sign-out after the
   user has agreed to lose them.
6. Without sign-in: `export const sessionUser = nobodySignsIn;` in
   `outbox-session.ts`. The owner is `null`, no header is sent and no made-up user is
   needed.
7. Entries of version 1 of the database, which had no owner, get `null`. In an
   application with sign-in they are never sent, because nobody can say whose they
   are; after 30 days they are gone. Before such an application ships version 2,
   let the old version send what waits, and count what is left.

## Sending: Background Sync and its fallback

1. Background Sync (`registration.sync.register(tag)`, `sync` event in the
   worker) lets the browser send the outbox when the connection returns,
   also after the tab is closed. Chromium only (Chrome 49); Firefox and
   Safari do not have it.
2. The worker's `sync` handler flushes the outbox and rejects while
   entries remain retryable, so the browser tries again later;
   `event.lastChance` is true on its last try.
3. The fallback runs everywhere: the page flushes when it knows its user, on the
   `online` event and when it becomes visible again. `connectivity.ts`
   does both; the Web Lock stops them from overlapping.
4. Periodic Background Sync is a different API, for refreshing content
   (see [capabilities.md](capabilities.md)). It does not send writes.
5. TypeScript 7.1.2's libs have no Background Sync types; the templates
   declare them in `pwa-dom.d.ts` and `sw-env.d.ts`.

## Conflicts

1. One rule per resource, written down before the code, chosen by the
   server:
   - **Last write wins** for fields one person owns (their settings).
   - **Version check** for shared records: the queued write carries the
     version it was based on (`If-Match` or a `version` field); the server
     answers 409 or 412 when the record has moved on; the entry becomes
     `rejected` and the user chooses.
   - **Merge** only where a merge is defined (sets, counters, append-only
     lists).
2. Ids for records created offline are made on the client
   (`crypto.randomUUID()`), so later queued edits can name them.
3. The client never decides a conflict silently by overwriting what the
   server has.

## Telling the user the truth

1. Say where the data is: "Saved on this device, not sent yet", "All
   changes saved", "2 changes were not accepted. Review them."
   `OfflineIndicator` shows these.
2. `navigator.onLine === false` means the browser has no network; `true` only means
   a network interface is up. Count what the server has not confirmed
   instead of trusting `onLine`.
3. Show when the app is ready for offline use (the update prompt's
   "works without a connection" message on first install).
4. Never show "Saved" for a write that is only in the outbox.
5. Put the status in a polite live region (an `<output>`, role `status`), in words,
   not in colour alone.

## Testing

1. The unit tests (Vitest, in Node) with `import "fake-indexeddb/auto"`
   run the outbox and the connectivity store against an in-memory
   IndexedDB (fake-indexeddb
   6.2.9 states 81.3 percent of the IndexedDB platform tests; Chrome
   99.6). Give each test its own database name and delete it afterwards.
2. Fake the network with a function: the templates take `send` and the
   environment as parameters, so each outcome above is one test.
3. In a browser: load the app, go offline (DevTools or the test
   runner's offline switch), make a change, reload, go online, and see
   the change arrive. See [testing-and-quality.md](testing-and-quality.md).

## Mistakes agents make

1. Caching API GET responses in the worker as "offline data".
2. Retrying a write without an idempotency key, creating duplicates.
3. Dropping a write the server refused, or the whole outbox at sign-out
   without asking whether unsent changes may be lost.
4. `await fetch()` inside an IndexedDB transaction.
5. Relying on Background Sync alone: no sending on Firefox and Safari.
6. Checking the user in the page and not in the worker. The worker sends when no
   page is open, with whatever cookie the browser has then.
7. Deciding by the status alone. 403 and 409 have two meanings each.
