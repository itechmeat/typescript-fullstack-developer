# Performance: plans, indexes and the cost of the ORM

Read this when a query is slow, before an index is added or removed, and
when a hot path goes through the ORM. Facts checked on SQLite 3.54.1
(Bun 1.5.0) with drizzle-orm 0.45.4; Postgres EXPLAIN was read in the
PostgreSQL 19 documentation. Measure before and after every change; a
plan or a timing is the evidence, not the intention.

## Contents

- Read the plan
- Indexes
- The cost of the ORM
- Round trips and batches
- What not to do

## Read the plan

**SQLite.** Prefix the statement with `EXPLAIN QUERY PLAN`. With
Drizzle, take the statement and its parameters from `toSQL()`:

```ts
const query = db.select().from(invoices).where(...).orderBy(...).limit(10);
const { sql: text, params } = query.toSQL();
console.log(client.query(`EXPLAIN QUERY PLAN ${text}`).all(...(params as never[])));
```

| Line in the plan | Means |
| --- | --- |
| `SEARCH t USING INDEX i (a=? AND (b,c)<(?,?))` | The index serves every condition in the brackets |
| `SEARCH t USING INDEX i (a=?)` | The index serves `a` only; the rest is filtered row by row |
| `SCAN t` | Every row of the table is read |
| `USE TEMP B-TREE FOR ORDER BY` | The rows are sorted after reading: no index gives the order |

Read the plan again after the change. A join in place of a query per row
often leaves `SCAN` and `USE TEMP B-TREE` as they were, and on a database
in the same process those two are the larger part of the time. When the
measured time did not fall, the cause is still there: do not report it as
fixed.

Measure the far page too. With `OFFSET`, a join is made for each skipped row
before it is dropped: row 10,000 of an indexed table took 3.2 ms with the join
and 0.2 ms when the page was selected first (SQLite, 200,000 rows, run). Select
the page in a subquery and join its rows, or load the set with `inArray`.

Run on the template's table: the row-value condition of the page query
used the whole index, the same condition written with `or()` and `and()`
used only its first column ([queries.md](queries.md), pages by key).

**Postgres.** `EXPLAIN (ANALYZE, BUFFERS) <statement>` runs the statement
and shows the time and the rows of each step; in PostgreSQL 19 BUFFERS is
included by default with ANALYZE. **ANALYZE executes the statement**: for
an INSERT, UPDATE or DELETE, run it inside `BEGIN; ... ROLLBACK;`
(documentation). Compare the estimated and the actual rows: a large gap
means stale statistics (`ANALYZE table`) or a condition the planner cannot
estimate.

## Indexes

1. An index serves a query you can name ([modelling.md](modelling.md)).
   Equality columns first, then the range or sort columns, then the
   tie-break: `(account_id, created_at, id)`.
2. A query that reads few columns can be answered from the index alone
   when the index holds them all (a covering index). Worth it for the
   hottest query of a large table, not by default.
3. A partial index (`.where(sql\`...\`)`) for a small, hot subset (open
   tasks among millions of closed ones), and for UNIQUE with soft deletion.
4. After creating indexes: `PRAGMA optimize` on SQLite (the documentation
   recommends it after schema changes), `ANALYZE` on Postgres if the table
   changed a lot.
5. Every index costs on every write and in space. Look for indexes no plan
   uses and remove them.
6. On a large Postgres table an index is built CONCURRENTLY, outside the
   migrator ([zero-downtime.md](zero-downtime.md)).

## The cost of the ORM

Measured on one machine (Bun 1.5.0, a point lookup by primary key on a
1000-row SQLite table, 50000 runs, averages):

| Way | Time per query |
| --- | --- |
| `bun:sqlite` statement from `client.query()` (cached) | 3.5 µs |
| Drizzle builder, built on every call | 35.7 µs |
| Drizzle prepared statement with `sql.placeholder` | 6.7 µs |
| Drizzle relational `findFirst` | 78.3 µs |

1. For a point lookup on SQLite, building the query costs ten times the
   query itself. On a request that runs a few queries this does not
   matter; on a hot path or in a loop, **prepare the statement once**
   (`.prepare()` at module level, placeholders for the values).
2. Relational queries cost more than joins of the builder: JSON is built
   in SQL and parsed again in JavaScript. Use them to load a graph in one
   round trip, not for single rows on a hot path.
3. Every selected column is decoded and mapped (a `Date` per timestamp).
   Select the columns the caller needs on wide tables and in lists.
4. On Postgres the round trip dominates: one query instead of N matters
   far more than the build cost.

## Round trips and batches

1. N+1 is the most common slow query: one query per item of a list.
   Load the set with `inArray`, a join or `with` ([queries.md](queries.md)).
2. Insert many rows in one statement, within the parameter limit of the
   database; on SQLite in one transaction, chunked so the write lock is
   held briefly.
3. Count with `db.$count()` or `count(*)`, never by loading rows; ask for
   `limit + 1` instead of counting to know whether a next page exists.

## What not to do

1. Add an index because a column "will be searched". Add it when a query
   searches it, and read the plan.
2. Raise `busy_timeout` to hide writes that queue: shorten the
   transactions first ([sqlite.md](sqlite.md)).
3. Cache query results in the application before the query has an index
   and a plan that serves it.
4. Replace the ORM with raw SQL for speed without a measurement; the
   prepared statement closes most of the gap.
