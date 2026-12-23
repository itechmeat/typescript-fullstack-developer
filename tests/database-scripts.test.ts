/**
 * Laws and controls for the scripts of the topic `database`.
 *
 * Statements:
 *   B1  migration-audit: a dangerous statement inside a SQL comment or a
 *       string literal is never reported, whatever surrounds it; the same
 *       statement as code always is.
 *   B2  migration-audit: a destructive statement is not reported when its
 *       own chunk holds the marker, and is reported when the marker sits in
 *       another chunk.
 *   B3  migration-audit --db: every change of an applied file is reported
 *       as edited-after-applied; an unchanged file never is.
 *   B4  migration-audit --db: a migration that is not applied is reported
 *       as skipped exactly when its time is not after the last applied one.
 *   B7  migration-audit: two statements in one chunk are reported, and the
 *       same two with a breakpoint between them are not (the bun:sqlite
 *       migrator runs only the first statement of a chunk).
 *   B9  migration-audit: a DELETE is reported exactly when running it empties
 *       the table. SQLite itself is the judge, over every combination of a
 *       target, a leading common table expression, a filter and a RETURNING.
 *       A form the script cannot read is reported, never passed (DANGEROUS).
 *   B10 migration-audit: on Postgres a VALIDATE CONSTRAINT is reported when
 *       it is known to share a transaction with an earlier ALTER TABLE of its
 *       table, is named in a note when that is not known, and is silent when
 *       the other statement is committed.
 *   B5  db-scan: a trigger inside a comment or a regular expression literal
 *       never changes the findings; the same trigger as code is reported,
 *       also inside `${ }` of a template literal.
 *   B8  db-scan: the pragmas count only where they are set. For every part
 *       of the three, sqlite-pragmas-missing is reported exactly when one of
 *       them is missing in the code, whatever a comment or a regular
 *       expression literal names.
 *   B6  schema-drift: a column added to the schema is drift, and the schema
 *       the migrations were generated from is not. This law runs the
 *       project's drizzle-kit: the scratch project needs drizzle-orm and
 *       drizzle-kit installed, and the test fails (it does not skip) without
 *       them.
 *
 * Run from a scratch project that has fast-check, drizzle-orm and
 * drizzle-kit installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/database-scripts.test.ts
 */

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const AUDIT = join(SKILL, "scripts/database/migration-audit.ts");
const SCAN = join(SKILL, "scripts/database/db-scan.ts");
const DRIFT = join(SKILL, "scripts/database/schema-drift.ts");

