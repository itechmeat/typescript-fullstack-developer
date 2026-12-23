# Data and storage: SQLite, SQL, Redis, S3

Read this when a Bun project stores data in SQLite, Postgres, MySQL,
Redis or S3-compatible storage. Facts checked on Bun 1.5.0 and
`@types/bun` 1.5.0. SQLite was run; Postgres, MySQL, Redis and S3 were
checked by types, error paths and the documentation, not against live
servers.

## Contents

- Which client
- `bun:sqlite`
- `Bun.SQL`: Postgres, MySQL, SQLite
- Redis
- S3
- Errors and fixes

## Which client

| Store | Built-in | Replaces | Keep the package when |
| --- | --- | --- | --- |
| SQLite, synchronous | `bun:sqlite` | `better-sqlite3`, `sqlite3` | The code must also run on Node unchanged |
| Postgres, MySQL, MariaDB, SQLite, async | `Bun.SQL`, `sql` | `pg`, `postgres`, `mysql2`, `mariadb` | GSSAPI auth, replication streams, PostGIS types, or a library that demands a `pg.Pool` |
| Redis 7.2+, Valkey | `Bun.redis`, `RedisClient` | `ioredis`, `redis` | Redis Cluster or Sentinel, or a typed MULTI/EXEC API |
| S3, R2, MinIO, GCS and similar | `Bun.s3`, `S3Client` | `@aws-sdk/client-s3` and its presigner | Bucket management, copy, tagging, versioning, or credential chains such as SSO and instance profiles |

An ORM may sit on top: Drizzle has `drizzle-orm/bun-sqlite` for
`bun:sqlite` and `drizzle-orm/bun-sql` for `Bun.SQL`.

## `bun:sqlite`

```ts
import { Database } from "bun:sqlite";

const db = new Database("app.db", { strict: true });
db.run("PRAGMA journal_mode = WAL;");
db.run("PRAGMA foreign_keys = ON;");
db.run("PRAGMA busy_timeout = 5000;");
const byId = db.query("SELECT id, name FROM users WHERE id = $id");
const user = byId.get({ id: 1 }); // the row, or null
```

1. **Open with `strict: true`.** Without it a misspelled named parameter
   binds `NULL` silently; with it the call throws `Missing parameter`.
2. **Turn on WAL** for any file database that is read while written:
   `PRAGMA journal_mode = WAL;` at startup. **Foreign keys and the wait for a
   lock are off in every new connection**: set `foreign_keys` and
   `busy_timeout` each time you open one. The reasons and the other settings
   are in [sqlite.md](../database/sqlite.md).
3. `db.query(sql)` caches the statement by its text (20 entries);
   `db.prepare(sql)` returns a new one each time. Use `prepare` for one-off
   dynamic SQL.
4. **`query` and `prepare` compile only the first statement** of a string;
   the rest is ignored without an error. Run several statements (a schema
   file) with `db.run()`.
5. Results: `.all()` rows, `.get()` the first row **or `null`** (not
   `undefined`), `.run()` `{ changes, lastInsertRowid }`, `.values()`
   arrays, `.iterate()`. `.as(Class)` gives rows a prototype without
   running the constructor.
6. **Binding**: booleans become 1 and 0, `undefined` becomes `NULL`. A
   `Date` or a plain object throws `TypeError: Binding expected string,
   TypedArray, boolean, number, bigint or null`. Pass
   `date.toISOString()` and `JSON.stringify(object)`.
7. **Integers above 2^53 are rounded** silently unless `safeIntegers:
   true`, which returns `bigint`.
8. **Transactions are synchronous.** `const tx = db.transaction((rows) =>
   { ... }); tx(rows);` commits on return and rolls back on a throw. An
   `async` function commits at its first `await`, and a later error rolls
   nothing back. A nested transaction becomes a savepoint.
9. `using db = new Database(...)` closes it at the end of the scope. After
   `close()`, cached `query` statements throw `Database has closed`.
10. Constraint errors are `SQLiteError` with codes such as
    `SQLITE_CONSTRAINT_PRIMARYKEY`; match families with
    `code.startsWith("SQLITE_CONSTRAINT")`.
11. `new Database(path, { readonly: true })` on a missing file throws
    `SQLITE_CANTOPEN`. Tests use `new Database(":memory:")`.

## `Bun.SQL`: Postgres, MySQL, SQLite

```ts
import { SQL } from "bun";

const db = new SQL(process.env.DATABASE_URL ?? "postgres://localhost/app");
const users = await db`SELECT * FROM users WHERE id = ${id}`;
await db`INSERT INTO users ${db({ name, email })}`;
await db.begin(async (tx) => {
  await tx`UPDATE accounts SET balance = balance - ${amount} WHERE id = ${from}`;
  await tx`UPDATE accounts SET balance = balance + ${amount} WHERE id = ${to}`;
});
```

1. **The adapter comes from the URL**: `postgres://` or no protocol is
   Postgres, `mysql://` MySQL, `mariadb://` MariaDB, `sqlite://`,
   `file:` or `:memory:` SQLite. **`new SQL("app.db")` is Postgres with
   host `app.db`**: write `sqlite://app.db`.
2. The default `sql` export reads `DATABASE_URL` first, then
   `POSTGRES_URL`, `MYSQL_URL`, `SQLITE_URL`; with none it connects to
   Postgres on localhost. Pass the URL explicitly in application code so
   the target is visible.
