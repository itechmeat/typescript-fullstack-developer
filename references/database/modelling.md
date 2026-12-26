# Modelling: keys, constraints, types and indexes

Read this when a table, a column, a constraint or an index is added or
changed. Facts checked on drizzle-orm 0.45.4, drizzle-kit 0.31.11, SQLite
3.54.1 (Bun 1.5.0) and PostgreSQL 19.0 (PGlite 0.6.4). The working
example is `templates/database/schema.ts`.

## Contents

- Keys and identifiers
- Foreign keys
- Constraints are the first line of the invariants
- Nullability
- Closed sets
- Money
- Time
- JSON columns, and when not
- Soft deletion
- Audit columns
- Indexes come from queries

## Keys and identifiers

1. **Default: a UUIDv7 made by the application**, `Bun.randomUUIDv7()`,
   stored as `text` on SQLite and `uuid` on Postgres. The application has
   the identity before the insert (the domain can refer to it, a retry can
   reuse it), the values sort by creation time, so the primary key index
   grows at its end, and an outside party cannot count or guess records.
2. Postgres has `uuidv7()` as a column default since version 18 (run on 18.7).
   Do not rely on it as the source: an insert that forgets the identity
   then succeeds silently, and the SQLite tests take another path.
3. An integer key (`integer().primaryKey()`, an alias of the rowid in
   SQLite; `integer().generatedAlwaysAsIdentity()` on Postgres) is fine for
   a table that no URL, API or export ever shows. A sequential number in a
   URL reveals the count of records and invites enumeration.
4. A natural key (an email, an invoice number) is a UNIQUE constraint,
   not the primary key: natural keys change, and every reference to them
   would change too.
5. Brand the identifier in the domain (`InvoiceId`), not in the schema.
   The adapter checks and brands when it maps a row.

## Foreign keys

1. **Declare every reference** with `.references(() => parent.id, {
   onDelete })`. A reference only in code breaks the first time a parent
   is deleted by another path.
2. **Choose ON DELETE on purpose:**

   | Relation | ON DELETE | Example |
   | --- | --- | --- |
   | A part of the aggregate | `cascade` | invoice lines of an invoice |
   | A record with its own history | `restrict` | invoices of an account |
   | An optional link | `set null` | the last editor of a document |

3. **SQLite enforces foreign keys only when the connection says so:**
   `PRAGMA foreign_keys = ON` on every connection, which
   `templates/database/db.ts` does. Bun opens connections with it off.
   libSQL (`@libsql/client` 0.18.0) turns it on itself.
4. **Index the referencing columns.** Neither SQLite nor Postgres makes
   that index. Without it, every delete of a parent scans the child table,
   and so does every join from parent to children. A composite unique
   index that starts with the column serves too
   (`invoice_lines_invoice_position_unique`).

## Constraints are the first line of the invariants

A rule a row must keep belongs in the database, where no code path,
script or hand-written fix can skip it. The domain checks again, earlier
and with better words; the constraint is what holds when the domain was
bypassed.

1. NOT NULL by default. A nullable column needs a reason (below).
2. CHECK for ranges and formats: `typeof(amount_minor) = 'integer' AND
   amount_minor >= 0` (without `typeof` SQLite stores 1.5 and 'abc', run),
   `currency GLOB '[A-Z][A-Z][A-Z]'`, `date(due_on) IS due_on` (refuses
   `2026-02-30` on SQLite), `length(description) BETWEEN 1 AND 500`.
3. CHECK across columns for a rule of a state:
   `status <> 'paid' OR paid_at IS NOT NULL`.
4. **A CHECK holds literal SQL.** `check("c", inArray(t.status, list))`
   makes drizzle-kit 0.31.11 write `CHECK("t"."status" in (?, ?))` into the
   migration. Write the condition in the `sql` template with no `${value}`
   other than columns. `scripts/database/db-scan.ts` reports a filter function
   there, `migration-audit.ts` the `?` or `$1` in the generated CHECK.
5. Name every constraint and index. A test and a log say with it which rule
   refused ([queries.md](queries.md) has what each driver gives).
6. A test proves each constraint with a pair: the edge that is accepted
   and the near miss that is refused (`templates/database/subject-repository.test.ts`, R4).

## Nullability

1. NULL means "not known" or "does not apply", never "empty". An empty
   list is a table with no rows, an empty text is `''` if it is allowed at
   all.
2. A column that is null in some states and not in others is a state rule:
   tie it to the status with a CHECK, or move the state's data into its
   own table.
3. `exactOptionalPropertyTypes` meets nullability at the insert type: a
   nullable column is an optional key whose value may be `null`. Drizzle's
   type also accepts `undefined`, which means "not given": write `null`.

## Closed sets

**Default: `text` with a CHECK over the literal list, and the list as a
`const` array in TypeScript.** The TypeScript side is
`text("status", { enum: STATUSES })`, which types the column and nothing
more: run on SQLite, `'archived'` was stored without complaint until the
CHECK was added. A test inserts each value of the array and one near miss,
so the two lists cannot drift apart.