let scratch = "";
beforeAll(() => {
  // Inside the project that runs the tests, never in a shared temp folder.
  scratch = mkdtempSync(join(process.cwd(), ".database-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Finding {
  readonly rule: string;
  readonly file: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findingsOf(out: string): Finding[] {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings)) throw new Error(`no findings list in: ${out}`);
  return findings.flatMap((item: unknown) =>
    isRecord(item) && typeof item["rule"] === "string" && typeof item["file"] === "string"
      ? [{ rule: item["rule"], file: item["file"] }]
      : [],
  );
}

let counter = 0;
const folder = (): string => {
  counter += 1;
  const dir = join(scratch, `p${counter}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

function run(script: string, args: readonly string[], cwd: string): { code: number; out: string } {
  const result = spawnSync("bun", [script, ...args], { cwd, encoding: "utf8" });
  if (result.status === 2) throw new Error(`${script} refused the input: ${result.stderr}`);
  return { code: result.status ?? -1, out: result.stdout };
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** A drizzle-kit 0.x folder with the given migrations (tag, time, SQL), and its dialect. */
function migrations(
  entries: readonly { readonly tag: string; readonly when: number; readonly sql: string }[],
  dialect = "sqlite",
): string {
  const dir = folder();
  mkdirSync(join(dir, "meta"));
  writeFileSync(
    join(dir, "meta/_journal.json"),
    JSON.stringify({
      version: "7",
      dialect,
      entries: entries.map(({ tag, when }, idx) => ({
        idx,
        version: "6",
        when,
        tag,
        breakpoints: true,
      })),
    }),
  );
  for (const { tag, sql } of entries) writeFileSync(join(dir, `${tag}.sql`), sql);
  return dir;
}

const auditRules = (dir: string, extra: readonly string[] = []): string[] =>
  findingsOf(run(AUDIT, ["--dir", dir, "--json", ...extra], dir).out).map((f) => f.rule);

const DANGEROUS = [
  "DROP TABLE `accounts`;",
  "TRUNCATE accounts;",
  "DELETE FROM accounts;",
  "ALTER TABLE accounts DROP COLUMN email;",
  'ALTER TABLE "accounts" RENAME COLUMN "email" TO "mail";',
  'ALTER TABLE "accounts" ALTER COLUMN "email" SET DATA TYPE integer;',
  "DROP TYPE mood;",
  // The word COLUMN is optional.
  "ALTER TABLE accounts DROP email;",
  'ALTER TABLE "accounts" ALTER "email" TYPE integer;',
  // Forms the script cannot read: reported for review.
  "MERGE INTO accounts USING gone ON accounts.id = gone.id WHEN MATCHED THEN DELETE;",
  "DELETE accounts FROM accounts;",
  "WITH gone AS (DELETE FROM accounts RETURNING id) SELECT id FROM gone WHERE id = 1;",
  "DO $$ BEGIN EXECUTE format('TRUNCATE %I', name) ; END $$;",
] as const;

/** Each run of a law starts the script one or more times: well above the default 5 s. */
const SAFE = "CREATE INDEX `accounts_created_idx` ON `accounts` (`created_at`);";

/** Text that may hold anything except what would end its container early. */
const noise = fc.string({ maxLength: 30, unit: "grapheme" });

describe("migration-audit", () => {
  test("B1 comments and strings never hide or invent a finding", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...DANGEROUS),
        noise,
        fc.constantFrom("line", "block", "string"),
        (statement, text, where) => {
          const hidden =
            where === "line"
              ? `-- ${text.replaceAll("\n", " ")} ${statement}\n${SAFE}`
              : where === "block"
                ? `/* ${text.replaceAll("*/", "")} ${statement} */ ${SAFE}`
                : `UPDATE accounts SET note = '${`${text} ${statement}`.replaceAll("'", "''")}' WHERE id = 1;`;
          expect(auditRules(migrations([{ tag: "0000_a", when: 1, sql: hidden }]))).toEqual([]);
          const shown = `${statement}\n${SAFE}`;
          expect(auditRules(migrations([{ tag: "0000_a", when: 1, sql: shown }]))).toContain(
            "destructive-statement",
          );
        },
      ),
      { numRuns: 25 },
    );
  }, 60_000);

  test("B2 the marker counts in its own chunk only", async () => {
    await fc.assert(
      fc.property(fc.constantFrom(...DANGEROUS), noise, (statement, reason) => {
        const marker = `-- destructive: ${reason.replaceAll("\n", " ")} no running code reads it`;
        const own = `${SAFE}\n--> statement-breakpoint\n${marker}\n${statement}`;
        expect(auditRules(migrations([{ tag: "0000_a", when: 1, sql: own }]))).toEqual([]);
        const other = `${marker}\n${SAFE}\n--> statement-breakpoint\n${statement}`;
        expect(auditRules(migrations([{ tag: "0000_a", when: 1, sql: other }]))).toContain(
          "destructive-statement",
        );
      }),
      { numRuns: 15, examples: [[DANGEROUS[0], "\u00a0"]] },
    );
  }, 60_000);

  test("B7 a chunk with two statements is reported; a breakpoint between them clears it", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(
          SAFE,
          "CREATE TABLE `t2` (`id` integer);",
          "UPDATE accounts SET a = 1 WHERE id = 2;",
        ),
        noise,
        (second, comment) => {
          const lead = `-- ${comment.replaceAll("\n", " ")}\n${SAFE}`;
          expect(
            auditRules(migrations([{ tag: "0000_a", when: 1, sql: `${lead}\n${second}` }])),
          ).toContain("statements-without-breakpoint");
          expect(
            auditRules(
              migrations([
                { tag: "0000_a", when: 1, sql: `${lead}\n--> statement-breakpoint\n${second}` },
              ]),
            ),
          ).toEqual([]);
        },
      ),
      { numRuns: 10 },
    );
  }, 60_000);

  test("B9 a DELETE is reported exactly when it empties the table", () => {
    const FILTERS = [
      "",
      "WHERE id = 1",
      "WHERE (id = 1)",
      "WHERE id IN (SELECT id FROM accounts WHERE id = 1)",
      "WHERE true",
      "WHERE 1 = 1 AND 'id' IS NOT NULL",
    ];
    const statements = ["accounts", "main.accounts", "accounts AS a", "`where`"].flatMap((target) =>
      ["", "WITH kept AS (SELECT id FROM accounts WHERE id = 1) "].flatMap((lead) =>
        FILTERS.flatMap((filter) =>
          ["", "RETURNING id", "RETURNING (SELECT count(*) FROM accounts WHERE id = 1)"].map(
            (tail) => `${lead}DELETE FROM ${target} ${filter} ${tail};`,
          ),
        ),
      ),
    );
    const empties = (statement: string): boolean => {
      const db = new Database(":memory:");
      for (const table of ["accounts", "`where`"]) {
        db.run(`CREATE TABLE ${table} (id integer)`);
        db.run(`INSERT INTO ${table} VALUES (1), (2)`);
      }
      db.query(statement).all();
      const table = statement.includes("FROM `where`") ? "`where`" : "accounts";
      const left = db.query(`SELECT id FROM ${table}`).all().length;
      db.close();
      return left === 0;
    };
    const entries = statements.map((sql, i) => ({
      tag: `${i}`.padStart(4, "0"),
      when: i + 1,
      sql,
    }));
    const dir = migrations(entries);
    const reported = new Set(
      findingsOf(run(AUDIT, ["--dir", dir, "--json"], dir).out).map(({ file }) => file),
    );
    const wrong = entries.filter(({ tag, sql }) => reported.has(`${tag}.sql`) !== empties(sql));
    expect(wrong.map(({ sql }) => sql)).toEqual([]);
    // Both answers were met.
    expect([reported.size > 0, reported.size < entries.length]).toEqual([true, true]);
  });

  test("DELETE and DROP as a part of something harmless are not reported", () => {
    const harmless = [
      "CREATE TABLE t (id integer REFERENCES accounts(id) ON DELETE CASCADE);",
      "CREATE TRIGGER gone AFTER DELETE ON accounts FOR EACH ROW EXECUTE FUNCTION note();",
      "ALTER TABLE accounts ALTER COLUMN email DROP NOT NULL;",
      "ALTER TABLE accounts ALTER COLUMN email DROP DEFAULT;",
      "ALTER TABLE accounts DROP CONSTRAINT accounts_email_check;",
      "DO $$ BEGIN CREATE TYPE mood AS ENUM ('ok'); EXCEPTION WHEN duplicate_object THEN null; END $$;",
    ];
    const dir = migrations(harmless.map((sql, i) => ({ tag: `000${i}_m`, when: i + 1, sql })));
    expect(auditRules(dir)).toEqual([]);
  });

  test("B10 a validation is reported when it shares a transaction, noted when it may", () => {
    const add = 'ALTER TABLE "t" ADD CONSTRAINT c CHECK (a > 0) NOT VALID;';
    const validate = "ALTER TABLE t VALIDATE CONSTRAINT c;";
    const pg = (...files: readonly string[]) =>
      migrations(
        files.map((sql, i) => ({ tag: `000${i}_m`, when: i + 1, sql })),
        "postgresql",
      );
    const result = (dir: string, committed?: number) => {
      const rows = [add, validate].slice(0, committed).map((sql, i) => ({
        hash: sha256(sql),
        when: i + 1,
      }));
      const extra = committed === undefined ? [] : ["--db", applied(dir, rows)];
      const { out } = run(AUDIT, ["--dir", dir, "--json", ...extra], dir);
      const parsed: unknown = JSON.parse(out);
      const notes = isRecord(parsed) ? parsed["notes"] : undefined;
      return [findingsOf(out).map(({ rule }) => rule), Array.isArray(notes) ? notes.length : -1];
    };
    const HELD = ["validate-under-held-lock"];
    expect(result(pg(`${add}\n--> statement-breakpoint\n${validate}`))).toEqual([HELD, 0]);
    expect(result(pg(add, validate))).toEqual([[], 1]);
    expect(result(pg(add, validate), 0)).toEqual([HELD, 0]);
    expect(result(pg(add, validate), 1)).toEqual([[], 0]);
    // Another table, and a table nobody else can see yet.
    expect(result(pg(add, "ALTER TABLE u VALIDATE CONSTRAINT c;"))).toEqual([[], 0]);
    expect(result(pg("CREATE TABLE t (a integer);", add, validate))).toEqual([[], 0]);
  });

  /** A SQLite file with the migrations table of drizzle-orm 0.45 holding these rows. */
  function applied(dir: string, rows: readonly { hash: string; when: number }[]): string {
    const path = join(dir, "app.db");
    const db = new Database(path);
    db.run(
      "CREATE TABLE __drizzle_migrations (id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)",
    );
    for (const row of rows)
      db.run("INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)", [
        row.hash,
        row.when,
      ]);
    db.close();
    return path;
  }

  test("B3 every edit of an applied file is reported, and no unchanged file is", async () => {
    await fc.assert(
      fc.property(
        noise,
        fc.nat(),
        fc.string({ minLength: 1, maxLength: 3 }),
        (comment, at, inserted) => {
          const original = `-- ${comment.replaceAll("\n", " ")}\n${SAFE}`;
          const position = at % (original.length + 1);
          const edited = original.slice(0, position) + inserted + original.slice(position);
          const dir = migrations([{ tag: "0000_a", when: 10, sql: edited }]);
          const db = applied(dir, [{ hash: sha256(original), when: 10 }]);
          // An edit may also break the SQL itself; the law is only that it is reported.
          expect(auditRules(dir, ["--db", db])).toContain("edited-after-applied");
          const same = migrations([{ tag: "0000_a", when: 10, sql: original }]);
          expect(
            auditRules(same, ["--db", applied(same, [{ hash: sha256(original), when: 10 }])]),
          ).toEqual([]);
        },
      ),
      { numRuns: 20 },
    );
  }, 60_000);

  test("B4 a pending migration is skipped exactly when it is not newer than the last applied", async () => {
    await fc.assert(
      fc.property(
        fc.uniqueArray(fc.integer({ min: 1, max: 50 }), { minLength: 2, maxLength: 4 }),
        (times) => {
          const sorted = times.toSorted((a, b) => a - b);
          const pendingIndex = Math.floor(sorted.length / 2);
          const entries = sorted.map((when, i) => ({ tag: `000${i}_m`, when, sql: SAFE }));
          const dir = migrations(entries);
          const appliedRows = entries
            .filter((_, i) => i !== pendingIndex)
            .map((e) => ({ hash: sha256(e.sql), when: e.when }));
          const rules = auditRules(dir, ["--db", applied(dir, appliedRows)]);
          const last = Math.max(...appliedRows.map((row) => row.when));
          expect(rules.includes("skipped-migration")).toBe(sorted[pendingIndex]! <= last);
        },
      ),
      { numRuns: 30 },
    );
  }, 60_000);
});

