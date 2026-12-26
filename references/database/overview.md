# Database: overview and workflow

Read this file first for any work that models, changes or queries a
relational database from TypeScript. It gives the rules that always hold
and says which other file of the folder a task needs.

Every fact in this folder was checked on 2026-12-21 against drizzle-orm
0.45.4, drizzle-kit 0.31.11, drizzle-zod 0.8.3 and drizzle-seed 0.3.1 (the
newest releases), on Bun 1.5.0 with its SQLite 3.54.1, TypeScript 7.1.2,
Zod 4.6.7, `@libsql/client` 0.18.0 and PGlite 0.6.4, which runs PostgreSQL
19.0. Drizzle 1.0 is a release candidate (`rc` tag); its documentation is
what the Drizzle site shows. Where 1.0 changes a rule of this folder,
[drizzle-1.md](drizzle-1.md) says so. Facts about Postgres locks were
read in the PostgreSQL 19 documentation; facts that could be run were run
on PGlite.

## Contents

- Which file to read
- Rules that always apply
- Defaults of this topic
- Tools of this topic
- Limits to state honestly

## Which file to read

| Read | When |
| --- | --- |
| [modelling.md](modelling.md) | Keys, foreign keys, constraints, nullability, closed sets, money, time, JSON, soft deletion, audit columns |
| [schema-and-types.md](schema-and-types.md) | Row types, Zod schemas from tables, relations, where the row type must stop |
| [queries.md](queries.md) | The builder against raw SQL, joins and relations, N+1, pages by key, upserts, batches, errors |
| [transactions.md](transactions.md) | Transactions per driver, isolation, BEGIN IMMEDIATE, lost updates, retries |
| [migrations.md](migrations.md) | generate, review, the migrator, running at deploy, going back, seeds in the order |
| [zero-downtime.md](zero-downtime.md) | A rename in production, expand and contract, backfills, Postgres locks |
| [sqlite.md](sqlite.md) | SQLite in production: pragmas, WAL, one writer, backups, limits, libSQL, when to move |
| [postgres.md](postgres.md) | Postgres facts that decide designs: DDL in transactions, pools, types, errors, backups and restore, PGlite |
| [repositories.md](repositories.md) | The port and the adapter, mapping, refusals, the law of a repository |
| [testing.md](testing.md) | A real database per test file, PGlite, laws, seed data for development and tests |
| [performance.md](performance.md) | Query plans, indexes, the cost of the ORM, batch sizes |
| [security.md](security.md) | Parameters, identifiers, least privilege, secrets, what errors reveal |
| [mistakes.md](mistakes.md) | The mistakes agents make with databases, and the fix of each |
| [drizzle-1.md](drizzle-1.md) | A project on Drizzle 1.0 (release candidate), or an upgrade to it |
| [workflow.md](workflow.md) | A whole feature or review, step by step; the meaning of a word |

## Rules that always apply

1. **The schema is the one source.** Tables, row types, the Zod schemas of
   the borders and the migrations all come from the Drizzle schema. No
   hand-written row interface, no table created by hand. See
   [schema-and-types.md](schema-and-types.md).
2. **Constraints are the first line of the invariants.** What a row must
   be (not null, unique, a reference, a closed set, a range) is a
   constraint, so no code path can store it wrong. A `text({ enum })`
   column is a TypeScript type only: the CHECK beside it is the rule. See
   [modelling.md](modelling.md).
3. **Rows stay in the adapter.** The domain declares a port; a repository
   maps rows to domain types and back. A row type in a domain module, a
   handler or a response is a leak. See [repositories.md](repositories.md).
4. **Every value is a parameter.** Values go into the `sql` template or a
   builder, never into SQL text. `sql.raw()` and `unsafe()` take constant
   text only. See [security.md](security.md).
5. **A migration is code and gets a review.** Read every generated SQL
   file before it is committed; run `scripts/database/migration-audit.ts`.
   An applied migration is never edited: going back is a new migration.
   See [migrations.md](migrations.md).
6. **A change that running code depends on is made in steps.** Expand,
   write both, backfill when no old writer is left, read the new one, relax,
   contract. A backfill in the expand step loses writes. See
   [zero-downtime.md](zero-downtime.md).
7. **Migrations run at deploy, never at import.** One deploy step with a
   backup before it, and the test fixture. Opening a connection never
   migrates. See [migrations.md](migrations.md).
8. **Know the transaction model of the driver.** The SQLite driver of
   Drizzle on Bun is synchronous: an `async` callback commits at its first
   `await`. See [transactions.md](transactions.md).
9. **Test against a real database.** A fresh one per test file, built by
   the migrations. A mocked builder proves that the code calls the mock.
   See [testing.md](testing.md).
10. **An index serves a named query.** Write the query, read its plan,
    then add the index. See [performance.md](performance.md).

## Defaults of this topic

One default per decision. The other choice is named only for the case
where the default cannot be used.

