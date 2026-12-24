# Transactions, isolation and concurrent writers

Read this when code writes more than one row that must change together,
when two requests may change the same record, or when a write fails with
a busy, serialization or deadlock error. Facts checked on drizzle-orm
0.45.4 with `bun:sqlite` (Bun 1.5.0, SQLite 3.54.1), libSQL 0.18.0 and
PGlite 0.6.4 (PostgreSQL 19.0); isolation levels and retries of Postgres
were read in the PostgreSQL 19 documentation.

## Contents

- The transaction model of each driver
- SQLite: BEGIN IMMEDIATE for every write transaction
- Postgres: isolation and its retries
- Lost updates and optimistic concurrency
- What belongs inside a transaction

## The transaction model of each driver

| Driver | Callback | Commit | Rollback |
| --- | --- | --- | --- |
| `drizzle-orm/bun-sqlite` | Synchronous | When the callback returns | When it throws |
| `drizzle-orm/libsql` | `async` | When the promise resolves | When it rejects (run) |
| `drizzle-orm/bun-sql`, `pglite` | `async` | When the promise resolves | When it rejects |

**The `bun:sqlite` driver is synchronous.** Drizzle runs the callback
inside `Database.transaction()` of Bun, which commits when the callback
returns. An `async` callback returns a promise at its first `await`, so
the transaction commits there, and an error after it rolls nothing back:
run, an insert followed by a throw left the row in the table. Inside the
callback:

1. Write no `async` and no `await`. `scripts/database/db-scan.ts` reports
   `.transaction(async` in a file that imports this driver.
2. End every builder in `.run()`, `.all()`, `.get()` or `.values()`. A
   builder that is not run sends nothing (run: an insert without `.run()`
   wrote no row, with no error).
3. A nested `tx.transaction(...)` is a savepoint; a throw inside it rolls
   back to the savepoint only.
4. The value the callback returns is the value of `db.transaction()`:
   return an outcome (`"saved"`, `"stale-version"`) and act on it after the
   commit.

On the asynchronous drivers, every query inside the callback goes through
`tx`, and every one is awaited before the callback returns. `db` is not
bound to the transaction: on a Postgres pool a query on `db` takes
another connection and sees nothing the transaction has not committed.

## SQLite: BEGIN IMMEDIATE for every write transaction

SQLite has one writer at a time. A transaction begins DEFERRED by default:
it takes the write lock only at its first write. In WAL mode, when it has
read first and another connection committed since, the upgrade to a write
fails with `SQLITE_BUSY_SNAPSHOT` at once; `busy_timeout` does not wait for
it (run: 0 ms with a timeout of 3000 ms).

1. **Start every transaction that writes with `{ behavior: "immediate" }`.**
   It takes the write lock at the start, so a second writer waits up to
   `busy_timeout` instead of failing in the middle of its work.
   `scripts/database/db-scan.ts` finds one that reads and writes in its own body,
   not one that does so through functions it calls.
2. Reads need no transaction unless several reads must see one snapshot.
3. Keep write transactions short: the lock blocks every other writer of
   the database, not of one table.
4. Isolation is serializable: one writer at a time, and a reader sees the
   snapshot of its start (WAL).

## Postgres: isolation and its retries

1. The default is READ COMMITTED (run: `default_transaction_isolation`):
   each statement sees what was committed when it started, so two
   statements of one transaction can see different data.
2. Choose per transaction: `db.transaction(fn, { isolationLevel:
   "serializable" })`; `accessMode: "read only"` and `deferrable` are the
   other options of the type.
3. Under REPEATABLE READ and SERIALIZABLE, a conflicting transaction fails
   with SQLSTATE `40001` (serialization failure). The documentation says
   the application must retry the whole transaction. A deadlock is
   `40P01`; retry it the same way. A conflict found at COMMIT has no `cause`:
   read the code as [postgres.md](postgres.md) says, or it is never retried.
4. A retry wrapper runs the whole callback again, a bounded number of
   times (three is common), with a short random delay. It retries only
   `40001` and `40P01`, never a constraint error.
5. A row lock for "read, decide, write" on one row:
   `tx.select().from(t).where(eq(t.id, id)).for("update")`. Prefer the
   version column below: it needs no lock and works on SQLite too.

## Lost updates and optimistic concurrency

Two requests load the same invoice, each changes it, each saves: the
second save overwrites the first without a trace. The default guard is a
version column:

```ts
const updated = tx.update(invoices)
  .set({ status, version: sql`${invoices.version} + 1`, updatedAt: now })
  .where(and(eq(invoices.id, id), eq(invoices.version, loadedVersion)))
  .returning({ id: invoices.id })
  .all();
// [] means: not found, or someone saved first. Look up which, return a refusal.
```

1. The version travels with the loaded copy (in the domain type, in the
   API as an `ETag` or a field) and comes back with the change.
2. A refusal (`stale-version`) is an expected outcome, returned as a value;
   the client reloads and decides. It is not an error and not retried
   blindly.
3. `templates/database/subject-repository.test.ts` (R3) proves it with two
   saves of the same copy.

## What belongs inside a transaction

1. **One use case, one transaction**: load, decide, save. The repository
   method that saves an aggregate owns the transaction; the domain never
   sees it.
2. **No network call inside.** An HTTP request, an email or a message to a
   queue inside a transaction holds locks for its duration, and is not
   undone by a rollback. Write the intent to a table in the same
   transaction (an outbox) and send it after the commit.
3. **No user wait inside.** A transaction never spans two requests.
4. A change of two aggregates in one transaction is a hint that the
   aggregate borders are wrong (the topic `methodology`); when both must
   change, keep the transaction and say so in the design.
