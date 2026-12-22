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

- When this topic applies
- Defaults of this topic
- Rules that always apply
- The workflow
- Vocabulary
- Which file to read
- Tools of this topic
- Limits to state honestly

## When this topic applies

1. The project depends on `drizzle-orm`, `drizzle-kit`, `bun:sqlite`,
   `Bun.SQL`, `@libsql/client` or PGlite, or has a migrations folder.
2. The task adds or changes a table, a column, a constraint, an index, a
   query, a transaction, a migration, seed data or a repository.
3. The task deploys a schema change, backs up a database, or decides
   between SQLite and Postgres.

The client APIs of Bun (`bun:sqlite`, `Bun.SQL`) are the topic `bun`.
Schemas at the borders are the topic `zod`. The domain model (values,
aggregates, invariants) is the topic `methodology`. The order of evidence
is the topic `formal-verification`. This folder covers the database and
the layer that talks to it.

## Defaults of this topic

One default per decision. The other choice is named only for the case
where the default cannot be used.

| Decision | Default | Instead only when |
| --- | --- | --- |
| Query layer | Drizzle ORM, its SQL builder first, relational queries for loading a graph | A statement the builder cannot express: the `sql` template, never a string |
| Database | SQLite in WAL mode through `bun:sqlite`, one application process | Several machines write, or writes queue behind one writer: Postgres ([sqlite.md](sqlite.md), "When to move") |
| Postgres driver | `drizzle-orm/bun-sql` over `Bun.SQL` | A library that demands `pg` or `postgres` |
| Migrations | `drizzle-kit generate`, reviewed, applied by a deploy step | Never `push` against a database that matters |
| Identifiers | UUIDv7 made by the application | A table no outside party ever sees: an integer key is fine |
| Tests | A real database per test file: a temporary SQLite file, PGlite for Postgres | Never a mocked query builder |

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

## The workflow

Copy this list into the working notes for a change of the schema.

```
- [ ] 1. Read the versions: drizzle-orm, drizzle-kit and the driver in package.json
- [ ] 2. Write the statements: what a row must be (constraints), what a query must return (laws)
- [ ] 3. Change the schema (templates/database/schema.ts); constraints before code
- [ ] 4. bun run db:generate, then read the SQL it wrote; a rename prompt means: split the change
- [ ] 5. Breaking for running code? Plan expand and contract (zero-downtime.md)
- [ ] 6. bun scripts/database/migration-audit.ts and scripts/database/schema-drift.ts
- [ ] 7. Tests against a fresh database: the law first, seen failing, then the adapter
- [ ] 8. bun run typecheck, bun run test, bun scripts/database/db-scan.ts
- [ ] 9. Report the versions, the migrations, the commands and their results
```

## Vocabulary

Use these words with these meanings only.

- **Schema**: the Drizzle table declarations in TypeScript. Not the
  database itself.
- **Migration**: one SQL file in the migrations folder, applied once, in
  order, and recorded in the migrations table.
- **Migrations table**: `__drizzle_migrations`, where the migrator records
  what it applied (in the schema `drizzle` on Postgres).
- **Snapshot**: the JSON that drizzle-kit keeps beside the migrations, the
  state it compares the schema with.
- **Drift**: a schema that no migration holds, or a database that differs
  from its migrations.
- **Port**: the interface of a repository, declared by the domain.
- **Adapter**, **repository**: the module that implements a port with the
  database.
- **Row**: what a query returns, typed from the schema. Never a domain
  type.
- **Expand and contract**: a breaking change done as an additive step, a
  move of the code and the data, and a removing step.
- **Backfill**: filling a new column or table from existing data.
- **Rebuild**: the SQLite way of changing a table: create a new one, copy,
  drop the old, rename.

## Which file to read

| Read | When |
| --- | --- |
| [modelling.md](modelling.md) | Keys, foreign keys, constraints, nullability, closed sets, money, time, JSON, soft deletion, audit columns |
| [schema-and-types.md](schema-and-types.md) | Row types, Zod schemas from tables, relations, where the row type must stop |
| [queries.md](queries.md) | The builder against raw SQL, joins and relations, N+1, pages by key, upserts, batches, errors |
| [transactions.md](transactions.md) | Transactions per driver, isolation, BEGIN IMMEDIATE, lost updates, retries |
| [migrations.md](migrations.md) | generate, review, the migrator, running at deploy, going back, seeds in the order |
| [zero-downtime.md](zero-downtime.md) | Expand and contract, backfills, Postgres locks, irreversible steps |
| [sqlite.md](sqlite.md) | SQLite in production: pragmas, WAL, one writer, backups, limits, libSQL, when to move |
| [postgres.md](postgres.md) | Postgres facts that decide designs: DDL in transactions, pools, types, errors, PGlite |
| [repositories.md](repositories.md) | The port and the adapter, mapping, refusals, the law of a repository |
| [testing.md](testing.md) | A real database per test file, PGlite, laws, seed data for development and tests |
| [performance.md](performance.md) | Query plans, indexes, the cost of the ORM, batch sizes |
| [security.md](security.md) | Parameters, identifiers, least privilege, secrets, what errors reveal |
| [mistakes.md](mistakes.md) | The mistakes agents make with databases, and the fix of each |
| [drizzle-1.md](drizzle-1.md) | A project on Drizzle 1.0 (release candidate), or an upgrade to it |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). They are one
working SQLite layer: copy the TypeScript files into `src/db/`, the
configuration to the root and the migrations folder to `drizzle/`; they
pass `bun run typecheck` (`bun check`) under the strict application
tsconfig of the topic `typescript`, `bun test`, and the Oxlint and Oxfmt
gate of the topic `lint-format` (with `drizzle/**` in `ignorePatterns` of
`.oxfmtrc.json`), with `drizzle-orm`, `drizzle-kit`, `drizzle-seed`,
`zod` and `fast-check` installed.

| Template | For |
| --- | --- |
| `templates/database/schema.ts` | Tables with keys, references, CHECKs, indexes for named queries, relations |
| `templates/database/db.ts` | Opening SQLite on Bun with the pragmas; never migrates |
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

## Limits to state honestly

1. The Postgres facts were run on PGlite, a single-connection Postgres 19
   in WebAssembly. Lock behaviour between sessions, pool behaviour under
   load and replication were read in the documentation, not run.
2. MySQL, SingleStore, MSSQL, CockroachDB, Cloudflare D1 and Durable
   Objects are not covered.
3. The scripts read text with patterns. A finding is a question to answer,
   not a verdict, and a clean run is not proof of a safe migration.