describe("db-scan", () => {
  const CLEAN = [
    'import { Database } from "bun:sqlite";',
    'import { drizzle } from "drizzle-orm/bun-sqlite";',
    'const client = new Database("app.db");',
    'client.run("PRAGMA journal_mode = WAL");',
    'client.run("PRAGMA busy_timeout = 5000");',
    'client.run("PRAGMA foreign_keys = ON");',
    "export const db = drizzle({ client });",
    "INJECT",
  ].join("\n");

  const TRIGGERS = [
    { code: "sql.raw(`SELECT * FROM t WHERE a = ${name}`)", rule: "sql-raw-dynamic" },
    { code: "db.transaction(async (tx) => tx)", rule: "async-sqlite-transaction" },
    { code: "client.query(`SELECT * FROM t WHERE a = ${name}`)", rule: "string-built-statement" },
  ] as const;

  const scanRules = (source: string): string[] => {
    const dir = folder();
    writeFileSync(join(dir, "db.ts"), source);
    return findingsOf(run(SCAN, ["--root", dir, "--json"], dir).out).map((f) => f.rule);
  };

  test("B8 a pragma that only a comment names is missing", async () => {
    const PRAGMAS = ["foreign_keys = ON", "busy_timeout = 5000", "journal_mode = WAL"];
    const all = PRAGMAS.map((pragma) => `PRAGMA ${pragma}`).join(", ");
    await fc.assert(
      fc.property(
        fc.subarray(PRAGMAS),
        fc.constantFrom("", `// TODO: ${all}`, `/* ${all}\n${all} */`, `const r = /${all}/;`),
        (set, mention) => {
          const source = [
            mention,
            'import { Database } from "bun:sqlite";',
            'export const client = new Database("app.db");',
            ...set.map((pragma) => `client.run("PRAGMA ${pragma}");`),
          ].join("\n");
          expect(scanRules(source).includes("sqlite-pragmas-missing")).toBe(
            set.length < PRAGMAS.length,
          );
        },
      ),
      { numRuns: 30 },
    );
  }, 60_000);

  test("B5 comments and regular expressions never change the findings; code does", async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom(...TRIGGERS),
        noise,
        fc.constantFrom("line", "block", "regex"),
        (trigger, text, where) => {
          const safeText = text.replaceAll("\n", " ").replaceAll("*/", "").replaceAll("/", "");
          const hidden =
            where === "line"
              ? `// ${safeText} ${trigger.code}`
              : where === "block"
                ? `/* ${safeText} ${trigger.code} */`
                : // Not escaped on purpose: the scan must blank a regular expression whatever it holds.
                  `export const pattern = /${safeText.replace(/[[\]\\]/g, "")} ${trigger.code}/;`;
          expect(scanRules(CLEAN.replace("INJECT", hidden))).toEqual([]);
          expect(
            scanRules(
              CLEAN.replace("INJECT", `export const run = (name: string) => ${trigger.code};`),
            ),
          ).toContain(trigger.rule);
          const nested = `export const run = (name: string) => \`${safeText.replaceAll("`", "").replaceAll("$", "")} \${${trigger.code}}\`;`;
          expect(scanRules(CLEAN.replace("INJECT", nested))).toContain(trigger.rule);
        },
      ),
      { numRuns: 20 },
    );
  }, 60_000);
});

