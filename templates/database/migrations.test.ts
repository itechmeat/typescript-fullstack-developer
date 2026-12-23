import { Database } from "bun:sqlite";
/**
 * Template: tests of the migrations themselves, on real SQLite files.
 *
 * Statements:
 *   M1  no write is lost between the steps. The versions of the application
 *       that may run at each step write to the database, also the old one after
 *       the expand step. Every write is accepted, after the backfill no row
 *       differs, and at the end each amount is the last one written. The
 *       lines of an invoice survive the rebuild of its table.
 *   M2  the reason for the foreign key guard of runMigrations: the same
 *       migrations run on a connection with foreign keys on delete the lines
 *       (drizzle-orm 0.45.4). If this test fails, the tool changed: read its
 *       release notes before removing the guard.
 *   M3  a migration that leaves a broken reference is refused, and the
 *       backup taken before it still holds the old data. Only its owner can
 *       read the backup, and a copy that failed is not left behind.
 *   M4  running the migrations again changes nothing.
 *   M5  the command that fails names a backup that exists and holds the old
 *       data: the person at a failed deploy has nothing else to go by.
 *
 * Reading: references/database/migrations.md, references/database/zero-downtime.md
 */
import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as z from "zod";

import { MIGRATIONS_FOLDER, runMigrations } from "./migrate.ts";

