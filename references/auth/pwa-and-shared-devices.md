# Installed apps and shared devices

Read this when the application stores anything in the browser: a service
worker, IndexedDB, a queue of writes, a push subscription. The question is
always the same: what does the next person at this device see? The
templates named here were run in Chromium. How a service worker caches is
the subject of the topic `pwa`.

## Contents

- What outlives a session
- Never cache the answers for a user
- One place that deletes
- Sign-out in the right order
- The way out nobody clicks
- Offline
- Push
- What the browser can delete for you
- Tests

## What outlives a session

| Where | What | Who deletes it |
| --- | --- | --- |
| The query cache | Answers of the API, in memory | `queryClient.clear()` |
| Cache API of the service worker | Whatever a route of the worker stored | `caches.delete(name)` |
| HTTP cache | Answers without `no-store` | Nobody: do not let it in |
| IndexedDB | Drafts, offline copies, the queue of writes | The module that owns it |
| `localStorage` | Settings, ids | The module that owns it |
| Push subscription | Messages for the last user | `unsubscribe()` and the row on the server |
| Other tabs | Everything above, on the screen | A `BroadcastChannel` |

## Never cache the answers for a user

1. `requireSession` and `/api/session` send `Cache-Control: no-store`.
   Without it a shared cache can give the answer for one user to another.
2. The Cache API ignores that header and stores by address, not by user:
   `/api/documents` of the first user is `/api/documents` of the second.
   So the worker has no route for `/api/` at all. This includes strategies
   that ask the network first: offline they serve the last answer to
   whoever is there.
3. `/api/` is excluded from the navigation fallback. Otherwise the callback
   of a provider or a link from a mail opens the shell of the application
   instead of the server.
4. An offline copy of a user's records lives in IndexedDB, with the user id
   in the name of the database or in the key.

## One place that deletes

`user-data.ts` holds a list of deletions. The module that stores something
registers how it goes away:

```ts
onClearUserData(() => drafts.clear());
onClearUserData(() => caches.delete("user-images"));
```

A list in the sign-out button would be forgotten with the next feature. In
a review ask of each new store: where is its `onClearUserData`?

The queue of writes is the one exception: it is not registered there. Its
entries carry their owner, are invisible to everybody else and wait for that
user (below).

All deletions run, also when one fails, and the failure is reported: "it is
gone" must not be claimed when it is not. `signOut` hands it to `reportError` of the
window and goes on: the session has ended, so a page that says "you are still signed in"
would be wrong. The owner stays noted, and the next other user deletes again.

## Sign-out in the right order

1. **Send what waits.** Writes in the queue belong to this user. If they
   cannot be sent, say how many there are and let the user choose: keep them
   on this device until the next sign-in, or lose them
   (`discardAllOf(await connectivity.db, user.id)` of the topic `pwa`, after step 3).
2. **End the push subscription**, while the session can still prove whose
   it is.
3. **End the session on the server.** Without the answer that it has ended,
   stop and say what is known: "you are still signed in", or "you may still
   be signed in" when no answer came ([sessions.md](sessions.md)).
4. **Delete on the device:** query cache, registered deletions.
5. **Tell the other tabs.** They delete the same and leave the page.
6. Show the sign-in page.

Deleting before the server has answered loses the drafts of a user who then
stays signed in. The templates do steps 3 to 6; steps 1 and 2 belong to the
project that has a queue or push messages.

## The way out nobody clicks

A session also ends by time, or it is revoked. Nobody runs the sign-out,
and the drafts are still there when another person signs in.
`claimUserData` stores the id of the owner. When the next session has
another id it deletes everything before anything is shown.

What is on the screen goes in the same way. `sessionOptions` compares each
new answer with the last one. Another user, or nobody, removes the private
answers from the query cache before the new session is visible, tells the
other tabs, and `onIdentityChange` runs the guards again. So the change is
seen when this tab signs in, when the session has expired, and when another
tab did either (run, one test for each).

The same user finds the drafts again. So an expired session does not delete:
it would throw away the work of somebody who was offline for a week.

## Offline

1. Offline nobody can be authenticated. The application shows what the
   device holds, to whoever holds the device. Decide which records may be
   stored at all; for health or money the answer can be none.
2. Do not store "signed in until ..." and treat it as a permission.
3. **A queued write goes out only as the user who made it.** The browser
   adds the cookie of the moment of sending, and that can be the cookie of
   somebody else. So three parts hold the rule:
   - each entry stores its owner;
   - each sender, the page and the service worker, asks the server who is
     signed in and sends the entries of that user only;
   - each request names the owner in `X-Expected-User`, and `requireSession`
     answers 403 `other_user` before anything else runs when the session
     belongs to another user. This closes the moment between the question
     and the request, and it holds for a sender that forgets the first two.
4. The header proves nothing and gives no right. It can only make the server
   refuse.
5. A queued write that gets 401 waits for the sign-in. One that gets 403 for a
   missing right, or 404, is shown to the user and not repeated, and the next
   entries are sent. `other_user` stops the queue and keeps the entry.
6. **In the end:** entries of a user who does not come back are deleted after
   30 days by the clock of the device, when another user opens the application. Until then they are on the
   device, and somebody with its developer tools can read them. Where that is not
   acceptable, delete them at the change of the user and say so when a write is
   saved offline.

The code of the queue is in the topic `pwa`
([../pwa/offline-data.md](../pwa/offline-data.md)). An application without
sign-in stores no owner and sends no header.

## Push

A subscription belongs to the browser, not to a user. Store it with the
user id, move it when another user signs in there, delete it at sign-out.
The text of a message appears on a locked screen: say that something is
there, not what.

## What the browser can delete for you

`Clear-Site-Data: "storage"` on the answer of the sign-out deletes the
storage of the origin; the topic `pwa` says how far to trust it. Do not send
`"cookies"`: it deletes the cookies of the whole registrable domain with all
subdomains (read, MDN), so signing out of one application signs the user out
of the others.

It does not replace the registered deletions. It also deletes the queue, with the
unsent writes of every user of this browser (checked): do not send it in an
application that keeps a queue.

## Tests

1. `user-data.browser.test.tsx`: the same user keeps the data, the next one
   finds none; a deletion that fails does not stop the others.
2. `session.browser.test.tsx`: a sign-out empties the cache and the stores
   here and in another tab; one without the answer "ended" deletes nothing;
   each way of changing the user leaves no private answer.
3. In a project with a worker: sign in as one user, load, sign out, go
   offline, and look at `caches` and IndexedDB. Nothing of the user is
   there.