describe("schema-drift", () => {
  test("B6 an added column is drift; the generated schema is not", async () => {
    const modules = join(process.cwd(), "node_modules");
    if (!existsSync(join(modules, ".bin/drizzle-kit")) || !existsSync(join(modules, "drizzle-orm")))
      throw new Error("install drizzle-orm and drizzle-kit in the scratch project to run this law");
    const root = folder();
    symlinkSync(modules, join(root, "node_modules"));
    const table = (extra: string) =>
      `import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";\nexport const items = sqliteTable("items", { id: integer("id").primaryKey(), name: text("name")${extra} });\n`;
    writeFileSync(join(root, "schema.ts"), table(""));
    writeFileSync(
      join(root, "drizzle.config.ts"),
      'export default { dialect: "sqlite", schema: "./schema.ts", out: "./drizzle" };\n',
    );
    const first = spawnSync(join(root, "node_modules/.bin/drizzle-kit"), ["generate"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    expect(first.status).toBe(0);
    expect(run(DRIFT, ["--root", root], root).code).toBe(0);

    await fc.assert(
      fc.property(
        fc
          .stringMatching(/^[a-z][a-z0-9_]{0,10}$/)
          .filter((name) => name !== "id" && name !== "name"),
        (column) => {
          writeFileSync(join(root, "schema.ts"), table(`, ${column}: integer("${column}")`));
          expect(run(DRIFT, ["--root", root], root).code).toBe(1);
        },
      ),
      { numRuns: 3 },
    );
    writeFileSync(join(root, "schema.ts"), table(""));
    expect(run(DRIFT, ["--root", root], root).code).toBe(0);
  }, 60_000);
});
