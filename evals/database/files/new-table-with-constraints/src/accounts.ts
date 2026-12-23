import { eq } from "drizzle-orm";

import type { Db } from "./db/db.ts";
import { accounts } from "./db/schema.ts";

export function accountRepository(db: Db) {
  return {
    create(email: string) {
      return db
        .insert(accounts)
        .values({ id: Bun.randomUUIDv7(), email, createdAt: new Date() })
        .returning()
        .get();
    },
    get: (id: string) => db.select().from(accounts).where(eq(accounts.id, id)).get(),
  };
}
