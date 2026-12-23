# Drizzle 1.0 (release candidate)

Read this when a project uses `drizzle-orm` or `drizzle-kit` 1.0 (the
`rc` and `beta` tags of the registry), when the Drizzle site shows an API
the installed version does not have, or before an upgrade from 0.x. On
2026-12-21 the newest release (`latest`) is drizzle-orm 0.45.4 with
drizzle-kit 0.31.11, which the rest of this folder describes; 1.0.0-rc.6
is the newest candidate. Facts marked "run" were run on 1.0.0-rc.6 under
Bun 1.5.0; the others were read in the Drizzle documentation ("Upgrading
to Drizzle v1", "Changes in v1").

## Contents

- Read the installed version first
- What changes for the rules of this folder
- When to upgrade
- Upgrading from 0.x

## Read the installed version first

The documentation site describes 1.0: `defineRelations`, `drizzle-orm/zod`,
migration folders. A project on 0.45 has none of these, and a project on
1.0 has lost some of what 0.45 had. Read `node_modules/drizzle-orm/package.json`
and write for that version; a call copied from the site into a 0.45
project fails to compile, which is the cheap outcome.

## What changes for the rules of this folder

| Subject | 0.45.4 and 0.31.11 | 1.0.0-rc.6 |
| --- | --- | --- |
| Migration files | `NNNN_name.sql`, `meta/_journal.json`, `meta/NNNN_snapshot.json` | One folder per migration, `YYYYMMDDHHMMSS_name/` with `migration.sql` and `snapshot.json`; no journal (run) |
| The old layout | - | The migrator refuses it and asks for `drizzle-kit up` (read in the source) |
| Which migrations apply | Only those newer than the last applied one; a merged older one is skipped | Every migration whose folder name is not in the table, whatever its time (read in the source) |
| Migrations table | `id`, `hash`, `created_at` | Adds `name` and `applied_at` (run) |
| Edited applied file | Not run again, not reported | The same: matched by name, the hash is not compared (read in the source) |
| `drizzle-kit check` | Checks snapshots | Also reports migrations of two branches that do not commute (documentation) |
| Kit commands | `introspect`, `drop` among them | `pull` in place of `introspect`, `drop` removed, `skills` and `mcp` added (run: `--help`) |
| Relations | `relations()`; relational queries v1 | `defineRelations()`; relational queries v2, v1 removed |
| Zod schemas | Package `drizzle-zod` | `createInsertSchema` and friends in `drizzle-orm/zod` (run: exported) |
| Read replicas | Reads go to replicas on their own | Everything goes to the primary unless `db.$replica` |
| Parameters in errors | In the message of `DrizzleQueryError` | Left out unless `paramsInErrors: true` |
| Column name casing | `casing` option of `drizzle()` and the kit | `snakeCase.table(...)` and friends; the option is replaced |
| Packages | ESM and CommonJS | ESM only |

What stays as this folder says: explicit column names (they need no
casing API), CHECK over text for closed sets, migrations reviewed and
applied by the deploy step, foreign keys off while a SQLite rebuild runs,
the version column, real databases in tests.

`scripts/database/migration-audit.ts` reads both layouts (run on an rc.6
folder: an edited applied migration was reported), and
`scripts/database/schema-drift.ts` works with the 1.0 kit (run).

## When to upgrade

1. A new project starts on the `latest` release (0.45.4 today), as the
   rest of this folder assumes, unless its owner decides to take a release
   candidate and writes that decision down.
2. A project on 0.x upgrades when 1.0 is released as `latest`, or earlier
   for a named need that only 1.0 meets (migrations merged from branches
   that the 0.x migrator would skip, relational queries v2).
3. An upgrade is its own change: no schema change and no feature in the
   same release, so a failure has one cause.

## Upgrading from 0.x

The order the documentation gives, with the checks of this folder:

```
- [ ] 1. Back up the database and the migrations folder
- [ ] 2. bun add drizzle-orm@rc && bun add -d drizzle-kit@rc (pin the exact version)
- [ ] 3. bunx drizzle-kit up: converts the folder; the SQL must stay byte for byte the same
- [ ] 4. Read the diff: one folder per old migration, no SQL changed, the names sort in the order of the old journal
- [ ] 5. bunx drizzle-kit check; migrate an empty database
- [ ] 6. Move relations to defineRelations and queries to relational queries v2
- [ ] 7. Replace drizzle-zod imports with drizzle-orm/zod; remove the casing option
- [ ] 8. Run migration-audit.ts --db against a copy of production before the deploy
- [ ] 9. Deploy: the first migrate upgrades the history table, then applies pending migrations
```

1. The documentation warns that after the upgrade the migrator applies
   every local migration whose folder name is missing from the database,
   even an older one. Keep folder names stable, and check with step 8 that
   only the expected migrations are pending.
2. `up` cuts the times to seconds, so two migrations of one second sort by
   name, and a fresh database gets them in the wrong order; `check` does not
   see it (run). Rename the later folder to the next free second before any
   database is upgraded.
3. When the conversion reports a missing SQL file or snapshot, restore it
   from version control; never delete an applied migration to make the
   history fit.
4. A release candidate can change before 1.0; read the release notes of
   each candidate before moving to the next.
