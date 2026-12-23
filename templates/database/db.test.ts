/**
 * Template: a file that another process is writing to, at the first start and
 * at the end.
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

import { enterWal, openDatabase } from "./db.ts";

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

test("a connection waits for a lock, and closes also when another one is writing", () => {
  const dir = mkdtempSync(join(tmpdir(), "close-test-"));
  const path = join(dir, "app.db");
  const { client, close } = openDatabase(path);
  const writer = new Database(path);
  try {
    expect(client.query("PRAGMA busy_timeout").get()).toEqual({ timeout: 5000 });
    client.run("CREATE TABLE notes (n INTEGER)");
    client.run("CREATE INDEX notes_n ON notes (n)");
    client.run(
      "WITH RECURSIVE s(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM s WHERE n < 900) INSERT INTO notes SELECT n FROM s",
    );
    client.query("SELECT n FROM notes WHERE n = 5").all();
    client.run("PRAGMA busy_timeout = 50");
    writer.run("BEGIN IMMEDIATE");
    close();
    expect(() => client.query("SELECT 1").get()).toThrow();
  } finally {
    writer.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