| Decision | Default | Instead only when |
| --- | --- | --- |
| Query layer | Drizzle ORM, its SQL builder first, relational queries for loading a graph | A statement the builder cannot express: the `sql` template, never a string |
| Database | SQLite in WAL mode through `bun:sqlite`, one application process | Several machines write, writes queue behind one writer, or the host keeps no disk between deploys: Postgres ([sqlite.md](sqlite.md), "When to move"). The server does not run on Bun: a SQLite driver of its runtime |
| Postgres driver | `drizzle-orm/bun-sql` over `Bun.SQL` | The server does not run on Bun, or a library demands `pg` or `postgres` |
| Migrations | `drizzle-kit generate`, reviewed, applied by a deploy step | Never `push` against a database that matters |
| Identifiers | UUIDv7 made by the application | A table no outside party ever sees: an integer key is fine |
| Tests | A real database per test file: a temporary SQLite file, PGlite for Postgres | Never a mocked query builder |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). They are one
working SQLite layer: copy the TypeScript files into `src/db/`, the
configuration to the root and the migrations folder to `drizzle/`; they
pass `bun run typecheck` (`bun check`) under the strict application
tsconfig of the topic `typescript`, `bun test`, and the Oxlint and Oxfmt
gate of the topic `lint-format` (with `drizzle/**` in `ignorePatterns` of
`.oxfmtrc.json`), with `drizzle-orm`, `drizzle-kit`, `drizzle-seed`,
`zod` and `fast-check` 5 installed.

| Template | For |
| --- | --- |
| `templates/database/schema.ts` | Tables with keys, references, CHECKs, indexes for named queries, relations |
| `templates/database/db.ts`, `templates/database/db.test.ts` | Opening SQLite on Bun with the pragmas; never migrates |
| `templates/database/migrate.ts` | The deploy step: backup, foreign keys off, migrate, `foreign_key_check`, `quick_check` |
| `templates/database/drizzle.config.ts` | The kit configuration, with no database on purpose |
| `templates/database/package-scripts.json` | The `db:*` scripts and the versions to merge into `package.json` |
| `templates/database/subject-port.ts` | The port of a repository, declared by the domain |
| `templates/database/subject-repository.ts` | The adapter: mapping, BEGIN IMMEDIATE, optimistic concurrency, pages by key |
| `templates/database/subject-repository.test.ts` | Two laws with their seeded faults, refusals, and constraints that refuse bad rows |
| `templates/database/database-error.ts`, `templates/database/database-error.test.ts` | The boundary that turns a failure of the database into an error without parameters |
| `templates/database/test-db.ts` | A fresh migrated SQLite file per test file |
| `templates/database/migrations.test.ts` | Expand and contract keep the data; the foreign key guard; a refused migration |
| `templates/database/seed.ts`, `templates/database/seed.test.ts` | Deterministic development data that refuses a database with data |
| `templates/database/drizzle/0000_init.sql` | The first migration: money as a float, the mistake the next ones repair |
| `templates/database/drizzle/0001_expand_amount_minor.sql` | Expand: a new nullable column |
| `templates/database/drizzle/0002_backfill_amount_minor.sql` | Backfill: corrects every row whose two values differ, after the last old writer |
| `templates/database/drizzle/0003_relax_total.sql` | Relax: the old column may be NULL, before a release stops writing it |
| `templates/database/drizzle/0004_contract_total.sql` | Contract: a rebuild that drops the old column, with the marker |
| `templates/database/drizzle/meta/_journal.json` | The journal of the five migrations |
| `templates/database/drizzle/meta/0000_snapshot.json`, `templates/database/drizzle/meta/0001_snapshot.json`, `templates/database/drizzle/meta/0002_snapshot.json`, `templates/database/drizzle/meta/0003_snapshot.json`, `templates/database/drizzle/meta/0004_snapshot.json` | The snapshots drizzle-kit compares the schema with |

Scripts (run with `bun <skill>/scripts/database/<name>.ts`; each prints
its usage with `--help`; exit 2 means an input error):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/database/migration-audit.ts` | Destructive statements without the marker, columns lost in a SQLite rebuild, journal order, CONCURRENTLY in a migration, Postgres locks, a validation that shares its transaction; with `--db` migrations edited after they were applied or skipped by the migrator; with `--base` migrations edited after merge | 0 no error, 1 errors (or any finding with `--strict`) |
| `scripts/database/schema-drift.ts` | Runs the project's `drizzle-kit generate` on a copy of the migrations and reports a schema that no migration holds | 0 no drift, 1 drift |
| `scripts/database/db-scan.ts` | Scans the source: SQL built from strings, async SQLite transactions, values in CHECK, float money, Postgres timestamps without zone, queries in loops, OFFSET, migrations at import, `drizzle-kit push` in scripts, missing pragmas | 0 no error, 1 errors (or any finding with `--strict`) |

Asset: `assets/database/scan-rules.json` is the rule list that
`db-scan.ts` reads.

### When db-scan is worth a run

It is an additional check. Run it once when a change touches SQL written by hand, raw
fragments, the storage or arithmetic of money, the borders of a transaction, or queries in
a loop, and when you review a database layer that you do not know. Skip it for ordinary
changes through the query builder.

Read each finding against the code. The scan follows patterns inside one file: it misses
mistakes and flags right code. Leave right code as it is, and leave old findings outside
your change to a task of their own. Where the project keeps the scan clean, a false finding
gets `db-scan-ignore <rule>: <reason>` in a comment on its line or, alone, on the line above.
A marker without a reason, or one that silences nothing, is an error itself. `--skip <rule>`
leaves a whole rule out. The scan belongs in the gate only when the project decided that.

## Limits to state honestly

1. Most Postgres facts were run on PGlite, a single-connection Postgres 19
   in WebAssembly. Lock behaviour between sessions, pool behaviour under
   load and replication were read in the documentation, not run.
2. MySQL, SingleStore, MSSQL, CockroachDB, Cloudflare D1 and Durable
   Objects are not covered.
3. The scripts read text with patterns. A finding is a question to answer,
   not a verdict, and a clean run is not proof of a safe migration.
