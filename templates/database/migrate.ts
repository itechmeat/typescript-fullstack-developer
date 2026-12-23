/**
 * Template: the deploy step that migrates a SQLite database.
 *
 *   bun src/db/migrate.ts <database file>      (package script: db:migrate)
 *
 * Steps, in this order:
 *   1. Back up the file with VACUUM INTO, a consistent copy that includes the
 *      WAL. A byte copy of a live WAL database can miss committed data. Only
 *      the user of the deploy can read it (mode 600).
 *   2. Open a connection of its own with foreign keys OFF. The migrator runs
 *      every pending migration in one transaction, where a
 *      `PRAGMA foreign_keys=OFF` inside a migration does nothing; with
 *      foreign keys on, the table rebuild that drizzle-kit generates deletes
 *      every child row with ON DELETE CASCADE (seen with drizzle-orm 0.45.4).
 *   3. Run the migrations of the folder.
 *   4. Refuse the result when `PRAGMA foreign_key_check` or
 *      `PRAGMA quick_check` reports a problem. The migrations are committed
 *      then, and the backup is the way back. A migration that fails is rolled
 *      back: a restore for it would only lose the writes since the backup.
 *
 * It is a module with a function (tests call it) and a command (the deploy
 * calls it). Nothing here runs on import.
 *
 * Exit codes of the command: 0 migrated, 1 the migration or a check failed
 * (the path of the backup is printed, or that there is none), 2 usage error.
 *
 * Reading: references/database/migrations.md, references/database/sqlite.md
 */
import { Database } from "bun:sqlite";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";

import { enterWal } from "./db.ts";

// SUBJECT: where the migrations live, relative to this file.
export const MIGRATIONS_FOLDER = join(import.meta.dir, "../../drizzle");

export interface MigrationResult {
  /** The copy made before migrating, or undefined for a new database. */
  readonly backup: string | undefined;
  /** How many migrations the migrator has recorded after the run. */
  readonly applied: number;
}

/** Where the copy goes, or undefined when there is no file to copy yet. */
export const backupPathFor = (path: string): string | undefined =>
  path === ":memory:" || !existsSync(path) ? undefined : `${path}.before-migrate-${Date.now()}`;

/** Writes the copy. SQLite takes an empty file as the target, and would make its own readable by all. */
function backUp(client: Database, backup: string): void {
  writeFileSync(backup, "", { flag: "wx", mode: 0o600 });
  try {
    // A writer of the running application may hold the lock for a moment.
    client.run("PRAGMA busy_timeout = 5000");
    client.run("VACUUM INTO ?", [backup]);
  } catch (error) {
    // Half a copy must not look like a backup.
    rmSync(backup, { force: true });
    throw error;
  }
}

/** Runs the pending migrations against the file at `path`. Throws when a check fails. */
export function runMigrations(
  path: string,
  options: { readonly folder?: string; readonly backupTo?: string } = {},
): MigrationResult {
  const folder = options.folder ?? MIGRATIONS_FOLDER;
  const copyTo = backupPathFor(path);
  const backup = copyTo === undefined ? undefined : (options.backupTo ?? copyTo);
  const client = new Database(path, { create: true, strict: true });
  try {
    if (backup !== undefined) backUp(client, backup);
    enterWal(client);
    client.run("PRAGMA foreign_keys = OFF");

    migrate(drizzle({ client }), { migrationsFolder: folder });

    const broken = client.query("PRAGMA foreign_key_check").all();
    if (broken.length > 0)
      throw new Error(`foreign_key_check after migrating: ${JSON.stringify(broken.slice(0, 5))}`);
    const quick = client.query<{ quick_check: string }, []>("PRAGMA quick_check").all();
    if (quick.length !== 1 || quick[0]?.quick_check !== "ok")
      throw new Error(`quick_check after migrating: ${JSON.stringify(quick.slice(0, 5))}`);

    const count = client
      .query<{ n: number }, []>("SELECT count(*) AS n FROM __drizzle_migrations")
      .get();
    return { backup, applied: count?.n ?? 0 };
  } finally {
    client.close();
  }
}

if (import.meta.main) {
  const path = process.argv[2];
  // SQLite opens a temporary database for an empty path: an unset variable must not pass.
  if (path === undefined || path.trim() === "" || path === ":memory:" || path.startsWith("-")) {
    console.error("usage: bun src/db/migrate.ts <database file>");
    process.exit(2);
  }
  const backup = backupPathFor(path);
  try {
    const { applied } = runMigrations(path, backup === undefined ? {} : { backupTo: backup });
    console.log(
      `${path}: ${applied} migrations recorded; backup ${backup ?? "none (new database)"}`,
    );
  } catch (error) {
    console.error(
      `${path}: migration failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    console.error(
      backup !== undefined && existsSync(backup)
        ? `A migration that failed was rolled back: do not restore for it. After a failed check restore the backup before retrying: ${backup}`
        : "There is no backup: the database is new, or the copy could not be written and nothing was migrated.",
    );
    process.exit(1);
  }
}
