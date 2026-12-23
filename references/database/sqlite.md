# SQLite in production

Read this when an application stores its data in SQLite: opening the
database, its pragmas, concurrent writers, backups, limits, libSQL, and
when to move to a server database. Facts checked on Bun 1.5.0, whose
`bun:sqlite` carries SQLite 3.54.1, on drizzle-orm 0.45.4 and on
`@libsql/client` 0.18.0; behaviour of WAL, pragmas and ALTER TABLE was
read in the SQLite documentation. The client API of `bun:sqlite` itself
(binding, `strict`, statement caching, safe integers) is the topic
`bun`. The working example is `templates/database/db.ts`.

## Contents

- What a new connection has
- The pragmas a project sets
- WAL and its files
- One writer
- Backups and restore
- Limits and ALTER TABLE
- Types without STRICT
- libSQL
- When to move to a server database

## What a new connection has

Run on Bun 1.5.0, a new `Database("app.db")` has `journal_mode` delete,
`synchronous` 2 (FULL), `busy_timeout` 0 and `foreign_keys` 0. Only the
journal mode is stored in the file (WAL stays on after a reopen); every
other pragma is set again on each connection. Hence one module opens every
connection of the application, and nothing else calls `new Database` on
the file.

## The pragmas a project sets

| Pragma | Value | Why |
| --- | --- | --- |
| `journal_mode` | `WAL` | Readers do not block the writer and the writer does not block readers |
| `synchronous` | `NORMAL` | In WAL mode safe from corruption; a commit may be lost on power loss or an OS crash, never on an application crash (documentation) |
| `busy_timeout` | `5000` | A writer waits for the lock instead of failing at once with `SQLITE_BUSY` |
| `foreign_keys` | `ON` | Off by default: references are not checked |
| `optimize` | `0x10002` at open, plain before close | What the documentation recommends for long-lived connections; also after creating indexes |

1. Check the result of `PRAGMA journal_mode = WAL`: it returns the mode
   in effect, not the one asked for (`:memory:` stays `memory`, run). The
   template refuses to open a file that is not in WAL mode afterwards.
2. **The first change to WAL ignores `busy_timeout`.** Eight processes that
   started together on a file in the mode `delete` got `SQLITE_BUSY` in 75 of
   200 starts, with the timeout set before (run); one writer in a
   transaction is enough (`templates/database/db.test.ts`). Change the mode in the
   deploy step, before the processes start, or try again as `enterWal` of
   `templates/database/db.ts` does.
3. Keep `synchronous = FULL` where losing the last commits on a power loss
   is not acceptable (a ledger on a machine without a battery-backed
   disk); every commit then waits for the disk.
4. `scripts/database/db-scan.ts` warns when a project opens SQLite and
   sets none of `foreign_keys`, `busy_timeout` and `journal_mode`.

## WAL and its files

1. A WAL database is three files: `app.db`, `app.db-wal`, `app.db-shm`.
   The documentation: the WAL file is part of the database; separated from
   it, committed transactions can be lost or the file corrupted. Copy,
   move and delete the three together, or better, never copy a live
   database file at all (backups below).
2. **Every process must be on the same machine.** WAL does not work over a
   network filesystem. Two containers on two hosts sharing a volume is
   that case.
3. A checkpoint copies the WAL back into the database at about 1000 pages
   (about 4 MB). It can complete only when no reader still needs the WAL:
   with readers that never pause, the WAL grows without bound
   ("checkpoint starvation"). Long-running read transactions are the
   usual cause; end them.
4. **The SQLite version matters.** SQLite 3.7.0 to 3.51.2 has the
   "WAL-reset bug": rare corruption when two connections in WAL mode write
   or checkpoint at the same instant; fixed in 3.51.3 (documentation).
   Bun 1.5.0 ships 3.54.1. A driver that brings its own SQLite has its own
   version: `select sqlite_version()`.

## One writer

SQLite allows many readers and one writer at a time, for the whole
database.

1. Every write transaction starts with BEGIN IMMEDIATE
   ([transactions.md](transactions.md)); with the default DEFERRED, a
   transaction that read first fails with `SQLITE_BUSY_SNAPSHOT` and
   `busy_timeout` does not help.
2. Write transactions are short: no network calls, no user waits, large
   jobs in batches ([queries.md](queries.md), batch work).
3. Several processes on one machine may write; each waits its turn up to
   `busy_timeout`. One application process with one connection is
   simplest and avoids the waits.
