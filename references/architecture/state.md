# Where state lives, and who may cache it

Read this when a new value needs a home, when two places disagree about a
fact, or when a cache is proposed.

## Contents

- The rule
- The homes
- Choosing
- State in the memory of the server
- A cache is a decision
- Who invalidates
- The layers of caching, in the order to try them
- Mistakes

## The rule

**A fact has one home. Every other place holds a copy that knows where it came
from and when it ends.** Two homes agree on the first day and differ on the
day it matters, and then nobody can say which one is right.

## The homes

| Home | For | Lives until | Who sees it |
| --- | --- | --- | --- |
| The database | Every fact of the business | It is deleted | Everybody with the right |
| The session, stored in the database | Who this is, and since when | Sign-out or expiry | One user, on the server |
| The address | What a link, a reload and the back button must reproduce: filter, page, open record | The user navigates | Whoever has the link |
| The query cache | Copies of server facts in the browser, the private ones under the id of the user | It is stale or invalidated, or the user changes | One tab |
| A form | What the user types and has not sent | It is sent or left | One form |
| A component | Open, hovered, selected | It unmounts | One component |
| Storage of the browser | Choices of this device: theme, last used view; drafts that must survive a crash | The user clears it | One browser |

How React holds each of the last five is in
[../react/state.md](../react/state.md); the address is the subject of the topic
routing.

## Choosing

Ask in this order and stop at the first yes.

1. Would another user, another device or a report need it? The database.
2. Must a copied link show it? The address.
3. Is it a copy of something the server knows? The query cache, never
   `useState`.
4. Must it survive a reload on this device only? Browser storage, parsed with a
   schema when it is read back.
5. Otherwise the component, as low as possible.

A global store in the front end is not in the list. When the five homes are
used, what remains for it is rarely more than the theme. Add one when a value
is none of the above and many distant components change it, and record why.

## State in the memory of the server

A process can be restarted at any moment and may have a second copy tomorrow.
So the memory of the API holds nothing that would be missed: no sessions, no
counters that a rule depends on, no list of running jobs.

Allowed: things that can be computed again (a compiled template, a parsed
configuration), and connections. What looks harmless and is not:

- a rate limit in a `Map`: with two processes the limit doubles;
- a "running" flag that prevents a second import: it is lost with the crash
  that interrupted the import;
- an in-memory cache of permissions: a removed right works until the restart.

## A cache is a decision

A cache is a second place for a fact, so it needs an answer to each of these
before it is built:

1. **What is slow**, with the measurement. An index or a better query removes
   the need more often than not
   ([../database/performance.md](../database/performance.md)).
2. **How old may the answer be?** In seconds, in the words of the product:
   "a price may be a minute old, a balance may not".
3. **Who owns the key and the invalidation?** One module: the one that writes
   the fact.
4. **What is in the key?** Everything the answer depends on. A missing user or
   language shows one person the data of another.
5. **What happens when it is empty, and when it is gone?** The system must work
   without it, only slower. Many requests for one missing key at the same
   moment must lead to one computation.

No answer to 2 or 3: no cache.

## Who invalidates

The writer. The use case that changes the fact knows it changed.

- In the front end the mutation invalidates the keys of its slice
  (`useCreateSubject` in the template). A component that shows the list does
  nothing.
- On the server the same module that writes the row removes the entry, after
  the commit. Before the commit another request can put the old value back. A
  request that read before the commit can still do so after it, so the entry also
  gets a time limit.
- Another slice that caches facts it does not own cannot be told by everybody.
  It takes a time limit that the product accepts, or listens to an event of the
  owner.

A time limit alone is honest when its length answers question 2. It is not a
repair for an invalidation nobody understands.

## The layers of caching, in the order to try them

1. **Do less**: ask for fewer fields, page the list, add the index.
2. **The query cache** in the browser: it is there already. Set how long data
   stays fresh per kind of data ([../react/data-fetching.md](../react/data-fetching.md)).
3. **HTTP**: files with a hash in their name for ever, HTML checked each time,
   answers with personal data `private` or `no-store`.
4. **A table with the computed result**, written in the transaction that
   changes its source. It is durable and can be inspected.
5. **A separate cache server.** Last, because it is one more system to run and
   the first place where stale data cannot be explained.

The cache of a service worker is a decision of its own, in
[../pwa/caching.md](../pwa/caching.md).

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| Server data copied into a store "to have it everywhere" | The copy is stale after the first mutation | Read the query where it is needed |
| The filter in component state | The link shows another list | The address |
| A total stored beside its parts | They differ after the first partial failure | Compute it, or write both in one transaction |
| Personal answers without `private` | A shared cache serves them to others | The header is set once, by default, for `/api` |
| "Clear all caches" after each write | The cache has no effect and no owner | Keys named by the slice that owns the fact |
