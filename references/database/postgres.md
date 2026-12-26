# Postgres: the facts that decide designs

Read this when the database is Postgres: the driver and its pool,
transactions around DDL, timeouts, types and errors. Facts checked on
PostgreSQL 19.0 through PGlite 0.6.4 and through `Bun.SQL` (Bun 1.5.0)
against a PGlite socket server, with drizzle-orm 0.45.4; what needs
several sessions (locks, pools under load) was read in the PostgreSQL 19
documentation. The client API of `Bun.SQL` (URLs, pool options,
PgBouncer, `int8`) is the topic `bun`. Locks taken by ALTER TABLE are in
[zero-downtime.md](zero-downtime.md).

## Contents

- Driver and pool
- With pg on Node
- DDL is transactional, with exceptions
- Timeouts
- Types
- Errors
- Backups and restore
- Read replicas

## Driver and pool

1. **Default: `drizzle-orm/bun-sql` over `Bun.SQL`**, created once per
   process and closed on shutdown:
   ```ts
   import { SQL } from "bun";
   import { drizzle } from "drizzle-orm/bun-sql";
   import * as schema from "./schema.ts";

   const client = new SQL(config.databaseUrl, { max: 10 });
   export const db = drizzle({ client, schema });
   ```
   Run against PostgreSQL 19: queries, transactions and the migrator of
   `drizzle-orm/bun-sql/migrator` worked.
2. **Size the pools together.** Every process holds up to `max`
   connections; the sum over all processes, scripts and the migration
   step must stay below the server's `max_connections` minus what the
   administrators reserve. Many small instances need a pooler in front of
   the server; in transaction mode it needs `prepare: false` (the topic
   `bun`).
3. A connection string is a secret: it comes from the parsed environment,
   never from code or a log line ([security.md](security.md)).

## With pg on Node

A server that runs on Node, or a library that demands `pg`, keeps that driver. The Postgres
schema, the queries and the migrations folder stay the same. Run on Node 26.15.1 with `pg`
8.23.1, `drizzle-orm` 0.45.4 and `@hono/node-server` 2.2.0 against PGlite behind a socket; a
pool under load and a server across a network were not run.

```ts
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

export const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
pool.on("error", (error) => log.error({ error }, "idle connection lost"));
export const db = drizzle({ client: pool, schema });
```

1. The migrator is `migrate` of `drizzle-orm/node-postgres/migrator`, called by the deploy step.
2. The SQLSTATE stands in `error.cause.code`, the name in `error.cause.constraint`
   ([queries.md](queries.md)). `jsonb()` needs no custom type here: it stored an object.
3. **Shutdown: first the server, then the pool.** `await pool.end()` comes in the callback of
   `server.close()`. Open requests and streams: `references/hono/serving-on-bun.md`, "On Node".

## DDL is transactional, with exceptions

1. CREATE, ALTER and DROP run inside a transaction and roll back with it
   (run: a table created in a transaction that threw did not exist
   afterwards). The migrator uses this: all pending migrations commit
   together or not at all.
2. The exceptions a migration meets: `CREATE INDEX CONCURRENTLY` and
   `DROP INDEX CONCURRENTLY` refuse to run in a transaction block (run),
   and an enum value added by `ALTER TYPE ... ADD VALUE` cannot be used
   before the transaction commits (run). Both are reasons the defaults of
   this topic avoid them inside migrations.

## Timeouts

Set them on the role of the application, so every connection has them
without code (`ALTER ROLE app SET statement_timeout = '5s';`), and lower
them per transaction where a request has a smaller budget.

| Setting | Stops | Default |
| --- | --- | --- |
| `statement_timeout` | A statement that runs too long | 0 (off) |
| `lock_timeout` | A wait for a lock; meant for migrations | 0 (off) |
| `idle_in_transaction_session_timeout` | A session that holds a transaction open and does nothing | 0 (off) |
| `transaction_timeout` | A whole transaction | 0 (off) |

A transaction left open by a crashed request holds its locks and keeps
old row versions alive until the timeout ends it; without one, until the
connection closes.

## Types

