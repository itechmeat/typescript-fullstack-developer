# Mistakes agents make with databases

Read this before a database task is reported as done, and when reviewing
one. Each row was seen in practice or run on the versions this topic was
checked against (drizzle-orm 0.45.4, drizzle-kit 0.31.11, Bun 1.5.0,
PostgreSQL 19.0 on PGlite). The fix links the file that explains it.

## Contents

- Destroying data
- Migrations that lie
- Transactions
- Schema and types
- Queries
- Tests
- Errors and logs

## Destroying data

| Mistake | What happens | Do instead |
| --- | --- | --- |
| `drizzle-kit push` (or `--force`) against a database that matters | Columns and tables dropped with no file, no review, no history | `generate`, review, the deploy step ([migrations.md](migrations.md)) |
| Running a reset, a push, a seed with `reset()` or a "throwaway" check against a database the task did not create | The real data is the throwaway; tables are wiped | Work only on a database the task created; the kit configuration names no database |
| Migrating SQLite with `foreign_keys = ON` | A generated rebuild deletes every child row with ON DELETE CASCADE | The deploy step's own connection with foreign keys off ([migrations.md](migrations.md)) |
| Copying the live `app.db` as a backup | The copy misses what is in the WAL | `VACUUM INTO` ([sqlite.md](sqlite.md)) |
| Dropping the old column in the same release that stops using it | The previous release, still running or rolled back to, fails | Expand and contract ([zero-downtime.md](zero-downtime.md)) |

## Migrations that lie

| Mistake | What happens | Do instead |
| --- | --- | --- |
| Editing a migration that was applied somewhere | The migrator never runs it again; databases differ silently | A new migration; `migration-audit.ts --db`, `--base` |
| Taking exit 0 of `drizzle-kit generate` as success | Without a terminal it stopped at a rename question and wrote nothing | Check that a file appeared; `schema-drift.ts` |
| Two statements in one hand-written chunk | The `bun:sqlite` migrator runs the first, records the migration as applied | `--> statement-breakpoint` between statements |
| Keeping a branch's migration with an older time after merging | The 0.45 migrator skips it on every database that applied the newer one | Delete it and generate again after the merge; keep hand-written SQL first |
| `CREATE INDEX CONCURRENTLY` in a migration | Postgres refuses it in the migrator's transaction; the whole batch rolls back | A separate step ([zero-downtime.md](zero-downtime.md)) |
| A table declared but not exported | Left out of the migration without a warning | Export every table ([schema-and-types.md](schema-and-types.md)) |
| `migrate()` at import or in every instance's startup | Every test and script migrates; instances race (no lock) | One deploy step |

## Transactions

| Mistake | What happens | Do instead |
| --- | --- | --- |
| `async` callback in a `bun:sqlite` transaction | Commits at the first `await`; a later error rolls nothing back | A synchronous callback ([transactions.md](transactions.md)) |
| A builder inside a synchronous transaction without `.run()` | Nothing is sent, nothing reports it | End each in `.run()`, `.all()`, `.get()` |
| DEFERRED write transactions on SQLite | `SQLITE_BUSY_SNAPSHOT` at once, `busy_timeout` ignored | `behavior: "immediate"` |
| Load, change, save without a version | The second save overwrites the first | The version column |
| An HTTP call or an email inside a transaction | Locks held for the call; not undone by a rollback | After the commit, from an outbox |

## Schema and types

| Mistake | What happens | Do instead |
| --- | --- | --- |
| `text({ enum })` without a CHECK | Any text is stored | CHECK over the literal list ([modelling.md](modelling.md)) |
| `check("c", inArray(col, list))` | The migration holds `?` in the CHECK | Literal SQL in the CHECK |
| `real` for money | Sums drift | Integer minor units and a currency |
| `timestamp` without time zone on Postgres; `mode: "timestamp"` on SQLite | Instants read differently per server; milliseconds lost | `withTimezone: true`; `timestamp_ms` |
| Trusting `.$type<T>()` on a JSON column | Any JSON is typed as `T` | Parse with Zod in the adapter |
| Row types in the domain, the API or the UI | Every migration changes them; new columns leak | Map in the repository ([repositories.md](repositories.md)) |
| Writing for the 1.0 documentation in a 0.45 project | `defineRelations`, `drizzle-orm/zod` do not exist | Read the installed version ([drizzle-1.md](drizzle-1.md)) |

## Queries

| Mistake | What happens | Do instead |
| --- | --- | --- |
| A query per item of a list | N+1 round trips | `inArray`, a join, `with` ([queries.md](queries.md)) |
| OFFSET pages | Slow deep pages, shifted rows | Keyset with row values and an id tie-break |
| `sql.raw()` or a template literal with a value | Injection | The `sql` template ([security.md](security.md)) |
| An index "for later" | Slower writes, no faster reads | An index per named query, checked in the plan ([performance.md](performance.md)) |

## Tests

| Mistake | What happens | Do instead |
| --- | --- | --- |
| A mocked query builder | Wrong SQL passes | A real database per test file ([testing.md](testing.md)) |
| A test database made with `push` | A migration that fails in production passes | The migrations build the test database |
| Tests that share seeded rows | One changed row breaks unrelated tests | Each test makes its own rows |
| A law with no seeded fault | It may pass on anything | Run it once on a fault it must catch |

## Errors and logs

| Mistake | What happens | Do instead |
| --- | --- | --- |
| Reading `error.code` of a `Bun.SQL` error for the SQLSTATE | It is `ERR_POSTGRES_SERVER_ERROR`; the SQLSTATE is in `errno` | `e = error.cause ?? error`, then `typeof e.errno === "string" ? e.errno : e.code` ([postgres.md](postgres.md)) |
| Parsing the message to find a duplicate | Breaks with the driver | `ON CONFLICT DO NOTHING RETURNING` |
| Sending or logging the message of `DrizzleQueryError` | Parameters, tokens included, leave the process | Log the code and the constraint name |
| `logger: true` in production | Every parameter of every query in the log | Off, or a logger without parameters |
