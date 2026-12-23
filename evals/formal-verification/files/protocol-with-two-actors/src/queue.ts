import type { Database } from "bun:sqlite";

export interface Job {
  readonly id: number;
  readonly payload: string;
}

export function createQueue(db: Database): void {
  db.run(
    "CREATE TABLE IF NOT EXISTS jobs (id INTEGER PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued')",
  );
}

/** Two worker processes call this against the same file. */
export function nextJob(db: Database): Job | null {
  return db
    .query<Job, []>("SELECT id, payload FROM jobs WHERE status = 'queued' ORDER BY id LIMIT 1")
    .get();
}

export function finish(db: Database, id: number): void {
  db.query("UPDATE jobs SET status = 'done' WHERE id = ?").run(id);
}
