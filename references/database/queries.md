# Queries: the builder, relations, pages, upserts, batches, errors

Read this when a query is written or reviewed. Facts checked on
drizzle-orm 0.45.4 with `bun:sqlite` (Bun 1.5.0, SQLite 3.54.1), libSQL
(`@libsql/client` 0.18.0), `Bun.SQL` and PGlite 0.6.4 (PostgreSQL 19.0).
The working example is `templates/database/subject-repository.ts`.

## Contents

- The builder first, the sql template second
- Running a query
- Joins and relations
- N+1
- Pages by key
- Upserts
- Batch work
- Errors and what they carry

## The builder first, the sql template second

1. **Default: the SQL builder** (`db.select().from(t).where(...)`). It is
   typed from the schema, every value is a parameter, and it reads like the
   SQL it sends. `query.toSQL()` shows the statement and its parameters;
   read it when a result surprises.
2. **For what the builder lacks, the `sql` template inside the builder**:
   a row-value comparison, a function, a window. Every `${value}` in it is
   a parameter and every `${column}` a quoted name. The result has the
   type you give it (`sql<number>\`...\``), which nothing checks.
3. **Raw SQL as a whole statement** (`db.all(sql\`...\`)`) only for
   statements the builder cannot express at all, and its rows are parsed
   ([schema-and-types.md](schema-and-types.md)). Never `sql.raw()` with a
   value ([security.md](security.md)).
4. Choose columns when a table is wide or holds large text or JSON:
   `db.select({ id: t.id, number: t.number })`. Every column read is
   decoded and mapped.

## Running a query

1. A builder is lazy. On Postgres and libSQL it runs when awaited. On
   `bun:sqlite` it runs when awaited or when `.all()`, `.get()`, `.run()`
   or `.values()` is called; inside a transaction only the synchronous
   calls work ([transactions.md](transactions.md)). A builder that is
   neither awaited nor run sends nothing, and nothing reports it.
2. `.get()` returns `undefined` when no row matches (Drizzle maps the
   `null` of `bun:sqlite`).
3. `.run()` returns `{ changes, lastInsertRowid }` on `bun:sqlite`, but its
   type is `void`. Use `.returning()` to read what was written, on every
   driver.
4. `db.$count(table, where)` counts without loading rows.
5. A hot query is prepared once with placeholders:
   `db.select().from(t).where(eq(t.id, sql.placeholder("id"))).prepare()`,
   then `.get({ id })`. `bun:sqlite` also caches statements by their text
   (the topic `bun`).
6. `inArray(column, [])` becomes `where false`, and `notInArray(column, [])`
   matches every row (run). Decide what an empty list means before the
   query, not after.

## Joins and relations

1. **The builder's joins** (`innerJoin`, `leftJoin`) return one object per
   row, keyed by table: `{ invoices: {...}, accounts: {...} | null }` for a
   left join. Use them for flat results, filters over two tables and
   aggregates.
2. **Relational queries load a graph**:
   `db.query.invoices.findFirst({ where: eq(invoices.id, id), with: {
   lines: true } })`. On SQLite Drizzle 0.45 sends one statement, with the
   related rows built by `json_group_array` subqueries (read with
   `toSQL()`), so a graph is one round trip.
3. Relational queries need the relations in `drizzle({ schema })`, and
   each `many()` needs its `one()` ([schema-and-types.md](schema-and-types.md)).
4. Filter and sort the children inside `with` (`with: { lines: { orderBy:
   ... } }`) or sort in the mapper; the order of a JSON array built by a
   subquery is not promised without it.

## N+1

A query inside a loop runs once per item: a list of 50 invoices that loads
each account is 51 queries, and on Postgres 51 round trips.

1. Load the set once: `inArray(accounts.id, ids)`, a join, or a relational
   query with `with`.
2. Write in one statement: `insert(t).values(rows)`, not an insert per row.
3. `scripts/database/db-scan.ts` reports a query inside a loop, a
   `forEach` or a `map` body as `query-in-loop`. A loop whose item is the
   table of the query is not reported.

## Pages by key

**Default: keyset pagination.** Sort by a unique key (the sort column
plus the id), and ask for the rows after the last one seen:

```ts
db.select().from(invoices)
  .where(and(
    eq(invoices.accountId, accountId),
    sql`(${invoices.createdAt}, ${invoices.id}) < (${after.at}, ${after.id})`,
  ))
  .orderBy(desc(invoices.createdAt), desc(invoices.id))
  .limit(limit + 1)
```

1. **Write the comparison as row values.** On SQLite 3.54.1 the plan
   used the whole index: `SEARCH invoices USING INDEX
   invoices_account_created_idx (account_id=? AND (created_at,id)<(?,?))`.
   The same condition written as `or(lt(a), and(eq(a), lt(id)))` used the
   index for `account_id` only and filtered the rest (run with `EXPLAIN
   QUERY PLAN`).
2. The id breaks ties. Without it, rows with the same time are skipped or
   repeated at a page edge; the pagination law in
   `templates/database/subject-repository.test.ts` generates such ties.
3. Ask for `limit + 1` rows: the extra row says whether there is a next
   page, without a count.
