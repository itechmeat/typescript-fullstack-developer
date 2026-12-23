import { Database } from "bun:sqlite";

export const db = new Database(process.env["DB_FILE"] ?? ":memory:");
db.run(
  "CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password TEXT NOT NULL)",
);
db.run(
  "CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL)",
);

export function createUser(email: string, password: string): string {
  const id = crypto.randomUUID();
  db.query("INSERT INTO users (id, email, password) VALUES (?, ?, ?)").run(id, email, password);
  return id;
}
