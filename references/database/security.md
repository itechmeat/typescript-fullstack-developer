# Security: parameters, privileges, secrets

Read this when a query takes input from outside, when database roles,
files or connection strings are set up, and before an error or a query
log leaves the process. Facts checked on drizzle-orm 0.45.4 with
`bun:sqlite` (Bun 1.5.0) and PGlite 0.6.4; Postgres roles were read in
the documentation. HTTP borders, the error shape of an API and
authentication are other topics (`hono`, `zod`).

## Contents

- Every value is a parameter
- Identifiers and sort orders
- LIKE patterns
- Least privilege
- Secrets and what leaves the process
- Data of other users

## Every value is a parameter

1. **The `sql` template and the builder bind every `${value}` as a
   parameter**: `sql\`${t.name} LIKE ${term}\`` sends `LIKE ?` with
   `term` beside it (read with `toSQL()`). No escaping is needed, and none
   should be added.
2. **`sql.raw(text)` puts text into the statement as SQL.** It takes
   constant text only, never a value from a request, a file or another
   system. `sql.raw(\`... ${name}\`)` is an injection.
3. The same holds for the clients under Drizzle: `Bun.SQL`'s
   `sql.unsafe(text, params)` takes constant text with the values in
   `params`; `bun:sqlite`'s `client.query(text)` takes `?` or `$name`
   placeholders, never a template literal with values.
4. `scripts/database/db-scan.ts` reports `sql.raw()`, `unsafe()`, `run`,
   `query`, `prepare`, `exec` and `execute` with a string built inside the
   call. A variable, `.concat()` or `.join()` passed to them is not seen:
   search for `sql.raw(` and `unsafe(` by hand.
5. **A statement that takes no parameters** (`CREATE FUNCTION`, `SET`, `COPY`)
   gets its value through `escapeLiteral()` of `pg`, and only in a plain place. Write the
   quotes around it and the call in one text: when a constant opens the quotes, neither a
   reader nor `db-scan.ts` can tell the place, and the scan reports the call.
   Inside `'...'` the quotes of the call end the text, and in a `$$` body a
   value with `$$` ends the body: in both a hostile value dropped a table (run
   with `pg` 8.23.1 on PGlite 0.6.4). A comment of SQL does not hold it either.
   Build the body as a string, with each value in it through
   `escapeLiteral()`, and pass the whole body through `escapeLiteral()` again.

## Identifiers and sort orders

A table or column name cannot be a parameter. When a request chooses one
(a sort field, a filter column):

1. Map the request's word to a column through a fixed object, and refuse
   any other word at the border:
   ```ts
   const SORTS = { created: invoices.createdAt, number: invoices.number } as const;
   const column = SORTS[query.sort]; // query.sort parsed as z.enum(["created", "number"])
   ```
2. `sql.identifier(name)` quotes a name so it cannot break out of the
   statement, but it lets the caller name any table. Use it only on names
   from such a list.
3. `scripts/database/db-scan.ts` reports a name that comes from a variable
   as the warning `string-built-name`, and nothing when the name comes from
   literals of the same file. A constant in capitals is trusted, unless the
   file fills it from a parameter or a call.

## LIKE patterns

A parameter cannot break the statement, but `%` and `_` inside it are
still wildcards: a search for `100%` matched `1000` too (run). Escape
them and name the escape character:

```ts
const escapeLike = (term: string) => term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
db.select().from(t).where(sql`${t.name} LIKE ${`%${escapeLike(term)}%`} ESCAPE '\\'`);
```

## Least privilege

1. **Postgres: two roles at least.** The migration role owns the tables
   and runs DDL; the deploy step alone uses it. The application role may
   SELECT, INSERT, UPDATE and DELETE on its tables, owns nothing, cannot
   create or drop, and is not a superuser. An injection or a bug in the
   application then cannot drop a table or read another schema. A third,
   read-only role serves reports and audits
   (`migration-audit.ts --db` only reads).
2. Set the timeouts on the application role ([postgres.md](postgres.md)).
3. **SQLite: the file is the permission.** The database file, its `-wal`
   and `-shm`, and its backups belong to the service user with mode 600,
   outside any folder a web server serves. `VACUUM INTO` gives its copy the
   umask, not the mode of the database (run): create the target empty with
   mode 600 first, as `templates/database/migrate.ts` does. Tools that only read open it
   with `readonly: true`.

## Secrets and what leaves the process

1. **The connection string is a secret**: read from the environment,
   parsed once at start (the topic `zod`), never in the repository, in a
   test fixture committed with real credentials, or in a log.
2. **Errors carry data.** The message of `DrizzleQueryError` in 0.45.4
   holds the statement and its parameters (run: `params:
   x,s3cr3t-token`). A message of a constraint error names the table and
   the column. Neither leaves the adapter: `databaseErrors()` of
   `templates/database/database-error.ts` wraps every method of a
   repository and throws a `DatabaseError` with the operation, the code
   and the constraint name, without the original as its cause. The API
   answers with its one error shape. The redaction of the topic
   `observability` is the second wall, for the adapter that forgot this.
3. **The query logger prints parameters.** `drizzle({ logger: true })`
   printed `-- params: ["100%"]` with every query (run). Keep it off in
   production, or give it a logger that drops the parameters.
4. A backup holds everything the database holds: store and delete it with
   the same care.

## Data of other users

The repository adds the owner to every query of user data
(`where account_id = ?` from the authenticated caller), so a caller cannot
forget it. An identifier that belongs to someone else is "not found", not
"forbidden", so ids do not reveal what exists. Who the caller is and what
they may do is decided outside the repository; the repository makes sure
the answer is applied to every statement.
