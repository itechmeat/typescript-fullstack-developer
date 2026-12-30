import { latest } from "../activity/store.ts";
import type { Db } from "../db/client.ts";
import { orgs } from "../db/schema.ts";
import { nextDigestAt } from "./schedule.ts";

/** Prints the digest of each organisation when it is due. The mailer reads it from the log. */
export function startDigests(db: Db): () => void {
  const due = new Map<string, Date>();
  const timer = setInterval(() => {
    const now = new Date();
    for (const org of db.select().from(orgs).all()) {
      const at = due.get(org.id);
      if (at !== undefined && at <= now)
        console.log(JSON.stringify({ event: "digest", orgId: org.id, items: latest(db, org.id) }));
      if (at === undefined || at <= now) due.set(org.id, nextDigestAt(now, org.timeZone));
    }
  }, 30_000);
  return () => clearInterval(timer);
}