Postgres `pgEnum` is the alternative this folder does not use. Run on
PostgreSQL 19: a value added by `ALTER TYPE ... ADD VALUE` cannot be used
in the same transaction ("unsafe use of new value"), and dropping a value
is not implemented. Changing a CHECK is an ordinary migration.

## Money

1. **Integer minor units with the currency beside them**:
   `amount_minor integer` and `currency text` with a CHECK. Never `real`
   or `double precision`: binary floats cannot hold 0.1, and sums drift.
   The first migration of the templates holds that mistake and the next four
   repair it.
2. The number of decimal places differs by currency (JPY has none). Keep
   the scale in the domain's table of currencies, not in the column.
3. On Postgres, `bigint({ mode: "number" })` reads as a JavaScript number
   and is exact only up to 2^53; above that it is rounded without an
   error (run on PGlite). Use `mode: "bigint"` for ledgers that can exceed
   it.
4. `numeric` is exact and slow; use it for rates and quantities with a
   fixed scale. Not the Postgres `money` type: its output depends on
   `lc_monetary`, and a restore into a database with another setting
   misreads it (PostgreSQL 19 documentation).
5. An amount below the minor unit, such as the cost of one API call, is an
   integer in a smaller fixed unit that the name says (`cost_micro_usd`), or
   `numeric` on Postgres. An estimate that nobody is billed from may stay a
   float, with `db-scan-ignore float-money: <why>` on its line.

## Time

1. **An instant**: on SQLite `integer({ mode: "timestamp_ms" })`, which
   stores milliseconds and maps to a `Date`. `mode: "timestamp"` stores
   seconds and drops the milliseconds (run: `12:00:00.789` came back as
   `12:00:00.000`). On Postgres `timestamp({ withTimezone: true })`, which
   stores an instant; `timestamp` without it stores a wall-clock time with
   no zone.
2. **A date without a time** (a due date, a birthday): ISO text
   `YYYY-MM-DD` with `CHECK (date(x) IS x)` on SQLite; `date({ mode:
   "string" })` on Postgres. With `mode: "date"` the value comes back as a
   `Date` at midnight UTC, which a formatter in New York shows as the day
   before (run: `2026-03-01` printed as `2/28/2026`).
3. A wall-clock time in a place (a meeting at 09:00 in Berlin) is the
   local date and time plus the IANA zone name, in two columns.
4. The time comes from a clock passed to the adapter, not from a database
   default, so a test can fix it.

## JSON columns, and when not

Use a JSON column (`text({ mode: "json" })` on SQLite, `jsonb` on
Postgres, declared as [postgres.md](postgres.md) says) only when all of these hold: the database never filters, joins,
sorts or constrains on what is inside, one writer owns the shape, and the
value is read and written whole (settings of a user, a raw payload kept
for audit).

1. `.$type<T>()` changes the type and checks nothing. A row holding
   `{"wrong": true}` came back typed as `{ n: number }` (run). Parse the
   value with a Zod schema in the adapter on read; the topic `zod` names
   this border.
2. Stored JSON changes shape over time: version it, as the topic `zod`
   says for stored data.
3. Not JSON: a list of references (a table with foreign keys), a field
   that a query filters on (a column, with an index), anything with an
   invariant (columns with constraints).

## Soft deletion

**Default: no soft deletion.** Delete the row; keep what must be kept in
an archive or history table written in the same transaction.

Soft deletion (`deleted_at`) costs on every path: each query must filter
it (a forgotten filter shows deleted data), ON DELETE actions do not fire,
and a UNIQUE constraint still counts deleted rows. When a requirement
names it (undo, legal hold):

1. Filter `deleted_at IS NULL` in the repository only, never in callers.
2. Make each UNIQUE a partial unique index:
   `uniqueIndex("x").on(t.email).where(sql\`${t.deletedAt} IS NULL\`)`
   (supported on SQLite and Postgres).
3. Say in the specification when a soft-deleted row is purged for good.

## Audit columns

1. `created_at` and `updated_at`, NOT NULL, set by the adapter from the
   injected clock.
2. `version integer NOT NULL DEFAULT 1` on every aggregate that two
   writers can change: it carries optimistic concurrency
   ([transactions.md](transactions.md)).
3. Who changed it (`updated_by`) only when a requirement asks; "what
   changed" is a history table, not more columns.

## Indexes come from queries

1. List the queries of the table first (the repository is that list),
   then give each frequent one an index whose leading columns are its
   equality filters, followed by its range or sort columns:
   `(account_id, created_at, id)` serves "the invoices of one account,
   newest first, by page".
2. A UNIQUE constraint is also an index; do not add a second one on the
   same columns.
3. Every index slows every write of the table and takes space. An index
   that no query uses is removed.
4. Check the plan, not the intention: [performance.md](performance.md).
