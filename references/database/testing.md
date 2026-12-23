# Testing against a real database, and seed data

Read this when code that touches the database is tested, when a test
database is set up, or when seed data is written. Which runner a package
uses is the topic `vitest` (server code on Bun that imports `bun:sqlite`
runs under Bun's runner); what proves a requirement is the topic
`formal-verification`. Facts checked on Bun 1.5.0, drizzle-orm 0.45.4,
drizzle-seed 0.3.1, PGlite 0.6.4 (PostgreSQL 19.0), fast-check 5.0.1.

## Contents

- Rules
- SQLite: a temporary file per test file
- Postgres: PGlite in the test process
- What to test, in the order of evidence
- Fakes of the port
- Seed data for development
- Data for tests

## Rules

1. **A real database, never a mocked query builder.** A mock of
   `db.select().from(...)` proves the call chain, not the SQL: it passes
   with a wrong column, a missing WHERE, a constraint the table does not
   have, and a migration that cannot apply.
2. **A fresh database per test file, built by the migrations** through the
   same function the deploy runs. A test database made from the schema
   (`push`, `CREATE TABLE` by hand) passes a migration that production
   cannot apply.
3. **Tests in one file stay apart by their data, not by cleanup.** Each
   test creates its own parent rows (a new account), so the order of tests
   does not matter and no table is truncated between them.
4. **Fixed time and identities** through the adapter's dependencies, so a
   failure replays.

## SQLite: a temporary file per test file

`templates/database/test-db.ts` creates a folder in the system's
temporary directory, runs `runMigrations` on a file there, opens it with
the production pragmas, and deletes the folder in `dispose()`:

```ts
let database: TestDatabase;
beforeAll(() => { database = createTestDatabase(); });
afterAll(() => database.dispose());
```

1. A file, not `:memory:`: WAL, the pragmas and the migration runner are
   the production ones. Measured: about 1 to 5 ms to create and migrate the
   five template migrations.
2. Every test file has its own database, so files can run in parallel.
3. A test that must see the database refuse something writes raw SQL
   through `database.client`, as a caller that skipped the types would.

## Postgres: PGlite in the test process

PGlite 0.6.4 is PostgreSQL 19.0 compiled to WebAssembly, running inside
the test process with no server (run):

```ts
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema.ts";

let client: PGlite;
let db: ReturnType<typeof drizzle<typeof schema>>;
beforeAll(async () => {
  client = new PGlite(); // in memory; one instance per test file
  db = drizzle({ client, schema });
  await migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
});
afterAll(() => client.close());
```

1. Measured: about 0.9 s per instance with its migrations (1.7 s for the
   first). One instance per test file, not per test.
2. It is one connection. Tests of locks between sessions, pool limits or
   `lock_timeout` need a real server; say that they were not run.
3. To test through the production driver (`Bun.SQL`),
   `@electric-sql/pglite-socket` 0.3.5 serves the instance on a local port
   (run). It takes one client at a time: a second one that connects while the
   first is open fails, unless `maxConnections` is raised (run). It is one
   session shared by every client: pass `prepare: false` to `new SQL(...)`, or
   a second client fails with "prepared statement ... already exists" (run).
4. The SQLSTATE is in `code` on PGlite and in `errno` on `Bun.SQL`, of the
   cause or, for an error of COMMIT, of the error itself
   ([postgres.md](postgres.md)): test error mapping on the driver of
   production.

## What to test, in the order of evidence

1. **Types** first: the row types come from the schema, the domain types
   from the port; a mapping that does not fit does not compile.
2. **Laws** of the repository against the real database: round trip,
   pages, lost update ([repositories.md](repositories.md)). Each law has
   its seeded fault. Keep `numRuns` modest (40 to 60): each run writes to
   the database. The template's two laws and their faults run in under a
   second.
3. **Constraints** as example pairs: the edge that is accepted and the
   near miss that is refused, by the name of the constraint.
4. **Migrations**: the data survives each expand and contract step, and
   the deploy step refuses a migration that breaks a reference
   (`templates/database/migrations.test.ts`).
5. Examples for what is left: a named refusal of the port.

## Fakes of the port

A use case test may run on an in-memory implementation of the port
instead of the database: it is fast and keeps the domain test about the
domain. The fake must keep the same contract, so the law factories of the
repository run against the fake too. A fake that only the use case tests
use drifts from the adapter until a law pins both.

## Seed data for development

`templates/database/seed.ts` fills an empty, migrated database with
example data for development:

1. **It refuses a database that is not migrated or not empty**, and it
   never deletes. A seed with `reset()` wipes whatever database the
   environment points at.
2. **A fixed seed number gives the same rows on every machine** (run: two
   databases seeded with one number were equal row for row).
3. **drizzle-seed 0.3.1 reads types, foreign keys and unique indexes, not
   CHECK constraints or the `enum` of a text column.** Without a generator
   for each constrained column it inserted a random string as a status
   and a negative version (run). Every constrained column gets a generator
   in `refine()`: `valuesFromArray` for closed sets, `int` with bounds,
   `date` with a range for ISO dates.
4. drizzle-seed 0.3.1's types do not accept a database typed with a
   schema; the template seeds through a second `drizzle({ client })`
   without one, over the same connection.
5. Run it as `bun run db:seed <file>` after `db:migrate`, on development
   databases only.

## Data for tests

1. Tests do not use the development seed. A shared seed makes every test
   depend on rows it does not name, and a change of the seed breaks
   unrelated tests.
2. Laws generate their data with fast-check generators of the domain type
   (`invoiceBody` in the template); examples use a fixed builder
   (`exampleInvoice`) with the fields the test is about.
3. Rows that the schema needs everywhere (a reference list a CHECK names)
   come from a migration, so they exist in every test database too.
