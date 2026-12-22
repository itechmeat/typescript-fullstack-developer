/**
 * Template: the instance the `auth` command reads to write the tables.
 *
 * `bun run auth:schema` runs `auth generate` on this file. It needs the
 * options only: the database is empty, in memory and never queried, and the
 * settings are placeholders. Run it after a change of the plugins or of the
 * extra fields in auth.ts, then `bun run format` and `bun run db:generate`.
 * No code of the application imports this file.
 *
 * SUBJECT: nothing. Reading: references/auth/server-setup.md
 */
import { readAuthConfig } from "./auth-config.ts";
import { createAuth } from "./auth.ts";
import { openDatabase } from "./db/db.ts";

export const auth = createAuth({
  config: readAuthConfig({
    AUTH_URL: "http://localhost:3000",
    AUTH_SECRETS: `1:${crypto.randomUUID()}`,
  }),
  db: openDatabase(":memory:").db,
  mail: { hand: () => {}, settled: async () => {} },
  log: console,
});
