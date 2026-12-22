# Schema and types: one source, and where the row type stops

Read this when types or Zod schemas are derived from tables, when
relations are declared, or when a row type is about to be used outside
the adapter. Facts checked on drizzle-orm 0.45.4, drizzle-kit 0.31.11,
drizzle-zod 0.8.3 and Zod 4.6.7 under TypeScript 7.1.2.

## Contents

- One source
- Row types
- Zod schemas from tables
- Where the row type must stop
- Relations
- Names and files

## One source

The Drizzle schema is the source of four things, and none of them is
written by hand a second time:

| Derived | How | Written by hand, it |
| --- | --- | --- |
| The tables in the database | `drizzle-kit generate` writes the migration | Drifts from the code: a column the types promise is missing |
| Row types | `typeof table.$inferSelect`, `$inferInsert` | Lies after the next migration |
| Zod schemas of a border | `createInsertSchema(table)` and friends | Accepts what the table refuses |
| Relational query types | `relations()` passed to `drizzle({ schema })` | Not possible: the builder infers them |

`scripts/database/schema-drift.ts` reports a schema that no migration
holds.

## Row types

1. `typeof invoices.$inferSelect` is the row a query returns,
   `$inferInsert` what an insert takes (columns with a default or nullable
   ones are optional).
2. A selection with chosen columns, `db.select({ id: t.id })`, is typed
   from that object; a relational query (`db.query.invoices.findFirst({
   with: { lines: true } })`) is typed with its relations.
3. Raw SQL is not typed: `db.all<T>(sql\`...\`)` asserts `T` and checks
   nothing. Parse such rows with a Zod schema; the topic `zod` names
   "database row from raw SQL" as a border with `parse`.
4. `text({ mode: "json" }).$type<T>()` asserts `T` for a JSON column and
   checks nothing either ([modelling.md](modelling.md), JSON).

## Zod schemas from tables

drizzle-zod 0.8.3 works with Zod 4.6.7 (run):

```ts
import { createInsertSchema } from "drizzle-zod";
import { invoices } from "./schema.ts";

export const NewInvoiceRow = createInsertSchema(invoices, {
  number: (schema) => schema.min(1).max(40),
  amountMinor: (schema) => schema.int().nonnegative(),
}).omit({ id: true, version: true, createdAt: true, updatedAt: true });
```

1. `createSelectSchema`, `createInsertSchema` and `createUpdateSchema`
   return `z.object` schemas. A `text({ enum })` column becomes `z.enum`,
   a `timestamp_ms` column `z.date()`, a column with a default is optional
   on insert, and every column is optional on update.
2. The second argument refines a column with a function of its schema.
   The CHECK constraints of the table are not read: a refinement repeats
   each one the border must enforce, so a bad request is refused with a
   message before it reaches the database.
3. The result is a `z.object`: unknown keys are stripped (an `id` sent by
   a client was dropped silently, run). The topic `zod` decides the object
   mode of each border.
4. Drizzle 1.0 moves these functions into `drizzle-orm/zod`
   ([drizzle-1.md](drizzle-1.md)).

**When a table schema may be the border schema.** For a part of the
system that only stores and returns what it is given (the topic
`methodology` calls it plain CRUD), the insert schema of the table with
`.omit()` of what the server sets is the border schema. For an aggregate
with rules, the border schema is the input of the domain operation; it
is written in the topic `zod` and may share nothing with the table.

## Where the row type must stop

The row type is the adapter's own. It stops at the repository:

1. **Not in the domain.** A domain type named after a table, with
   `createdAt: Date` and `accountId: string` where the domain has
   `AccountId`, ties the model to storage: the next migration becomes a
   change of the domain. The adapter maps rows to domain types
   ([repositories.md](repositories.md)).
2. **Not in an API response.** A response typed as a row sends every new
   column to every client, secrets included, the day the column is added.
   The response has its own schema.
3. **Not in UI props.** The same reason, one layer further.
4. `scripts/database/db-scan.ts` reports an import of the schema,
   `drizzle-orm` or `bun:sqlite` from a folder named `domain`.

## Relations

1. `relations()` (drizzle-orm 0.45) describes how tables connect for the
   relational query API only. It creates no foreign key: the foreign key
   is `.references()` on the column. Declare both.
2. Pass the module with the tables and the relations to `drizzle({ client,
   schema })`. Without `schema`, `db.query` has no tables.
3. `one()` takes `fields` and `references` on the side that holds the
   foreign key; `many()` needs the matching `one()` on the other table.
4. Relational queries v1 are removed in Drizzle 1.0, which uses
   `defineRelations()` ([drizzle-1.md](drizzle-1.md)). Code that loads
   graphs through the repository changes in one place when that comes.

## Names and files

1. **Write the database name of every column**: `text("account_id")` for
   the key `accountId`. Drizzle 0.45 can derive names from a `casing`
   option, but it must be set alike in `drizzle()` and in the kit
   configuration, and Drizzle 1.0 replaces that option. Explicit names
   survive both.
2. **The kit sees only exported tables.** A table that is declared but not
   exported is left out of the migration without a warning (run). Export
   every table and relation from the schema module.
3. One `schema.ts` per database, or a folder the kit configuration names
   (`schema: "./src/db/schema"`). The kit loads the schema with its own
   loader: imports of the schema module must not start servers or read the
   environment.
4. The schema may import a `const` list from the domain (the statuses in
   `templates/database/schema.ts` come from the port): the adapter depends
   on the domain, never the reverse.
