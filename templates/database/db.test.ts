/**
 * Template: the first start on a file that another process is writing to.
 *
 * SQLite refuses the change to WAL at once then, whatever `busy_timeout` says.
 * It happens on the first deploy with this module, when several processes
 * start together, and never again: too rare to be found by hand.
 *
 * Reading: references/database/sqlite.md
 */
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { enterWal } from "./db.ts";

const WRITER = `
  import { Database } from "bun:sqlite";
  const db = new Database(process.argv[1]);
  db.run("BEGIN IMMEDIATE");
  console.log("writing");
  Bun.sleepSync(300);
  db.run("COMMIT");
`;

test("the change to WAL waits for a process that is writing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "wal-test-"));
  const path = join(dir, "app.db");
  const client = new Database(path);
  try {
    client.run("CREATE TABLE notes (id INTEGER PRIMARY KEY)");
    const writer = Bun.spawn([process.execPath, "-e", WRITER, path], { stdout: "pipe" });
    await writer.stdout.getReader().read();

    enterWal(client);

    expect(client.query("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    expect(await writer.exited).toBe(0);
  } finally {
    client.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
