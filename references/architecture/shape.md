# The shape of the system

Read this when a new system starts, when somebody proposes a service, or
when a part of the system hurts the others.

## Contents

- The default and why
- What modular means here
- What justifies a second deployable
- What does not
- A second process is not a second service
- When to split: the order of steps
- Rendering: where the front end runs
- Mistakes

## The default and why

One API that is deployed as one process, one front end that runs in the
browser, one database. Inside the API the first folder is the slice.

1. **A call inside a process does not fail halfway.** Between services every
   call can be slow, lost or done twice, and each one needs a time limit, a
   retry rule and an answer to "what if the other side did it".
2. **One transaction.** A use case that touches two tables commits or does
   not. Across services that becomes a protocol.
3. **Borders are cheap to move while they are folders.** The first borders
   are guesses. A wrong folder is an afternoon, a wrong service is a project.
4. **One place to look.** One log, one release, one version of the types.

The front end is a separate build because the browser is a separate machine.
That border is real, so it gets a contract ([contract.md](contract.md)).

## What modular means here

A monolith without inner borders is the thing people fear when they ask for
services. Modular means that all of these hold. Programs check 1 and
3 ([fitness-checks.md](fitness-checks.md)); 2 is held by review, 4 by review or a
lint rule of the project:

1. each slice has a door, and nobody reaches past it;
2. each table is written by one slice;
3. the edges between slices are declared and have no ring;
4. the domain of a slice imports no framework.

A slice that meets these can become a service later without a rewrite. One
that does not would not survive the split either: the calls through the back
door would only become network calls.

## What justifies a second deployable

A fact from this list, written down with a number or an incident:

| Force | Looks like |
| --- | --- |
| Another way to fail | A memory leak in image processing takes the login down with it |
| Another scale | One endpoint needs ten times the processors of all others |
| Another rhythm of release, held by another team | Two teams wait for each other's release more than once a month |
| Another runtime | A library exists only for another language |
| Another right of access | A part must not be able to read the main database |

One is enough. No row says "it is getting big": size is answered by slices,
and by packages when the build gets slow.

## What does not

- "It will need to scale." Two copies of one process behind a balancer scale
  the whole. Measure first which part is the limit.
- "Clean separation." A door and a check give that without a network.
- "Each service can use its own technology." That is a cost: every tool is
  learned, updated and watched once per service.
- "Agents work better in small repositories." They work better in small
  slices with declared edges. Several repositories hide the callers of what
  they change.

## A second process is not a second service

Slow work that must not hurt requests goes to a worker: another entry point
of the same package, with the same code, the same database and the same
release.

```
apps/api/src/main.ts      serves requests
apps/api/src/worker.ts    takes jobs from the table
apps/api/src/compose.ts   builds both from the same slices
```

This buys the separate failure and the separate scale and pays none of the
price of a contract between two releases. Try it before a service.
[async-work.md](async-work.md) says when work leaves the request.

## When to split: the order of steps

1. Write the record: the force, the measured fact, what gets worse.
2. Make the slice a slice first: its door is the only way in, its tables are
   written and read by nobody else. This step is most of the work, and it is
   worth having even if the split is then cancelled.
3. Replace the direct calls of others by a port with an adapter that still
   calls the door in process.
4. Give the contract of that port its own package, with versions as in
   [contract.md](contract.md).
5. Write the second adapter that goes over the network, with a time limit
   and a rule for each failure. Switch by configuration, for a part of the
   traffic first.
6. Move the data last. Until then the new process owns its tables in the
   same database.
7. Remove the old adapter. A split with both ways alive is worse than either.

## Rendering: where the front end runs

The default is a front end that renders in the browser and talks to the API.
It is static files: nothing to scale, nothing that fails at night, and the
same contract serves a mobile client later.

Render on a server when the page must be read by something that runs no
script, or when the first view of an anonymous visitor decides the business
and a measurement shows the difference. For public pages that change rarely,
write HTML at build time before running a rendering server. The mechanics are
in [../vite/ssr.md](../vite/ssr.md).

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| Services from the first day | Every change crosses a border that was a guess | One process with checked slices |
| Two services on the same tables | A monolith with a network in the middle: they must be released together | One owner per table, or one service |
| A gateway, a bus and a registry "for later" | Three systems to run, none used | Add each with the first fact that needs it |
| Splitting by layer (a data service, a logic service) | Every feature changes every service | Split by slice |