const dir = mkdtempSync(join(tmpdir(), "migrations-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The journal of drizzle-kit 0.31, read at a border: keys this test does not use pass through. */
const Journal = z.looseObject({
  entries: z.array(z.looseObject({ tag: z.string(), when: z.number() })),
});

/** A copy of the migrations folder that holds only the first `count` migrations, plus `extra`. */
function folderWith(name: string, count: number, extra?: { tag: string; sql: string }): string {
  const target = join(dir, name);
  cpSync(MIGRATIONS_FOLDER, target, { recursive: true });
  const path = join(target, "meta/_journal.json");
  const journal = Journal.parse(JSON.parse(readFileSync(path, "utf8")));
  const entries = journal.entries.slice(0, count);
  if (extra !== undefined) {
    writeFileSync(join(target, `${extra.tag}.sql`), extra.sql);
    const last = entries.at(-1);
    if (last === undefined) throw new Error("the extra migration needs one before it");
    entries.push({ ...last, tag: extra.tag, when: last.when + 1 });
  }
  writeFileSync(path, JSON.stringify({ ...journal, entries }));
  return target;
}

/** A database at the first schema, with one invoice of total 12.5 and one line. */
function databaseAtFirstSchema(name: string): string {
  const path = join(dir, `${name}.db`);
  runMigrations(path, { folder: folderWith(`${name}-first`, 1) });
  const client = new Database(path);
  client.run("INSERT INTO accounts VALUES ('a1', 'a@example.test', 0)");
  client.run(
    "INSERT INTO invoices (id, account_id, number, status, total, currency, due_on, created_at, updated_at) VALUES ('i1', 'a1', 'N1', 'draft', 12.5, 'EUR', '2026-01-31', 0, 0)",
  );
  client.run("INSERT INTO invoice_lines VALUES ('l1', 'i1', 1, 'Work', 1, 1250)");
  client.close();
  return path;
}

/** What each released version writes for an amount: before the expand step, during, and at the end. */
const VERSIONS = {
  old: `INSERT INTO invoices (id, account_id, number, status, currency, due_on, created_at, updated_at, total)
    VALUES ($id, 'a1', $id, 'draft', 'EUR', '2026-01-31', 0, 0, $minor / 100.0)
    ON CONFLICT (id) DO UPDATE SET total = excluded.total`,
  both: `INSERT INTO invoices (id, account_id, number, status, currency, due_on, created_at, updated_at, total, amount_minor)
    VALUES ($id, 'a1', $id, 'draft', 'EUR', '2026-01-31', 0, 0, $minor / 100.0, $minor)
    ON CONFLICT (id) DO UPDATE SET total = excluded.total, amount_minor = excluded.amount_minor`,
  next: `INSERT INTO invoices (id, account_id, number, status, currency, due_on, created_at, updated_at, amount_minor)
    VALUES ($id, 'a1', $id, 'draft', 'EUR', '2026-01-31', 0, 0, $minor)
    ON CONFLICT (id) DO UPDATE SET amount_minor = excluded.amount_minor`,
} as const;

/** The rows a reader of the new column would see wrong. Must be 0 before the readers switch. */
const DIFFERS = "amount_minor IS NOT CAST(round(total * 100) AS INTEGER)";

const count = (path: string, sql: string): unknown => {
  const client = new Database(path, { readonly: true });
  try {
    return client.query(sql).get();
  } finally {
    client.close();
  }
};

describe("migrations", () => {
  test("M1 what every running version writes between the steps is there at the end", () => {
    const path = databaseAtFirstSchema("m1");
    const written = new Map([["i1", 1250]]);
    const deploy = (step: number) =>
      runMigrations(path, { folder: folderWith(`m1-${step}`, step) });
    /** Creates the invoice or changes its amount, as that version of the application does. */
    const write = (version: keyof typeof VERSIONS, id: string, minor: number) => {
      const client = new Database(path, { strict: true });
      client.query(VERSIONS[version]).run({ id, minor });
      client.close();
      written.set(id, minor);
    };

    deploy(2); // expand; the old version runs until the first release has replaced it
    write("old", "i1", 1500);
    write("both", "i2", 2000);
    write("old", "i2", 2100);
    write("old", "i3", 3000);
    write("both", "i4", 4000);

    deploy(3); // backfill; every running version writes both columns
    write("both", "i1", 1600);
    expect(count(path, `SELECT count(*) AS n FROM invoices WHERE ${DIFFERS}`)).toEqual({ n: 0 });

    deploy(4); // relax; then the release that writes only the new column replaces the last one
    write("both", "i5", 5000);
    write("next", "i6", 6000);
    write("next", "i1", 1700);

    deploy(5); // contract
    write("next", "i7", 7000);
    const client = new Database(path, { readonly: true });
    const rows = client.query("SELECT id, amount_minor FROM invoices ORDER BY id").values();
    client.close();
    expect(rows).toEqual([...written]);
    expect(count(path, "SELECT count(*) AS n FROM invoice_lines")).toEqual({ n: 1 });
  });

  test("M2 with foreign keys on, the same migrations delete the lines", () => {
    const path = databaseAtFirstSchema("m2");
    const client = new Database(path);
    client.run("PRAGMA foreign_keys = ON");
    migrate(drizzle({ client }), { migrationsFolder: MIGRATIONS_FOLDER });
    client.close();
    expect(count(path, "SELECT count(*) AS n FROM invoice_lines")).toEqual({ n: 0 });
  });

  test("M3 a migration that breaks a reference is refused, and the backup holds the old data", () => {
    const path = databaseAtFirstSchema("m3");
    const backupTo = join(dir, "m3-backup.db");
    const broken = folderWith("m3-broken", 5, {
      tag: "0005_broken",
      sql: "DELETE FROM accounts;",
    });
    expect(() => runMigrations(path, { folder: broken, backupTo })).toThrow(/foreign_key_check/);
    expect(count(backupTo, "SELECT total FROM invoices WHERE id = 'i1'")).toEqual({ total: 12.5 });
    expect(statSync(backupTo).mode & 0o777).toBe(0o600);
  });

  test("M3 a backup that cannot be written stops the migration and leaves no file", () => {
    const path = join(dir, "no-database.db");
    writeFileSync(
      path,
      "this file is not a database, and longer than its header of 100 bytes ".repeat(4),
    );
    const backupTo = join(dir, "no-database-backup.db");
    expect(() => runMigrations(path, { backupTo })).toThrow(/not a database/);
    expect(existsSync(backupTo)).toBe(false);
  });

  test("M4 running the migrations again changes nothing", () => {
    const path = join(dir, "m4.db");
    const first = runMigrations(path);
    const second = runMigrations(path);
    expect(second.applied).toBe(first.applied);
    expect(first.backup).toBeUndefined();
    expect(second.backup).toBeDefined();
  });

  test("M5 the command that fails prints the path of a usable backup", () => {
    const path = databaseAtFirstSchema("m5");
    const client = new Database(path);
    client.run("PRAGMA foreign_keys = OFF");
    client.run("UPDATE invoices SET account_id = 'nobody'");
    client.close();
    const command = join(import.meta.dir, "migrate.ts");
    expect(Bun.spawnSync(["bun", command, ""]).exitCode).toBe(2);
    const { exitCode, stderr } = Bun.spawnSync(["bun", command, path]);
    expect(exitCode).toBe(1);
    const backup = /before retrying: (.+)$/m.exec(stderr.toString())?.[1] ?? "no path";
    expect(count(backup, "SELECT total FROM invoices WHERE id = 'i1'")).toEqual({ total: 12.5 });
  });
});