| Value | Column | Note |
| --- | --- | --- |
| Identifier | `uuid` | UUIDv7 from the application; `uuidv7()` exists since 18 |
| Instant | `timestamp(name, { withTimezone: true })` | Without the zone it stores a wall-clock time |
| Calendar date | `date(name, { mode: "string" })` | `mode: "date"` gives midnight UTC |
| Money | `bigint(name, { mode: "number" })` minor units | Exact up to 2^53; `mode: "bigint"` beyond |
| Exact decimal | `numeric(name, { precision, scale })` | Returned as a string; convert at the border |
| Closed set | `text` with a CHECK | Not `pgEnum` ([modelling.md](modelling.md)) |
| Document | `jsonb` through a `customType` (below) | Parsed with Zod on read; not for filtered fields |

With `drizzle-orm/bun-sql` 0.45.4 a `jsonb()` column stores every value as a
JSON string: Drizzle reads it back, but `->>`, a CHECK and other clients see
text, and PGlite does not show it (run on both). Declare the column with
`customType` from `drizzle-orm/pg-core`: `dataType: () => "jsonb"`,
`toDriver: (v) => sql\`${JSON.stringify(v)}::text::jsonb\``.

`scripts/database/db-scan.ts` reports `timestamp()` without
`withTimezone: true`, float money columns and `pgEnum`.

## Errors

1. With `Bun.SQL`, Drizzle throws `DrizzleQueryError`; the cause is a
   `PostgresError` whose `errno` is the SQLSTATE (`23505`), whose `code` is
   `ERR_POSTGRES_SERVER_ERROR`, and whose `constraint` names the
   constraint (run). PGlite puts the SQLSTATE in `code`. An error of COMMIT
   (a serialization failure, a deferred constraint) comes without the
   wrapper (run). Code that maps errors reads `const e = error.cause ?? error`,
   then
   `typeof e.errno === "string" ? e.errno : e.code` (a refused
   connection has the number `-111` in `errno`), and is tested on the driver of production.
2. The codes a repository meets: `23505` unique, `23503` foreign key,
   `23514` check, `23502` not null, `40001` serialization failure,
   `40P01` deadlock. Only the last two are retried
   ([transactions.md](transactions.md)).
3. The message of `DrizzleQueryError` in 0.45.4 lists the parameters of
   the statement ([security.md](security.md)).

## Backups and restore

Run with `pg_dump` 19.0 against PostgreSQL 19.0, except where a line says otherwise.

1. **The backup of the provider is the first one**, with recovery to a point in time:
   a dump of last night loses the day. Know how many days it keeps, and who may
   delete it (documentation, not run).
2. **A dump of your own, elsewhere**, survives the loss of that account. It is
   consistent while the application runs. `pg_dump` must not be older than the server:
   17 refused a server 19.
3. **Never write over the last good dump.** `pg_dump -f shop.dump` empties the file
   before it connects: with the database down, the old backup had 0 bytes. A new name
   each time, renamed only after success, and several kept:

   ```bash
   new="shop-$(date +%Y%m%dT%H%M%S).dump"
   pg_dump -Fc -f "$new.part" "$DATABASE_URL" && mv "$new.part" "$new"
   ```

   In a pipe (`pg_dump ... | gzip > file`) a failed dump exited 0 without
   `set -o pipefail`, and the nightly job stays green for months.
4. **Roles are not in it.** Keep `pg_dumpall --globals-only` beside it and create the
   roles first. `--no-owner --no-privileges` leaves out owners and grants only: with a
   row level security policy `TO app`, that restore too failed at `role "app" does not
   exist`.
5. **Restore into a new, empty database**:
   `pg_restore --single-transaction -d <new> <file>`. It stops at the first error and
   leaves nothing half done; without that flag it goes on after errors. Point the application to the new
   database only when it was checked; the damaged one stays until then.
6. **A backup is proved by restoring it**, on a schedule: restore, count the rows of a
   few tables, look at the newest row. `pg_restore --list` proves nothing: it accepted
   a file that was cut off, and only the restore failed.
7. It holds everything the database holds: [security.md](security.md).

## Read replicas

1. drizzle-orm 0.45 `withReplicas(primary, [replica])` sends reads to a
   replica on its own. A replica lags: a read right after a write may not
   see it. Read from the primary (`db.$primary`) wherever a request reads
   what it just wrote.
2. Drizzle 1.0 sends everything to the primary unless a query asks for
   `db.$replica` ([drizzle-1.md](drizzle-1.md)).
3. Add replicas when reads are measured to load the primary, not before.
