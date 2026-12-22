/**
 * Template: a fresh, real database for one test file.
 *
 * - A temporary SQLite file, not a mock of the query builder: constraints,
 *   foreign keys, the WAL and the migrations are the ones production runs.
 * - The migrations of the project build it, through the same function the
 *   deploy calls. A test database built from the schema alone would pass a
 *   migration that production cannot apply.
 * - One database per test file, made in `beforeAll` and removed in
 *   `afterAll`. Tests in a file share it and stay apart by using their own
 *   rows (a new account per test), so no test depends on the order of
 *   others and no table is truncated between tests.
 *
 * Reading: references/database/testing.md
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { openDatabase, type DatabaseHandle } from "./db.ts";
import { runMigrations } from "./migrate.ts";

export interface TestDatabase extends DatabaseHandle {
  /** Closes the connection and deletes the folder of the file. */
  readonly dispose: () => void;
}

export function createTestDatabase(): TestDatabase {
  const dir = mkdtempSync(join(tmpdir(), "db-test-"));
  const path = join(dir, "test.db");
  runMigrations(path);
  const handle = openDatabase(path);
  return {
    ...handle,
    dispose: () => {
      handle.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
