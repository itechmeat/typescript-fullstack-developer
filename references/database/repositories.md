# The repository: an adapter behind a port of the domain

Read this when code loads or saves domain data, when a handler is about
to query the database itself, or when a repository is tested. The domain
model (values, aggregates, invariants, the three steps of a use case)
belongs to the topic `methodology`; this file is the database side of
its port. The working example is `templates/database/subject-port.ts`
with `templates/database/subject-repository.ts`, checked on drizzle-orm
0.45.4 and Bun 1.5.0.

## Contents

- Port and adapter
- What the port promises
- Mapping rows to the domain and back
- Refusals are values
- The law of a repository
- Mistakes

## Port and adapter

1. **The domain declares the port**: an interface in domain words
   (`InvoiceRepository` with `get`, `add`, `save`, `listByAccount`),
   importing nothing of the database.
2. **The adapter implements it** with Drizzle, in a module next to the
   schema. Only the composition root (the start of the server, the test
   fixture) chooses the adapter and gives it the database, the clock and
   the source of identifiers.
3. Handlers and use cases receive the port, never `db`. A handler that
   queries the database itself spreads rows, SQL and transactions into the
   HTTP layer, and the next change touches every handler.
4. A part of the system with no rules (store and return a form) may skip
   the domain types and use the table's row in its adapter, as the topic
   `methodology` says; it still goes through a repository, so the
   database stays in one place.

## What the port promises

1. **Load and save one aggregate whole.** `save(invoice)` writes the
   invoice and its lines in one transaction. No `update(id, partial)`: it
   bypasses every rule of the aggregate.
2. **Promises, also over a synchronous driver.** The adapter on
   `bun:sqlite` runs synchronously inside `async` functions; an adapter on
   Postgres fits the same port.
3. **Queries the use cases need, named for them** (`listByAccount`), not
   a generic `find(where)` that lets callers build SQL by other means.
4. Pages by key: the port returns `{ items, next }` with an opaque cursor
   ([queries.md](queries.md)).

## Mapping rows to the domain and back

1. **Rows stay in the adapter.** `toInvoice(row, lines)` builds the domain
   type; the save path builds rows from it.
2. **The adapter checks what the domain promises** when it reads: brands
   (`isInvoiceId`), ranges (`isMinorUnits`), formats (`isIsoDate`). The
   database wrote these values, so a failure is a bug or a missed
   migration: it throws with what was wrong, it is not a refusal.
3. JSON columns are parsed with their Zod schema here
   ([modelling.md](modelling.md)).
4. Order is explicit: lines are sorted by `position` in the mapper, not
   trusted to the order of a JSON array.
5. The clock and the identifiers come in as dependencies (`now`, `newId`):
   the adapter writes `createdAt`, `updatedAt`, `version` and ids, so the
   domain never does I/O for them and a test fixes them.

## Refusals are values

The port returns `{ ok: false, refusal }` for outcomes the specification
names, and throws only for bugs and broken infrastructure:

| Refusal | How the adapter knows, without parsing an error message |
| --- | --- |
| `duplicate-number` | `ON CONFLICT (account_id, number) DO NOTHING RETURNING` returned no row |
| `stale-version` | The update with `WHERE id = ? AND account_id = ? AND version = ?` returned no row, and the row exists |
| `not-found` | The same update returned no row, and the account has no such invoice |
| `unknown-account` | The insert threw a `SQLiteError` with code `SQLITE_CONSTRAINT_FOREIGNKEY` |

A constraint error is mapped by its code only where no statement can
return the outcome as a value ([queries.md](queries.md), errors).

Every other failure of the database leaves as a `DatabaseError`
(`templates/database/database-error.ts`): what the driver or Drizzle threw
holds the parameters of the query ([security.md](security.md)). Wrap each
method in `databaseErrors("<repository>.<method>", ...)`.

## The law of a repository

A repository's contract is a set of "for every" statements, so it gets
laws, run against a real database ([testing.md](testing.md)):

1. **Round trip**: for every valid new aggregate, `get` after `add`
   returns it as given, with an identity and version 1. It catches a
   mapper that drops, renames, rounds or reorders a field.
2. **Pages cover the set**: for every set of rows (with ties in the sort
   key) and every page size, walking the pages returns each row exactly
   once, in order. It catches `<=` for `<`, a missing tie-break, a cursor
   that encodes the wrong row.
3. **Lost update**: two saves of one loaded copy: the first succeeds, the
   second is refused.

Each law is a factory that takes the repository, so it runs once on the
real one and once on a seeded fault that it must catch
(`templates/database/subject-repository.test.ts`: lines returned in
reverse, the boundary item of a page repeated).

## Mistakes

| Mistake | Failure | Fix |
| --- | --- | --- |
| Handler queries `db` directly | SQL and transactions spread over the HTTP layer | Inject the port |
| Domain type is the row type | Every migration is a domain change; columns leak to the API | Map in the adapter |
| `update(id, partial)` on the port | Rules of the aggregate bypassed | Named operations in the domain, `save` of the result |
| Mock repository in the tests of the adapter | The SQL is never run | A real database per test file |
| Error text parsed to find a duplicate | Breaks with the driver or its version | `ON CONFLICT DO NOTHING RETURNING` |
| `new Date()` and `randomUUID()` inside the adapter | Tests cannot fix time and ids | Dependencies `now` and `newId` |
