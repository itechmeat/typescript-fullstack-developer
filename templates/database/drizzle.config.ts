/**
 * Template: the configuration of drizzle-kit. Copy to `drizzle.config.ts`
 * at the root of the project.
 *
 * - It names no database on purpose. drizzle-kit here only generates and
 *   checks migration files; the deploy applies them with `db:migrate`
 *   (`src/db/migrate.ts`). Without credentials, `drizzle-kit push` and
 *   `drizzle-kit migrate` have no database to change, so neither can reach
 *   production by a mistaken environment.
 * - `strict` asks before statements that lose data, and `verbose` prints
 *   every statement, when a tool run against a development database is
 *   ever needed (a separate config file that names that database).
 * - Add `drizzle/**` to `ignorePatterns` of `.oxfmtrc.json`: the kit writes
 *   these files and a formatter must not change them.
 *
 * Checked with drizzle-kit 0.31.11.
 * Reading: references/database/migrations.md
 */
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  // SUBJECT: where the schema and the migrations live.
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  strict: true,
  verbose: true,
});
