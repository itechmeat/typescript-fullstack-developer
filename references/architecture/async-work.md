# Work inside the request and after it

Read this when a request is slow, when an effect must not be lost, when
something can be sent twice, or when a queue is proposed. The SQL was run on
Bun 1.5.0 with `bun:sqlite`.

## Contents

- The default
- When work leaves the request
- The job table
- The outbox
- Doing it twice must be harmless
- Idempotency keys on requests
- Retries end
- When a queue server is worth it
- Mistakes

## The default

Do the work in the request and answer with the result. It is the only form in
which the user learns the outcome at once, errors reach somebody, and there is
nothing to watch. Leave it for a reason from the next section, not for style.

## When work leaves the request

| Reason | Example |
| --- | --- |
| It takes longer than a user or a proxy waits | An export, an import, a video |
| It must happen although an outside system is down now | A mail after a purchase |
| The first commit must not depend on it | Telling another slice |
| It must run at a time, not on a request | A reminder, a cleanup |

Leaving means that the promise is written down before the answer is sent. A
function that is started without `await` is not a job: it dies with the
process, and nobody knows that it was there.

The API then answers 202 with an address where the state of the work can be
read. "Accepted" without a way to ask is a lost message to the user.

## The job table

The default queue is a table in the database that the system already has. The
job is written in the transaction that caused it, is backed up with the data,
and can be read with a query when something is stuck.

```sql
CREATE TABLE jobs (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  payload TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  attempts INTEGER NOT NULL DEFAULT 0,
  run_at INTEGER NOT NULL,
  lease_until INTEGER,
  done_at INTEGER,
  failed_at INTEGER
) STRICT;
```

`STRICT` holds in SQL written by hand. Drizzle has no option for it and a
later rebuild drops it: [../database/sqlite.md](../database/sqlite.md),
"Types without STRICT".

A worker claims one job in one statement:

```sql
UPDATE jobs SET attempts = attempts + 1, lease_until = $lease
WHERE id = (
  SELECT id FROM jobs
  WHERE done_at IS NULL AND failed_at IS NULL AND run_at <= $now
    AND (lease_until IS NULL OR lease_until <= $now)
  ORDER BY run_at, id LIMIT 1
)
RETURNING id, kind, payload, attempts;
```

- The **lease** is what survives a crash: a job whose worker died is claimed
  again when the time is over. A plain `status = 'running'` stays for ever.
- So a job **can run twice**: a worker that was only slow comes back. Nothing
  removes this; the work must allow it (below).
- `dedupe_key` is the name of the promise, for example `welcome-mail:<user>`.
  Writing it a second time does nothing (`ON CONFLICT DO NOTHING`).

This form is for SQLite, which has one writer. On Postgres two workers need
`FOR UPDATE SKIP LOCKED` in the inner `SELECT`. Claims, leases and
crashes are a protocol between actors: the topic `formal-verification` says how
to check yours, and
[../observability/background-work.md](../observability/background-work.md) how
to see a job that never ran.

## The outbox

A use case that changes the database and tells the outside has two effects and
no transaction over both. Send first, and a rollback leaves a mail about
nothing. Send after the commit, and a crash between them loses the mail.

Write the message as a job in the same transaction as the change, and let the
worker send it. What the transaction gives is this: **the order to send exists
exactly when the change was committed.** That the message arrives needs more, and
each part is yours to provide:

- a worker runs, and somebody hears when it does not;
- the retries last longer than an outage of the receiver, and a job that has used
  them up is run again by a person ("Retries end");
- the receiver accepts the message.

So promise "it will be sent, or it is on the list of failed jobs", never "it was
delivered". Three things follow:

1. The receiver may get it twice, never "exactly once".
2. Order is kept only if it is asked for: messages about one aggregate carry
   its version, and the receiver ignores an older one.
3. The payload is a message with a schema and a version, like any contract
   ([../zod/shared-and-stored.md](../zod/shared-and-stored.md)).