3. **Values in the template are parameters. Identifiers are not**:
   `` sql`SELECT * FROM ${table}` `` binds a value and fails. Write
   `${sql(table)}`, and allow-list table and column names from users.
4. `sql(object)` and `sql(rows)` build insert lists; for several rows the
   columns come from the first row only. `${sql([1, 2])}` builds an `IN`
   list. On SQLite an empty list gives `IN ()`, so `NOT IN` matches every
   row: check for an empty list first.
5. **A query that is never awaited never runs.** Inside `begin`, use `tx`,
   and await every query before the callback returns; a query awaited
   after it rejects with an invalid transaction state.
6. `sql.unsafe(text, params)` sends text as written: never build it from
   user input.
7. Pool defaults: `max` 10 connections, `connectionTimeout` 30 seconds,
   idle and lifetime limits off, prepared statements on. Use `prepare:
   false` behind PgBouncer in transaction mode. Timeouts are seconds in the
   options.
8. Postgres `int8` arrives as a string unless `bigint: true`. Timestamps
   are read as UTC on every host, unlike `pg`, which reads local time: a
   migration can shift times.
9. Postgres returns no `lastInsertRowid`: use `RETURNING id`.
10. `await sql.close()` waits for running queries; call it on shutdown.

## Redis

```ts
import { RedisClient } from "bun";

const redis = new RedisClient(process.env.REDIS_URL, {
  connectionTimeout: 2000,
  maxRetries: 3,
});
await redis.set("session:1", value, "EX", 3600);
const cached = await redis.get("session:1"); // string or null
```

1. `Bun.redis` reads `REDIS_URL`, then `VALKEY_URL`, else
   `redis://localhost:6379`. `rediss://` uses TLS.
2. **The defaults wait a long time for a dead server**: the first command
   rejected only after about 31 seconds of reconnect attempts. Set
   `connectionTimeout` and `maxRetries` (or `enableOfflineQueue: false`)
   so health checks and requests fail fast.
3. Commands are methods (`get`, `set`, `del`, `incr`, `expire`, `hget`,
   `hmset`); `exists` returns a boolean. Anything else goes through
   `redis.send("LPUSH", ["list", "a"])`. An `undefined` argument throws.
4. Transactions need `send("MULTI", [])` ... `send("EXEC", [])` on a
   connection of their own (`await redis.duplicate()`), one at a time: on a
   shared client the commands of other requests join the transaction and get
   `"QUEUED"` as their answer.
5. **A client that subscribed can only run subscription commands.** Use
   `const sub = await redis.duplicate()` for subscriptions. Pub/sub is
   marked experimental; it resubscribes after a reconnect by itself.
6. The option is `autoReconnect`, not `enableAutoReconnect`.

## S3

```ts
import { S3Client } from "bun";

const s3 = new S3Client({ bucket: "uploads" }); // credentials from S3_* or AWS_* variables
await s3.write("avatars/1.png", bytes, { type: "image/png" });
const url = s3.presign("avatars/1.png", { expiresIn: 3600 });
```

1. Credentials come from options or the `S3_ACCESS_KEY_ID`,
   `S3_SECRET_ACCESS_KEY`, `S3_REGION`, `S3_ENDPOINT`, `S3_BUCKET`
   variables, each falling back to its `AWS_*` name. Bun reads no
   credential files and no instance profiles.
2. Defaults: region `us-east-1`, path-style URLs; `virtualHostedStyle:
   true` for virtual-hosted style. Set `endpoint` for R2, MinIO or GCS.
3. **`presign` is synchronous and makes no request.** The default is `GET`
   for 24 hours: set `expiresIn` and `method` explicitly.
4. `s3.file(key)` is lazy like `Bun.file`: `.text()`, `.stream()`,
   `.slice(a, b)` (range request), `.write()`, `.exists()`, `.stat()`,
   `.delete()`. **`.size` is `NaN`**: use `await file.stat()`.
5. Large uploads: `file.writer({ partSize })` uploads in parts; finish with
   `await writer.end()`.
6. `new Response(s3.file(key))` answers with a 302 redirect to a
   presigned URL instead of streaming through the server.
7. `list({ prefix, maxKeys, startAfter })` returns at most 1000 keys per
   call; page with `isTruncated` and `startAfter`.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| A row is written with `NULL` where a value was expected | Misspelled named parameter | `strict: true` |
| Only the first statement of a script ran | `query` compiles one statement | `db.run(script)` |
| `TypeError: Binding expected string, TypedArray, ...` | `Date` or object bound | Convert to a string or number |
| Partial writes after an error in a transaction | `async` function in `db.transaction` | Synchronous function, or `Bun.SQL` `begin` |
| Large ids change by one | Integers above 2^53 | `safeIntegers: true` or `bigint: true` |
| `new SQL("app.db")` tries to reach a host | No protocol means Postgres | `sqlite://app.db` |
| `syntax error near "?"` | Identifier interpolated as a value | `${sql(name)}` |
| Insert silently did nothing | Query never awaited | `await` it |
| Request hangs about 30 s when Redis is down | Default reconnect policy | `connectionTimeout`, `maxRetries` |
| Normal Redis command fails on the subscriber | Subscribed client | `duplicate()` for subscriptions |
| `ERR_S3_MISSING_CREDENTIALS` | No options and no variables | Set `S3_*` or `AWS_*` variables |
| File size is `NaN` | `S3File.size` | `await file.stat()` |
