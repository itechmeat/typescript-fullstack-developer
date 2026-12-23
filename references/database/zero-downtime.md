# Changes without downtime: expand and contract, backfills, locks

Read this when a schema change would break the code that is running while
it is deployed: a rename, a type change, a new NOT NULL, a split or merge
of columns or tables, a new constraint on a large table. Lock levels of
Postgres were read in the PostgreSQL 19 documentation (ALTER TABLE,
CREATE INDEX, explicit locking); what PGlite could run was run, and the
locks of a validation were run on a PostgreSQL 18.6 server. The worked example is the migration set in `templates/database/drizzle/`.

## Contents

- Why a change takes several releases
- A plain rename on Postgres: a trigger, two deploys
- Expand and contract, step by step
- Backfills
- Postgres: locks taken by common changes
- SQLite: rebuilds and the one writer
- The example in the templates

## Why a change takes several releases

During a deploy, old and new code run against one database: the old
version until it stops, the new one from its start, and both during a
rolling deploy. A rollback brings the old code back against the new
schema. So every schema state must work with two versions of the code:
the one before and the one after.

A rename in one step breaks that: the old code asks for the old name the
moment the migration ran. The fix is never "deploy faster"; it is to
split the change so that each step is additive or removes only what no
running code uses.

## A plain rename on Postgres: a trigger, two deploys

When only the name changes, the type stays and the table is small enough to be
updated in one statement, let the database keep both columns equal. The
application then moves to the new name in one deploy:

1. One migration, before the release: add the new column; create a `BEFORE INSERT
   OR UPDATE ... FOR EACH ROW` trigger that copies whichever column was written to
   the other one; fill the new column from the old one; set NOT NULL. The trigger
   comes before the fill, so no write in between is lost.
2. The code of that release reads and writes the new name only. Instances that
   still run the old code keep working, also after NOT NULL, because the trigger
   fills the column first (run on Postgres 19 with writes from both sides).
3. A later migration, when no old instance is left and no rollback behind it is
   planned: drop the trigger, its function and the old column. Hand it over ready
   to run and say when.

In the trigger an INSERT takes the value that is present, and an UPDATE the column
that differs from `OLD`. Take the steps below instead for a change of type or
meaning, for a column with a DEFAULT (the trigger cannot tell it from a given value,
and the columns diverge, run), for a table too large for one UPDATE, or where triggers
are not allowed.

## Expand and contract, step by step

Example: `total real` becomes `amount_minor integer` (a rename and a type
change at once).

| Step | Must be true before | Migration | Code of the release |
| --- | --- | --- | --- |
| 1. Expand | - | Add `amount_minor`, nullable, no constraint that old code could break | Writes both columns, reads the old one |
| 2. Backfill | No old writer is left: release 1 runs everywhere, and no rollback behind it is planned | Set `amount_minor` from `total` in every row where the two differ | Unchanged |
| 3. Switch | The backfill has finished and no row differs | - | Reads `amount_minor`, still writes both (a rollback to release 1 stays correct) |
| 4. Relax, stop writing | Release 3 runs everywhere, and still no row differs | Drop the NOT NULL of `total` | Writes only `amount_minor` |
| 5. Contract | Release 4 runs everywhere, and no rollback behind it is planned | Drop `total`; add NOT NULL and the CHECK to `amount_minor` | - |

1. Each row is its own deploy, and the next starts only when the previous
   one runs everywhere. The migration of a row runs before its release
   starts, so it meets the code of the row above.
2. **The backfill is not part of the expand migration.** The old application
   is still running then. It changes `total` after the copy, both columns
   have a value, and every check for NULL is content: the contract step
   succeeds and the last amount is gone (run).
3. **The old column loses its NOT NULL before the first release that does not
   write it**, or the first INSERT of that release fails (run).
4. Steps that change only code may be merged with the step before when no
   rollback across them is needed. Expand, backfill and contract never
   merge with each other.
5. The contract migration carries the marker and names the release since
   which nothing reads the old column ([migrations.md](migrations.md)).
6. A new NOT NULL column without an old one is shorter: add it nullable (or
   with a constant default), let every writer fill it, backfill, then set
   NOT NULL.
7. A new table that replaces a column follows the same five steps with a
   table in place of a column.

## Backfills

1. **The condition is "differs", not "is missing".** `IS NOT` in SQLite,
   `IS DISTINCT FROM` in Postgres: it finds a NULL and also a row whose two
   values are out of step because the old application changed it last.
2. **Small table** (it fits in one short transaction): one `UPDATE` in a
   migration of its own, as in the template.
3. **Large table**: a job outside the migration, in batches by key, each
   batch its own short transaction:
   ```sql
   UPDATE invoices SET amount_minor = CAST(round(total * 100) AS INTEGER)
   WHERE id IN (
     SELECT id FROM invoices
     WHERE amount_minor IS NOT CAST(round(total * 100) AS INTEGER)
     ORDER BY id LIMIT 1000
   );
   ```
   Repeat until it changes no row. It can stop and resume, and it holds
   the write lock (SQLite) or row locks (Postgres) for one batch only.
4. **Prove it while both columns are written**, before step 3 and again
   before step 4: `SELECT count(*) FROM invoices WHERE amount_minor IS NOT
   CAST(round(total * 100) AS INTEGER)` is 0. A count of NULLs alone does not
   see an update that was missed. If it is not 0, an old writer is still
   there: find it, then backfill again.
