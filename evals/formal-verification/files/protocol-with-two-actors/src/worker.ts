import type { Database } from "bun:sqlite";

import { finish, nextJob, type Job } from "./queue.ts";

/** `send` charges the customer. The provider has no idempotency key. */
export async function work(db: Database, send: (job: Job) => Promise<void>): Promise<void> {
  for (let job = nextJob(db); job !== null; job = nextJob(db)) {
    await send(job);
    finish(db, job.id);
  }
}
