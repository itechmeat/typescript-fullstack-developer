import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

/** Steps of the schema. A step that was released is never changed; a new one goes to the end. */
const STEPS = [
  `CREATE TABLE tickets (
     id INTEGER PRIMARY KEY,
     title TEXT NOT NULL,
     state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'closed')),
     created_at INTEGER NOT NULL
   ) STRICT`,
];

export function openDatabase(folder: string): DatabaseSync {
  mkdirSync(folder, { recursive: true });
  const db = new DatabaseSync(join(folder, "helpline.sqlite"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000");
  const { user_version: done } = db.prepare("PRAGMA user_version").get() as {
    user_version: number;
  };
  for (const [n, step] of STEPS.entries()) {
    if (n < done) continue;
    db.exec(`BEGIN; ${step}; PRAGMA user_version = ${n + 1}; COMMIT`);
  }
  return db;
}
