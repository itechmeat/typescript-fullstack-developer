# Database: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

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
- [ ] 8. bun run typecheck, bun run test
- [ ] 9. SQL by hand, money, transactions or queries in a loop? bun scripts/database/db-scan.ts once
- [ ] 10. Report the versions, the migrations, the commands and their results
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