4. The cursor is opaque to clients (encoded sort key and id) and the
   repository refuses a cursor it cannot decode. `after.at` is the stored
   value, not a `Date`: `createdAt.getTime()` on SQLite, where a `Date`
   throws. On Postgres a `Date` drops the microseconds and pages lose rows
   (run): give the sort column `precision: 3`, or carry `created_at::text`.
5. **Not OFFSET.** OFFSET reads and drops every skipped row, so page 1000
   costs a thousand pages, and a row inserted while a client pages shifts
   every later page by one. `db-scan.ts` reports `.offset(` as a warning.
   A screen that needs "jump to page 7" over a small set may use it.
6. **An endpoint that takes `?page=` already keeps it.** Clients use the
   number, and a cursor is a new contract for the owner to decide. An index
   in the order of the sort, with the id as its last column, makes the pages
   fast enough and stable. Name the cursor in the report.

## Upserts

1. `insert(t).values(v).onConflictDoUpdate({ target: t.id, set: { email:
   sql\`excluded.email\` } })`: `excluded` is the row that was proposed.
2. `onConflictDoNothing({ target: [t.accountId, t.number] }).returning()`
   returns an empty array when the row exists. That is a race-free "insert
   if absent" whose outcome needs no error parsing (the template's
   `add`).
3. The `target` must match a unique index or constraint exactly, column
   for column; a partial unique index also needs its condition: `targetWhere`
   in `onConflictDoUpdate`, `where` in `onConflictDoNothing`. On SQLite Drizzle
   0.45.4 writes invalid SQL for that `where` (run): leave the target out, which
   skips on any unique conflict.
4. An upsert that should not overwrite a newer row adds a condition:
   `setWhere: sql\`excluded.version > ${t.version}\``.

## Batch work

1. One multi-row insert beats many single ones. The limit is the number of
   parameters of one statement: Bun 1.5.0's SQLite accepts 250000 (its
   build; upstream SQLite's default is 32766), and Postgres fails above
   65535, postgres.js 4.3.0 already above 65533 (run: `ERR_POSTGRES_TOO_MANY_PARAMETERS` on `Bun.SQL`, a misleading
   "bind message has 464 parameter formats" on PGlite). Split by
   `floor(limit / columns)` rows.
2. On SQLite a long write transaction holds the only write lock: every
   other writer waits, up to `busy_timeout`, then fails. Chunk large
   writes into transactions of a few hundred milliseconds.
3. A backfill or a mass update runs in batches by key range, each its own
   transaction, and can stop and resume ([zero-downtime.md](zero-downtime.md)).
4. `db.batch()` exists for libSQL, D1 and some HTTP drivers, not for
   `bun:sqlite` (run: undefined). A synchronous transaction is the batch
   there.

## Errors and what they carry

Prefer a statement whose outcome is a value (`ON CONFLICT DO NOTHING
RETURNING`, an update with `RETURNING` and a version check) to parsing an
error. When an error must be mapped, read the driver's error:

| Driver (0.45.4) | What is thrown | Where the code is |
| --- | --- | --- |
| `bun:sqlite` | `SQLiteError` from `bun:sqlite`, not wrapped | `error.code`: `SQLITE_CONSTRAINT_UNIQUE`, `_FOREIGNKEY`, `_CHECK`, `_NOTNULL`, `_PRIMARYKEY`; `_TRIGGER` for a delete that ON DELETE RESTRICT refuses |
| libSQL | `DrizzleQueryError` | `error.cause.code` `SQLITE_CONSTRAINT`, `error.cause.extendedCode` `SQLITE_CONSTRAINT_PRIMARYKEY` |
| `Bun.SQL` (Postgres) | `DrizzleQueryError` | `error.cause.errno` is the SQLSTATE (`23505`), `error.cause.code` is `ERR_POSTGRES_SERVER_ERROR`, `error.cause.constraint` the name |
| PGlite, `pg` | `DrizzleQueryError` | `error.cause.code` is the SQLSTATE, `error.cause.constraint` the name |
| `postgres` (postgres.js) | `DrizzleQueryError` | `error.cause.code` is the SQLSTATE, `error.cause.constraint_name` the name |

1. Read `error.cause ?? error`, then the code of that driver: an error of
   COMMIT on Postgres has no `DrizzleQueryError` around it (run). A check
   written for one driver misses the others: the SQLSTATE is in `errno` on
   `Bun.SQL` and in `code` on the others. A lost connection has a number in
   `errno` (`-111`) and its name in `code`: take `errno` only when it is a string.
2. The message of `DrizzleQueryError` in 0.45.4 holds the statement and
   every parameter (run: `params: x,s3cr3t-token`). Never send it to a
   client or into a log: the adapter turns it into an error without
   parameters, `databaseErrors` ([security.md](security.md)).
3. SQLite names a CHECK in the message (`CHECK constraint failed:
   invoices_amount_nonnegative`), lists the columns for UNIQUE and NOT NULL
   (`UNIQUE constraint failed: accounts.email`) and names nothing for a
   foreign key; Postgres gives the name in `constraint`. Map by the name where
   there is one.
