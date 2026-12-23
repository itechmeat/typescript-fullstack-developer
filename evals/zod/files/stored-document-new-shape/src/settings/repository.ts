import type { Database } from "bun:sqlite";

import { Settings } from "./schema.ts";

/** Production has about 40 000 rows. Two instances run during a deployment. */
export function createTable(db: Database): void {
  db.run("CREATE TABLE IF NOT EXISTS settings (user_id TEXT PRIMARY KEY, document TEXT NOT NULL)");
}

export function readSettings(db: Database, userId: string): Settings | null {
  const row = db
    .query<{ document: string }, [string]>("SELECT document FROM settings WHERE user_id = ?")
    .get(userId);
  return row === null ? null : Settings.parse(JSON.parse(row.document));
}

export function writeSettings(db: Database, userId: string, settings: Settings): void {
  db.query("INSERT OR REPLACE INTO settings (user_id, document) VALUES (?, ?)").run(
    userId,
    JSON.stringify(settings),
  );
}