## Doing it twice must be harmless

In the order to prefer:

1. **Set, do not add.** "Status is archived" can be repeated; "count + 1"
   cannot.
2. **Let the database refuse**: a unique constraint on the natural key.
3. **Remember what was done**: the key of the message in a table, written in the
   transaction of its effect.
4. **Pass the key on** to an outside system that supports one. Without that
   there is a window in which a mail or a payment happens twice. Say so in the
   design instead of hiding it.

## Idempotency keys on requests

A client that got no answer does not know whether the write happened. For a
write that must not happen twice (a payment, an order), the client creates a key
before the first try and sends it with every try in `Idempotency-Key`.

The server stores the key, a digest of the body and its answer, in the
transaction of the effect:

| Case | Answer |
| --- | --- |
| New key | Do it, store the answer |
| Same key, same body, done | The stored answer |
| Same key, another body | 422: the client has a defect |
| Same key, still running | 409 `idempotency_key_in_progress`: try later with the same key |
| Key required and missing | 400 |

The 409 needs a claim of the key that others can see: commit it first, with a lease as
in the job table. Without it the second request waits for the first at the unique key,
and then gets the stored answer.

A 409 is also the answer to a conflict of versions, and the client must not
repeat that one. So the code in the body decides, not the status; the codes
belong to the topic `hono` ([../hono/errors.md](../hono/errors.md)). These
statuses are those of the Internet-Draft for the header, which is not a
standard yet (read, not run). Scope the key to the user, and delete it after the
longest time a client retries. A `PUT` of a whole value, or a `POST` with an id
chosen by the client, needs no such table.

## Retries end

1. **Retry only what can get better**: no connection, 429, 502, 503, 504. A 400
   is the same tomorrow.
2. **A limit**, five for example, then `failed_at` and a report. A job without a
   limit is a loop that hides a defect.
3. **Wait longer each time, with a random part**, so that a thousand clients do
   not come back in the same second.
4. **One layer retries.** Three tries in the client, in the API and in the worker
   are twenty-seven calls to a system that is already down.
5. **Every outside call has a time limit** shorter than that of its caller.
6. Failed jobs have an owner and a way to run them again. A list that nobody
   reads is deletion with extra steps.

## When a queue server is worth it

When the table is measured to be the limit, when consumers are not your code, or
when many services need the same stream. Until then it is a second store that
can disagree with the first, and it brings the outbox problem with it: the
message and the row are again in two systems.

Two steps come before it:

1. **The own table lacks features** (priorities, schedules, limits per queue) and the
   database is Postgres: `pg-boss` keeps the jobs in the same database. **The same
   database is not the same transaction**: after a rollback the job of a plain
   `boss.send` was still there. Hand it the transaction (run with 12.43.0, Bun 1.5.0 and
   PostgreSQL 19):

   ```ts
   await sql.begin(async (tx) => {
     await tx`insert into orders ${tx(order)}`;
     await boss.send("order-mail", { orderId: order.id }, { db: fromBunSql(tx) });
   });
   ```
2. **One process has many steps over days** (charge, ship, remind after a week) and
   must go on at the step where it stopped: durable execution. DBOS is a library that
   keeps the steps in Postgres; Temporal is a server of its own, and its SDK supports
   Node.js, not Bun (both read, not run). For two or three steps a state column and a
   job per step are enough.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| `void sendMail()` in a handler | Lost on restart, an unhandled rejection on failure | A job row |
| An HTTP call inside a transaction | Locks are held as long as the other side is slow | Commit, then send from the outbox |
| `setInterval` in the API for a nightly task | It runs once per process, or not at all | A job with `run_at` and a `dedupe_key` per day |
| An event for something the caller needs now | A result that arrives after the answer | A function call through a port |
| Events as the way all slices talk | Nobody can read what a use case does | Calls by default, events for reactions |
