/**
 * Template: the connection module of a Bun application on SQLite.
 *
 * - One file database, opened once per process, with the pragmas every
 *   connection needs. SQLite keeps none of them in the file except the
 *   journal mode: a connection opened without this module has foreign keys
 *   off and no busy timeout.
 * - Opening the database never migrates it. Migrations run at deploy, as a
 *   step of their own (`migrate.ts`), and in the test fixture.
 * - The handle closes with `PRAGMA optimize`, as the SQLite documentation
 *   recommends for a connection that is closed.
 *
 * Checked with Bun 1.5.0 (SQLite 3.54.1) and drizzle-orm 0.45.4.
 * Reading: references/database/sqlite.md
 */
import { Database, SQLiteError } from "bun:sqlite";

import { drizzle, type BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";

import * as schema from "./schema.ts";

export type Db = BunSQLiteDatabase<typeof schema>;

export interface DatabaseHandle {
  readonly db: Db;
  /** The driver itself: for pragmas, backups and EXPLAIN, never for queries of the application. */
  readonly client: Database;
  readonly close: () => void;
}

// SUBJECT: the values a project may tune. Every one has its reason.
const BUSY_TIMEOUT_MS = 5000;
// The same number: SQL text is constant, never built.
const BUSY_TIMEOUT = "PRAGMA busy_timeout = 5000";
const PRAGMAS = [
  // Safe from corruption in WAL mode; a power loss may drop the last commits.
  "PRAGMA synchronous = NORMAL",
  // Off by default in every new connection.
  "PRAGMA foreign_keys = ON",
  // The recommended start of a long-lived connection.
  "PRAGMA optimize = 0x10002",
] as const;

const isBusy = (error: unknown): boolean =>
  error instanceof SQLiteError && error.code === "SQLITE_BUSY";

/**
 * Sets the wait for a lock, then WAL: readers do not block the writer and the
 * writer does not block readers. The first change of a file to WAL ignores
 * `busy_timeout`: when several processes start on a file that is not in WAL
 * mode yet, some get SQLITE_BUSY at once. So the change is tried again until
 * the same time is over. Later starts find the mode in the file.
 */
export function enterWal(client: Database): void {
  client.run(BUSY_TIMEOUT);
  const end = performance.now() + BUSY_TIMEOUT_MS;
  for (;;) {
    try {
      client.run("PRAGMA journal_mode = WAL");
      return;
    } catch (error) {
      if (!isBusy(error) || performance.now() > end) throw error;
      Bun.sleepSync(20);
    }
  }
}

/** Opens the database file at `path` (`:memory:` for a throwaway database). */
export function openDatabase(path: string): DatabaseHandle {
  const client = new Database(path, { create: true, strict: true });
  try {
    enterWal(client);
    for (const pragma of PRAGMAS) client.run(pragma);
    const mode = client.query<{ journal_mode: string }, []>("PRAGMA journal_mode").get();
    if (path !== ":memory:" && mode?.journal_mode !== "wal")
      throw new Error(`${path}: journal mode is ${mode?.journal_mode ?? "unknown"}, not wal`);
  } catch (error) {
    client.close();
    throw error;
  }

  const db = drizzle({ client, schema });
  return {
    db,
    client,
    close: () => {
      try {
        client.run("PRAGMA optimize");
      } catch (error) {
        // Only advice for the planner: another writer is no reason to stay open.
        if (!isBusy(error)) throw error;
      } finally {
        client.close();
      }
    },
  };
}
