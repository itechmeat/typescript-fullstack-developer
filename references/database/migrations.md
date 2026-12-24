# Migrations: generate, review, apply at deploy, go forward

Read this before a schema change is generated, reviewed, merged or
deployed, and when a migration fails. Facts checked on drizzle-kit
0.31.11 and drizzle-orm 0.45.4 (the source of its migrators was read and
their behaviour run on `bun:sqlite`, libSQL and PGlite). The working
examples are `templates/database/migrate.ts`, the migrations in
`templates/database/drizzle/` and `templates/database/migrations.test.ts`.

## Contents

- generate, push, migrate
- The loop of a schema change
- Review every migration as code
- What the migrator does, and what it does not check
- Running migrations at deploy
- Going back is a new migration
- Branches and merges
- Seed data in the order

## generate, push, migrate

| Command | Touches the database | Leaves a file | Use |
| --- | --- | --- | --- |
| `drizzle-kit generate` | No | SQL and a snapshot | **Every schema change** |
| `drizzle-kit generate --custom --name x` | No | An empty SQL file in the journal | A data migration written by hand |
| `drizzle-kit check` | No | No | Checks the snapshots; it did not notice an edited SQL file (run) |
| `migrate()` of `drizzle-orm/<driver>/migrator` | Yes | No | The deploy step (`templates/database/migrate.ts`) and test fixtures |
| `drizzle-kit migrate` | Yes | No | Not used: the kit's own connection skips the checks of the deploy step |
| `drizzle-kit push` | Yes | No | A throwaway local database, by hand, at most |

**Never `push` a database that matters.** It diffs the schema against the
live database and applies the difference with no file, no review and no
history; `--force` accepts data loss without asking. The kit
configuration of the templates names no database, so `push` and the kit's
`migrate` have nowhere to go (run: "Please provide required params: url").
`scripts/database/db-scan.ts` reports `drizzle-kit push` in a package
script.

## The loop of a schema change

```
- [ ] 1. Change the schema (one concern per migration)
- [ ] 2. bun run db:generate --name <what_it_does>
- [ ] 3. Check that a new file appeared. No file and no "No schema changes": read the output
- [ ] 4. Read the SQL (next section); add a backfill or the marker where needed
- [ ] 5. bun <skill>/scripts/database/migration-audit.ts --base <main branch>
- [ ] 6. bun <skill>/scripts/database/schema-drift.ts
- [ ] 7. Run the tests: they build a fresh database from all migrations
- [ ] 8. Commit the schema, the SQL, the snapshot and the journal together
```

**Without a terminal, generate stops at a rename and says nothing useful
in its exit code.** When a column or table disappears and another appears
in one diff, drizzle-kit asks whether it was renamed. Run by an agent or
in CI (no TTY), drizzle-kit 0.31.11 printed "Interactive prompts require a
TTY terminal", wrote no file and **exited 0** (run). Step 3 catches it, and
so does `schema-drift.ts`. Do not answer the prompt by guessing: a rename
breaks running code anyway, so split it into add, copy, drop
([zero-downtime.md](zero-downtime.md)).

## Review every migration as code

A migration runs once against the only copy of the data. Read it like a
change to production, because it is one.

1. **Does it lose data?** DROP TABLE, DROP COLUMN, a type change, TRUNCATE,
   DELETE without WHERE. On SQLite drizzle-kit 0.31.11 writes most changes
   of a column or a constraint as a **rebuild**: `CREATE TABLE
   __new_t`, `INSERT ... SELECT`, `DROP TABLE t`, `ALTER TABLE __new_t
   RENAME TO t`. A column missing from the `INSERT ... SELECT` is dropped
   without any DROP COLUMN in the file (`0004_contract_total.sql` drops
   `total` that way). The engine can do some of these changes in place
   ([sqlite.md](sqlite.md)): then replace the rebuild by the one statement,
   as `0003_relax_total.sql` does. The snapshot stays as generated.
2. **An intended loss carries the marker** in the same chunk, with the
   reason and the evidence that nothing reads the data any more:
   ```sql
   -- destructive: drops the column total. amount_minor holds every value since the backfill in
   -- 0002, and no running version reads or writes total since the release that shipped 0003.
   DROP TABLE `invoices`;
   ```
   `migration-audit.ts` fails on a destructive statement without it, and
   on a rebuild that loses a column of the previous snapshot. A DELETE it
   cannot read (in a MERGE, or in a procedural block) is reported for review,
   not passed.
3. **Does running code still work?** Between the migration and the start
   of the new version, the old version runs against the new schema. A
   dropped or renamed column breaks it: expand and contract.
4. **Does it fail on real data?** `ADD COLUMN ... NOT NULL` without a
   DEFAULT fails on a table with rows; a new UNIQUE or CHECK fails on rows
   that break it. Query production (read only) for such rows first. After
   an unfiltered DELETE of the table in the same migration, with no insert
   in between, the column is safe (run on SQLite 3.54 and on PGlite).