5. **Never run the backfill after step 4.** From then on `amount_minor` is
   the newer value, and copying `total` over it destroys writes. The rows
   may differ now, so before step 5 only NULL is left to look for, and the
   NOT NULL of the contract step refuses it: the migration fails as a whole.
6. A rollback to the old application after the backfill brings an old writer
   back. The backfill then runs again, as a new migration, before step 3.

## Postgres: locks taken by common changes

Every ALTER TABLE takes ACCESS EXCLUSIVE unless the documentation says
otherwise: it blocks reads and writes of the table, and while it waits
for its lock, every query behind it waits too. A change that is fast on
an idle table can stop the application behind one long transaction.

| Change | Lock and cost (PostgreSQL 19 documentation) | Without downtime |
| --- | --- | --- |
| ADD COLUMN, nullable or with a constant DEFAULT | ACCESS EXCLUSIVE, brief; no rewrite | Safe with `lock_timeout` |
| ADD COLUMN with a volatile DEFAULT (`clock_timestamp()`), stored generated, identity | Rewrites the table and its indexes | Add nullable, backfill, set the default |
| ALTER COLUMN TYPE | Rewrites the table, except varchar to text or to a longer varchar; text to `varchar(n)` rewrites (run) | Expand and contract with a new column |
| SET NOT NULL | Scans the table under ACCESS EXCLUSIVE | Add `CONSTRAINT x NOT NULL col NOT VALID`, `VALIDATE CONSTRAINT` in a later deploy (run on PGlite: the validate refused existing NULLs). Before PostgreSQL 18: `CHECK (col IS NOT NULL) NOT VALID`, validate, then SET NOT NULL |
| ADD CHECK | Scans under ACCESS EXCLUSIVE | `ADD CONSTRAINT ... CHECK (...) NOT VALID`, `VALIDATE CONSTRAINT` in a later deploy |
| ADD FOREIGN KEY | SHARE ROW EXCLUSIVE on both tables, scans | `NOT VALID`, `VALIDATE CONSTRAINT` (SHARE UPDATE EXCLUSIVE) in a later deploy |
| CREATE INDEX | Blocks writes while it builds | `CREATE INDEX CONCURRENTLY`, outside a transaction |

1. **Set `lock_timeout` in each migration that alters a busy table**
   (`SET LOCAL lock_timeout = '2s';` as the first statement; without LOCAL the
   connection keeps it after the commit, run). A migration that
   cannot get its lock fails fast and is retried, instead of queueing
   every query behind it. It is off (0) by default.
2. **VALIDATE CONSTRAINT runs after the NOT VALID constraint is
   committed.** Validation takes only SHARE UPDATE EXCLUSIVE, but a
   transaction keeps every lock until it ends, and the migrator runs all
   pending migrations in one transaction. A later file is not enough: with
   both files pending, reads and writes timed out while the constraint was
   validated; with the first one applied by an earlier run of the migrator,
   both went through (run on PostgreSQL 18.6, drizzle-orm 0.45.4). So the
   two migrations are two deploys, or two runs of the deploy step where the
   first sees only the first file. The same holds for any ALTER TABLE of
   that table in the same run.
3. **CONCURRENTLY cannot run in the migrator** (one transaction; run on
   PGlite: "cannot run inside a transaction block", and the whole batch
   rolled back). Run it as its own deploy step before the migration, and
   write the migration with `CREATE INDEX IF NOT EXISTS` of the same name
   so the history stays complete. A failed concurrent build leaves an
   INVALID index: drop it and build again.
4. A rewrite is not MVCC-safe: after it, the table looks empty to
   transactions whose snapshot is older (documentation).
5. `scripts/database/migration-audit.ts` warns on SET NOT NULL, a CHECK or
   FOREIGN KEY without NOT VALID and CREATE INDEX on an existing table,
   and fails on CONCURRENTLY inside a migration. It warns on a validation
   that shares its transaction with another ALTER TABLE of the table: in one
   file always, across files with `--db`, which tells it what is pending.
   Without `--db` it says that it did not check this.

## SQLite: rebuilds and the one writer

1. SQLite has no lock levels: every migration holds the one write lock
   for its whole transaction, and readers continue in WAL mode.
2. A change that ALTER TABLE can do is short ([sqlite.md](sqlite.md) has the
   list). A rebuild copies the whole table inside that lock. On a large table
   the application's writes wait `busy_timeout` and then fail: deploy it
   at a quiet time, or raise the timeout of the deploy window.
3. A rebuild needs foreign keys off ([migrations.md](migrations.md)). The
   deploy step of the templates does it, and `migration-audit.ts` warns on
   every rebuild so the reviewer checks how it will run.
4. With one application process the old version stops before the new one
   starts; expand and contract still matters for rollback.

## The example in the templates

| File | Step |
| --- | --- |
| `templates/database/drizzle/0000_init.sql` | The first schema, with `total real` |
| `templates/database/drizzle/0001_expand_amount_minor.sql` | Expand: `ADD amount_minor`, nothing else |
| `templates/database/drizzle/0002_backfill_amount_minor.sql` | Backfill: every row that differs, after the last old writer |
| `templates/database/drizzle/0003_relax_total.sql` | Relax: `total` may be NULL, before the release that stops writing it |
| `templates/database/drizzle/0004_contract_total.sql` | Contract: a rebuild that adds NOT NULL and the CHECK and drops `total`, with the marker |
| `templates/database/migrations.test.ts` | Runs the writes of the old, the middle and the new application between the steps; every amount at the end is the last one written |