4. A write that still fails with `SQLITE_BUSY` after the timeout is a
   sign that writes queue: measure before raising the timeout.

## Backups and restore

1. **`VACUUM INTO 'backup.db'`** writes a consistent, compacted copy while
   the application runs; it takes a parameter (`client.run("VACUUM INTO
   ?", [path])`, run). The target must not exist or must be empty. With
   `synchronous` NORMAL or FULL the copy is synced when the command ends
   (documentation). Every user may read the copy unless the empty target had
   mode 600 ([security.md](security.md)). The deploy step makes one before
   migrating.
2. Never copy `app.db` with the file system while it is open: the WAL
   holds committed data the copy misses.
3. `db.serialize()` returns the database as bytes, for small databases and
   tests.
4. A backup is proved by restoring it: open the copy read only, run
   `PRAGMA quick_check` (`ok`) and count the rows of a few tables. Do it on
   a schedule, not on the day it is needed.
5. Restore: stop the application, move `app.db`, `app.db-wal` and
   `app.db-shm` aside, put the backup in place as `app.db`, start.
6. Keep backups off the machine: a backup on the same disk dies with it.

## Limits and ALTER TABLE

1. Parameters per statement: 250000 in Bun 1.5.0's SQLite (run); the
   upstream default is 32766. Integers above 2^53 need `safeIntegers` (the
   topic `bun`). A text or blob is at most 1,000,000,000 bytes by default.
2. ALTER TABLE does RENAME TABLE, RENAME COLUMN, ADD COLUMN and DROP
   COLUMN. Since SQLite 3.53 it also does `ALTER COLUMN c SET NOT NULL`,
   `ALTER COLUMN c DROP NOT NULL`, `ADD CONSTRAINT name CHECK (...)` and
   `DROP CONSTRAINT name`; the first and the third are refused when a row
   breaks them (run on 3.54.1). ADD COLUMN may not add a PRIMARY KEY or UNIQUE, a default of
   `CURRENT_TIMESTAMP` or an expression, NOT NULL without a non-null
   default, or, with foreign keys on, a REFERENCES column with a non-NULL
   default (documentation).
3. A new foreign key or UNIQUE constraint and a type change are refused by
   ALTER TABLE (run) and need a rebuild, which needs foreign keys off
   ([migrations.md](migrations.md)).
4. **What the engine can do and what the generator writes are two things.**
   drizzle-kit 0.31.11 also writes a rebuild for a changed NOT NULL and a new
   CHECK (run). On a large table replace it by the statement above. Ask the
   engine that will run it for its version: `@libsql/client` 0.18.0 carries
   3.45.1, which refuses `ALTER COLUMN` (run).

## Types without STRICT

A column of an ordinary table has a type affinity, not a type: a text
value that does not look like a number is stored as text in an `integer`
column (documentation). STRICT tables (since SQLite 3.37) refuse that,
but drizzle-orm 0.45.4 has no option for them, and its snapshots do not
record one, so a rebuild generated later would drop a STRICT added by
hand. Instead:

1. Write through the builder, whose types keep the values right.
2. Where a column must hold one type whatever path writes it, add a CHECK:
   `typeof(amount_minor) = 'integer'`.

## libSQL

`@libsql/client` 0.18.0 opens a local file (`file:app.db`) under Bun, with
an asynchronous API, asynchronous transactions that roll back on a
rejection, and `foreign_keys` on by default. `journal_mode` was delete and
`busy_timeout` 0: set WAL once with the pragma, and the wait with
`createClient({ url, timeout: 5000 })`, because a pragma is missing on the
connection it opens beside a transaction (run). Its errors come wrapped in
`DrizzleQueryError` ([queries.md](queries.md)). Use it where a libSQL
server or replicas are wanted; for a local file the default stays
`bun:sqlite`, which needs no package.

## When to move to a server database

Stay on SQLite while one machine serves the application and writes fit
through one writer within the latency the specification allows. Move to
Postgres ([postgres.md](postgres.md)) when one of these is true, and say
which:

1. More than one machine must write, the host keeps no disk between deploys,
   or the application must survive the loss of its machine without a restore
   (WAL is one host).
2. Measured write waits (`SQLITE_BUSY`, the time spent waiting for the
   lock) exceed the budget after transactions were shortened and batched.
3. A requirement needs what SQLite does not have: row locks, roles per
   service, notifications between processes, point-in-time recovery from
   a provider.

"It might grow" is not one of them. A move is a project of its own: the
dialect of the schema, the migrations and every raw SQL statement change.