5. **One statement per chunk.** Statements are separated by `-->
   statement-breakpoint`. The `bun:sqlite` migrator runs only the first
   statement of a chunk and records the migration as applied (run: the
   second CREATE TABLE never happened); PGlite refuses the chunk ("cannot insert
   multiple commands into a prepared statement"), `Bun.SQL` runs all of it (run).
   Generated files are correct; hand-written SQL is where this happens.
6. **A generated file may be edited until it is merged or applied to a shared database**: add the marker,
   replace a rebuild by a shorter statement of the same effect. The snapshot describes the schema,
   not the data, and stays as it is.

## What the migrator does, and what it does not check

The migrators of drizzle-orm 0.45.4 (read in the source, run):

1. They create `__drizzle_migrations` (`id`, `hash`, `created_at`; on
   Postgres in the schema `drizzle`). On SQLite `id SERIAL` is not an
   integer key and stays NULL.
2. They read `meta/_journal.json`, and apply only entries whose `when` is
   **greater than the `created_at` of the last applied row**. A migration
   with an older time that arrives later (merged from a branch) is skipped
   forever, silently (run).
3. They store the SHA-256 of each file and **never compare it**. A file
   edited after it was applied is not run again and nothing reports it.
   `migration-audit.ts --db <database>` compares the hashes.
4. All pending migrations run in **one transaction**: one failure rolls
   back all of them (run on PGlite: nothing of the batch remained). On
   Postgres this includes the DDL; on SQLite too. A lock that one of them
   takes is held until the last one is done
   ([zero-downtime.md](zero-downtime.md)).
5. Postgres refuses `CREATE INDEX CONCURRENTLY` inside that transaction
   (run). It runs as a separate step ([zero-downtime.md](zero-downtime.md)).
6. **On SQLite the `bun:sqlite` migrator runs in the connection it is
   given.** With `foreign_keys = ON`, the `PRAGMA foreign_keys=OFF` of a
   rebuild does nothing inside the transaction, and `DROP TABLE` of the
   old table deletes every child row with ON DELETE CASCADE (run: the
   lines of an invoice were gone). The libSQL migrator kept them (run).
   The deploy step opens its own connection with foreign keys off, and
   runs `PRAGMA foreign_key_check` after.
7. They take no lock. Two processes that migrate at once can both apply.

## Running migrations at deploy

1. **One step, before the new version starts**: `bun run db:migrate
   <database>`. It backs up, migrates, checks, and exits non-zero on any
   problem, which stops the deploy.
2. **Never at import, never in every instance's startup.** A module that
   migrates when imported migrates in every test, script and REPL that
   imports it, and several instances starting together race (no lock).
   `db-scan.ts` reports `migrate(` at the start of a line; one inside a
   top-level `try` or `if` it does not see.
3. **Backup first.** SQLite: `VACUUM INTO` a new file (the step does it).
   Postgres: the provider's snapshot or `pg_dump` before the step.
4. The migration and the code ship together only when the change is
   additive. Otherwise follow the release order of
   [zero-downtime.md](zero-downtime.md).
5. The migrations folder is found relative to the module
   (`import.meta.dir`), not the working directory, which differs between
   the deploy, the tests and a worktree.

## Going back is a new migration

Drizzle has no down migrations, and that is the right model: a down
script is code that never ran until the worst moment.

1. **Roll forward.** A bad migration is answered with a new migration
   that undoes it. An applied migration is never edited or deleted.
2. **Rolling back the code** must work against the new schema. Expand and
   contract makes that true: after an expand step, the previous release
   still runs.
3. **Restore a backup** only when data was destroyed, and say what is
   lost: every write since the backup. A migration that failed was rolled
   back: there is nothing to restore.
4. **Irreversible steps** (a dropped column, a lossy transform, a
   narrowed type) come last, in their own migration, in a release after
   the code stopped needing the data, with the marker. Keep the backup of
   that deploy for as long as the data could be asked for.

## Branches and merges

1. Two branches that each generate a migration collide: the same index
   prefix, two journal entries, two snapshots that each think they are
   the latest. **After merging the main branch, delete your unmerged
   migration (SQL, snapshot, journal entry) and generate it again.** First keep
   a copy of the hand-written SQL (a backfill, an edited statement, the
   marker): `generate` does not bring it back, and nothing reports the loss.
2. Never keep the older `when` of a migration that lands after a newer one
   was deployed: the migrator skips it. `migration-audit.ts` reports a
   journal whose times do not grow, and with `--db` a migration the
   database will skip.
3. `migration-audit.ts --base <main branch>` reports a merged migration
   that was edited or deleted.

## Seed data in the order

Migrations hold the schema and the data the schema needs (a list of
currencies a CHECK refers to, a default role): such rows are inserted by a
migration, so every database has them. Example data for development is a
seed script that runs after the migrations, on an empty database only
(`templates/database/seed.ts`). Tests build their own rows. See
[testing.md](testing.md).
