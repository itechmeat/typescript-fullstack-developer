/**
 * Laws for the scripts of the topic `database`: violations as real projects
 * write them, next to correct code that looks like them.
 *
 * Statements:
 *   S1  migration-audit: every statement gets the findings of its row.
 *   S2  migration-audit: the 1.0 layout gets the Postgres warnings.
 *   S4  db-scan: a deferred SQLite transaction that reads before it writes.
 *   S3  migration-audit --base, --db: a comparison that did not happen is said.
 *   S4  db-scan: every file gets the findings of its row and no other.
 *   S5  db-scan: package scripts, unread places, unreadable input.
 *   S6  schema-drift: the answer of the kit decides, not a print of the schema.
 *
 * In a table a line is `rule, rule | text`, `-` is no finding, `\n` is a line
 * break and ` --> ` a statement breakpoint.
 * Run: SKILL_ROOT=<skill> bun test tests/cases-database.test.ts
 */

import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
let counter = 0;
beforeAll(() => {
  scratch = fs.mkdtempSync(join(process.cwd(), ".cases-database-"));
});
afterAll(() => fs.rmSync(scratch, { recursive: true, force: true }));

function write(dir: string, files: Readonly<Record<string, string>>): string {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(dirname(join(dir, name)), { recursive: true });
    fs.writeFileSync(join(dir, name), text);
  }
  return dir;
}
const folder = (files: Readonly<Record<string, string>>) =>
  write(join(scratch, `p${++counter}`), files);

function run(name: string, ...args: readonly string[]) {
  const script = join(SKILL, "scripts/database", name);
  const result = spawnSync("bun", [script, ...args], { cwd: scratch, encoding: "utf8" });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
const audit = run.bind(null, "migration-audit.ts", "--json", "--dir");
const scan = run.bind(null, "db-scan.ts", "--json", "--root");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The rules of every file with findings, each rule once. */
function rulesByFile({ out }: { readonly out: string }): Map<string, string> {
  const parsed: unknown = JSON.parse(out);
  const findings = isRecord(parsed) ? parsed["findings"] : undefined;
  if (!Array.isArray(findings)) throw new Error(`no findings in ${out}`);
  const found = new Map<string, Set<string>>();
  for (const item of findings.filter(isRecord)) {
    const file = String(item["file"]);
    found.set(file, (found.get(file) ?? new Set()).add(String(item["rule"])));
  }
  return new Map([...found].map(([file, rules]) => [file, [...rules].toSorted().join(", ")]));
}
const reported = (result: { readonly out: string }) =>
  [...rulesByFile(result)].map(([file, rules]) => `${file}: ${rules}`);

const table = (text: string) =>
  text
    .trim()
    .split("\n")
    .map((line) => {
      const at = line.indexOf(" | ");
      const code = line.slice(at + 3).replaceAll(" --> ", "\n--> statement-breakpoint\n");
      return { rules: line.slice(0, at).trim(), code: code.replaceAll("\\n", "\n") };
    });

/** Runs every row of a table as one file and compares the findings, row by row. */
function expectTable(
  rows: ReturnType<typeof table>,
  file: (row: number) => string,
  output: { readonly out: string },
): void {
  const found = rulesByFile(output);
  const actual = rows.map(({ code }, i) => ({ code, rules: found.get(file(i)) ?? "-" }));
  expect(actual).toEqual(rows.map(({ code, rules }) => ({ code, rules })));
}

/** A 0.x folder; every migration but the first starts from the tables t(id, a, b) and u(id). */
function migrations(dialect: string, sql: readonly string[]): Record<string, string> {
  const columns = (...names: readonly string[]) => ({
    columns: Object.fromEntries(names.map((name) => [name, {}])),
  });
  const snapshot = JSON.stringify({ tables: { t: columns("id", "a", "b"), u: columns("id") } });
  const texts = ["CREATE TABLE first (id int);", ...sql];
  const number = (i: number) => String(i).padStart(4, "0");
  const entries = texts.map((_, i) => ({ tag: `${number(i)}_m`, when: i + 1 }));
  return {
    "meta/_journal.json": JSON.stringify({ dialect, entries }),
    ...Object.fromEntries(texts.map((text, i) => [`${number(i)}_m.sql`, text])),
    ...Object.fromEntries(texts.map((_, i) => [`meta/${number(i)}_snapshot.json`, snapshot])),
  };
}

const POSTGRES = table(String.raw`
not-null-without-default | ALTER TABLE t ADD COLUMN c numeric(10, 2) NOT NULL;
not-null-without-default | ALTER TABLE t ADD COLUMN c text NOT NULL, ADD COLUMN d text DEFAULT 'x';
not-null-without-default | ALTER TABLE t ADD COLUMN c text DEFAULT NULL NOT NULL;
not-null-without-default | ALTER TABLE t ADD COLUMN "default" text NOT NULL;
- | ALTER TABLE t ADD COLUMN c bigserial NOT NULL;
- | ALTER TABLE t ADD COLUMN c int NOT NULL GENERATED ALWAYS AS IDENTITY;
- | ALTER TABLE t ADD COLUMN c int GENERATED ALWAYS AS (id * 2) STORED NOT NULL;
- | ALTER TABLE t ADD COLUMN c text CHECK (c IS NOT NULL OR a IS NULL);
destructive-statement | -- destructive:\nDROP TABLE t;
destructive-statement | /*\n-- destructive: an old note\n*/\nDROP TABLE t;
- | -- destructive: nothing reads it\nDROP TABLE t;
destructive-statement | DO 'BEGIN DROP TABLE t; END';
destructive-statement | DO LANGUAGE plpgsql E'BEGIN DELETE FROM t; END';
destructive-statement | /* a /* b */ c */ DROP TABLE t;
- | INSERT INTO t(a) VALUES (E'a\'; DROP TABLE x');
- | DO $$ BEGIN ALTER TABLE t ADD FOREIGN KEY (a) REFERENCES u(id) ON DELETE cascade; EXCEPTION WHEN duplicate_object THEN null; END $$;
constraint-without-not-valid | ALTER TABLE t ADD CONSTRAINT c CHECK (a>0) NOT VALID, ADD CONSTRAINT d CHECK (b>1);
constraint-without-not-valid | ALTER TABLE t ADD FOREIGN KEY (a) REFERENCES u(id);
index-blocks-writes | CREATE INDEX ON t (a);
index-blocks-writes | CREATE TABLE app.t (id int); --> CREATE INDEX i ON t (id);
- | CREATE FUNCTION f() RETURNS int BEGIN ATOMIC SELECT 1; SELECT 2; END;
destructive-statement | DROP VIEW v;
- | ALTER INDEX i RENAME TO j;
destructive-statement | ALTER TABLE t RENAME COLUMN "a b" TO c;
check-with-parameter | CREATE TABLE v (id int, CONSTRAINT "c" CHECK ("v"."id" > $1));
- | CREATE TABLE v (j jsonb, CHECK (j ? 'a'));
`);

const REBUILT = "DROP TABLE t; --> ALTER TABLE __new_t RENAME TO t;";
const SQLITE = table(String.raw`
rebuild-needs-foreign-keys-off | INSERT INTO __new_t(id, a, b) SELECT id, a, b FROM t; --> ${REBUILT}
rebuild-needs-foreign-keys-off | INSERT INTO __new_t SELECT * FROM t; --> ${REBUILT}
rebuild-needs-foreign-keys-off | INSERT INTO __new_t("id","a","b") SELECT "id", trim("a"), "b" FROM t; --> ${REBUILT}
rebuild-drops-columns, rebuild-needs-foreign-keys-off | INSERT INTO __new_t(id, a, b) SELECT id, a, NULL FROM t; --> ${REBUILT}
rebuild-drops-columns, rebuild-needs-foreign-keys-off | INSERT INTO __new_t(id, a, b) SELECT id, a, 0 AS b FROM t; --> ${REBUILT}
- | CREATE TRIGGER g AFTER INSERT ON t BEGIN UPDATE t SET a = CASE WHEN 1 THEN 1 END; DELETE FROM u WHERE id = 1; END;
destructive-statement | CREATE TRIGGER g AFTER INSERT ON t BEGIN DELETE FROM u; UPDATE t SET a = 1 WHERE id = 1; END;
destructive-statement, statements-without-breakpoint | CREATE TRIGGER g AFTER INSERT ON t BEGIN SELECT 1; END; DROP TABLE t;
check-with-parameter | CREATE TABLE v (id int, CONSTRAINT "c" CHECK("v"."id" in (?, ?)));
`);

test.each([
  ["postgresql", POSTGRES],
  ["sqlite", SQLITE],
] as const)("S1 every statement gets its findings: %s", (dialect, rows) => {
  const texts = rows.map(({ code }) => code);
  const dir = folder(migrations(dialect, texts));
  expectTable(rows, (i) => `${String(i + 1).padStart(4, "0")}_m.sql`, audit(dir));
});

test("S2 the 1.0 kit names the dialect postgres", () => {
  const dir = folder({
    "20260101000000_a/snapshot.json": '{"dialect":"postgres","ddl":[]}',
    "20260101000000_a/migration.sql": 'CREATE INDEX "i" ON "t" ("id");',
  });
  expect(reported(audit(dir))).toEqual(["20260101000000_a/migration.sql: index-blocks-writes"]);
});

test("S1 statements in one chunk are one finding: an error for SQLite, else a warning", () => {
  const results = ["postgresql", "sqlite"].map((dialect) =>
    audit(folder(migrations(dialect, ["SELECT 1; SELECT 2; SELECT 3;"]))),
  );
  expect(results.map(({ code, out }) => [code, out.split('"rule"').length])).toEqual([
    [0, 2],
    [1, 2],
  ]);
});

const COMMIT = "git init -q && git add . && git -c user.name=t -c user.email=t@t.test commit -qm a";
const commit = (root: string) => spawnSync("sh", ["-c", COMMIT], { cwd: root });

test("S3 --base: nobody may edit a merged file, so only the new one is judged", () => {
  const dir = folder(migrations("sqlite", ["DROP TABLE t;"]));
  commit(dir);
  expect(reported(audit(dir))).toEqual(["0001_m.sql: destructive-statement"]);
  expect(reported(audit(dir, "--base", "HEAD"))).toEqual([]);
  write(dir, migrations("sqlite", ["DROP TABLE t;", "DROP TABLE u;"]));
  expect(reported(audit(dir, "--base", "HEAD"))).toEqual(["0002_m.sql: destructive-statement"]);
});

test("S3 --base compares by content, also a path that is not ASCII, and says when it cannot", () => {
  const root = folder({ ".gitattributes": "*.sql text eol=crlf\n" });
  const dir = write(join(root, "дб/drizzle"), migrations("sqlite", ["SELECT 1;\n"]));
  commit(root);
  write(dir, { "0001_m.sql": "SELECT 1;\r\n" });
  expect(reported(audit(dir, "--base", "HEAD"))).toEqual([]);
  write(dir, { "0001_m.sql": "SELECT 3;\r\n" });
  expect(reported(audit(dir, "--base", "HEAD"))).toEqual(["0001_m.sql: edited-after-merge"]);
  fs.renameSync(dir, join(root, "moved"));
  const moved = audit(join(root, "moved"), "--base", "HEAD");
  expect(reported(moved)).toEqual(["дб/drizzle/0000_m.sql: nothing-compared"]);
  const journal = '{"dialect":"sqlite","entries":[{"tag":"new","when":1}]}';
  const fresh = write(join(root, "new"), { "meta/_journal.json": journal, "new.sql": "SELECT 1;" });
  const first = audit(fresh, "--base", "HEAD", "--strict");
  expect([first.code, first.out.includes("not checked: HEAD has no")]).toEqual([0, true]);
});

test("S3 --db: tables without the migrations table are a warning, an empty database is not", () => {
  const dir = folder(migrations("sqlite", []));
  const db = new Database(join(dir, "app.db"), { create: true });
  db.run("PRAGMA user_version = 1");
  expect(reported(audit(dir, "--db", join(dir, "app.db")))).toEqual([]);
  db.run("CREATE TABLE t (id int)");
  db.close();
  const found = reported(audit(dir, "--db", join(dir, "app.db")));
  expect(found).toEqual(["(database): nothing-compared"]);
});

/** Every file of the table imports the three modules, so that each rule applies. */
test("S1: the advice for a lost column never asks to edit an applied migration", () => {
  const { out } = audit(folder(migrations("postgresql", ["ALTER TABLE t DROP COLUMN a;"])));
  expect(out).toContain("not merged yet");
  expect(out).toContain("--base");
});

test("S1: dropping a table that the migration made is no loss, dropping any other is", () => {
  const drops = (sql: string) =>
    audit(
      folder(migrations("sqlite", [sql.replaceAll(" --> ", "\n--> statement-breakpoint\n")])),
    ).out.includes("destructive-statement");
  const fill = "INSERT INTO m VALUES (1);";
  expect(drops(`CREATE TABLE m (a int); --> ${fill} --> DROP TABLE m;`)).toBe(false);
  expect(drops("CREATE TEMP TABLE IF NOT EXISTS `m` (a int); --> DROP TABLE m;")).toBe(false);
  expect(drops("DROP TABLE m; --> CREATE TABLE m (a int);")).toBe(true);
  expect(drops("CREATE TABLE IF NOT EXISTS t (a int); --> DROP TABLE t;")).toBe(true);
  const renamed = "ALTER TABLE t RENAME TO m; --> DROP TABLE m;";
  expect(drops(`CREATE TABLE m (a int); --> DROP TABLE m; --> ${renamed}`)).toBe(true);
});

test("S4: a SQLite transaction that reads and then writes begins immediate", () => {
  const read = "const r = tx.select().from(t).get();";
  const change = "tx.update(t).set({ a: 1 }).run();";
  const found = (call: string) =>
    scan(folder({ "src/a.ts": `import { eq } from "drizzle-orm";\n${call}\n` })).out.includes(
      "deferred-sqlite-write",
    );
  expect(found(`db.transaction((tx) => { ${read} ${change} });`)).toBe(true);
  expect(found(`db.transaction(\n  (tx) => {\n${read}\n${change}\n  },\n);`)).toBe(true);
  expect(found(`db.transaction((tx) => { ${read} ${change} }, { behavior: "immediate" });`)).toBe(
    false,
  );
  expect(found(`db.transaction((tx) => { ${read} seen.delete(r); });`)).toBe(false);
  expect(found(`db.transaction((tx) => { ${change} });`)).toBe(false);
  const awaited = "const r = await tx.select().from(t); await tx.delete(t);";
  expect(found(`await db.transaction(async (tx) => { ${awaited} });`)).toBe(false);
});

const IMPORTS = ["bun-sqlite", "pg-core"].map(
  (name) => `import * as p from "drizzle-orm/${name}";`,
);
const SOURCES = table(String.raw`
async-sqlite-transaction | db.transaction(\n  async (tx) => { await g(tx); },\n  { behavior: "x" },\n);
string-built-statement | db.query<Row, []>(${"`SELECT * FROM t WHERE a = ${c}`"}).all();
string-built-statement | db.query("SELECT a, b FROM t WHERE a = " + c).all();
unsafe-dynamic | sql.unsafe<Row[]>(${"`select ${c}`"});
sql-raw-dynamic | sql.raw(b + " a");
sql-raw-dynamic | sql.raw(${"`'${kind}'`"}); sql.raw("a = " + b);
sql-raw-identifier | sql.raw(${'`${alias}."${name}"`'});
timestamp-without-time-zone | p.pgTable("t", { a: p.timestamp("a") });
timestamp-without-time-zone | p.pgTable("t", (t) => ({ a: t.timestamp() }));
timestamp-options-not-read | p.timestamp("a", tz); p.timestamp("a", { ...tz });
pg-enum | p.pgEnum("e", ["a"]);
float-money | p.real("UNIT_PRICE");
float-money | p.pgTable("t", (t) => ({ totalAmount: t.real() }));
check-with-parameter | p.check("c", and(gt(t.a, 0), lt(t.a, 9))!);
query-in-loop | for await (const i of s) { await db.insert(t).values(i); }
query-in-loop | do { await db.delete(t); } while (x);\nfor (const batchId of ids) db.delete(t);
query-in-loop | ids.forEach(function (i) { db.insert(t).values(i); });
query-in-loop | for (const i of ids) { await db.selectDistinct().from(t); }
query-in-loop | await Promise.all(ids.map((i) =>\n  db.delete(t)\n))
timestamp-without-time-zone | if (x) /${"`"}/.exec(y);\np.timestamp("z");
- | db.transaction(\n  (tx) => { g(tx); },\n  { behavior: "x" },\n);\ninterface C { timestamp(): number }\nevent.timestamp();\nconst help = 'p.timestamp("a")';\nfor (let i = 0; i < n; i += CHUNK_SIZE) { await db.insert(t).values(a); }\nsql.raw("a " + "b");\nfor (const i of ids) f(i)\nawait db.delete(t)
- | db.query<Row, []>("SELECT a " + "FROM t").all();\np.real("coffee_ratio"); p.real("syntax_score"); x = { weight: p.real() };\ndb.run(${"`DROP TABLE ${TABLE_NAME}`"}); db.run(${"`DROP TABLE ${quoteIdentifier(name)}`"});\np.timestamp("a", { "withTimezone": true }); p.timestamp("b", { ...tz, withTimezone: true });\nf(ids.map((i) => g(i)), db.delete(t))
- | add.run(${"`user:${id}`"}); pattern.exec(${"`x${s}`"}); cp.exec(${"`ls ${s}`"});\np.check("c", gt(t.end, t.start)); p.check("d", sql${"`${t.a} > 0`"});\ndo { x(); } while (x);\nawait db.delete(t);
`);

const DOMAIN = table(String.raw`
domain-imports-database | import {\n  eq,\n} from "drizzle-orm";
domain-imports-database | import { t } from "../db/schema.js";
domain-imports-database | import "bun:sqlite";
domain-imports-database | const { t } = await import("../db/schema.ts");
- | import { z } from "zod";\nexport const from = "drizzle-orm";
`);

test.each([
  ["src", IMPORTS, SOURCES],
  ["src/domain", [], DOMAIN],
] as const)("S4 every file gets its findings: %s", (place, imports, rows) => {
  const file = (i: number) => `${place}/f${i}.ts`;
  const pragmas = 'c.run("PRAGMA foreign_keys, PRAGMA busy_timeout, PRAGMA journal_mode");';
  const files: Record<string, string> = { "p.ts": pragmas };
  for (const [i, { code }] of rows.entries()) files[file(i)] = [...imports, code].join("\n");
  expectTable(rows, file, scan(folder(files)));
});

test("S4 one cause is one finding, and tests may build statements", () => {
  const messages = (files: Readonly<Record<string, string>>) =>
    scan(folder(files)).out.match(/"message": .*/g) ?? [];
  const loops = `${IMPORTS[0]}\nfor (const a of b) { for (const c of a) { db.delete(t); } }`;
  const times = `${IMPORTS[1]}\np.timestamp("a");\np.timestamp("b");`;
  const two = 'c.run("PRAGMA foreign_keys, PRAGMA journal_mode");';
  const found = messages({ "a.ts": loops, "b.ts": times, "p.ts": two });
  expect(found).toHaveLength(3);
  expect(found.join()).toMatch(/Not set: busy_timeout\.[^]*2 places in/);
  const all = 'c.run("PRAGMA foreign_keys, PRAGMA busy_timeout, PRAGMA journal_mode");';
  const allowed = { "a.test.ts": `${loops}\nsql.raw(a + b);`, "scripts/up.ts": "migrate(db);" };
  expect(messages({ "p.ts": all, ...allowed })).toEqual([]);
});

test("S4 JSX text hides nothing", () => {
  const element = (text: string) =>
    `${IMPORTS[1]}\nconst C = () => <p>${text}</p>;\nexport const z = p.timestamp("z");`;
  const dir = folder({ "a.tsx": element("src/*.ts"), "b.tsx": element("Press the ` key") });
  const found = ["a", "b"].map((name) => `${name}.tsx: timestamp-without-time-zone`);
  expect(reported(scan(dir))).toEqual(found);
});

test("S5 push is found behind a version and options, and only push", () => {
  const scripts = {
    a: "npx drizzle-kit@latest push --force",
    b: "drizzle-kit --config=x.ts push",
    c: "drizzle-kit --config x.ts push",
    d: "drizzle-kit generate --name push && git push",
  };
  const dir = folder({ "a.ts": "", "package.json": JSON.stringify({ scripts }) });
  const found = ["a", "b", "c"].map((name) => `package.json (${name}): kit-push-in-scripts`);
  expect(reported(scan(dir))).toEqual(found);
});

test("S5 what is not read is said, and unreadable input is exit 2 with one line", () => {
  const dir = folder({ "a.ts": "", "open.ts": "\nconst s = `open;" });
  fs.symlinkSync(folder({ "b.ts": "" }), join(dir, "src"));
  expect(scan(dir).out).toContain("src (symbolic link)");
  expect(scan(dir).out).toContain("open.ts:2 to the end");
  const rules = fs.readFileSync(join(SKILL, "assets/database/scan-rules.json"), "utf8");
  const broken = folder({ "r.json": rules.replace('"callee": "check"', '"callee": "("') });
  const locked = folder({ "a.ts": "" });
  fs.chmodSync(join(locked, "a.ts"), 0o000);
  const manifest = folder({ "a.ts": "", "package.json": '{"scripts":{},}' });
  const refused = [scan(manifest), scan(dir, "--rules", join(broken, "r.json"))];
  // Root can read every file.
  for (const { code, err } of process.getuid?.() === 0 ? refused : [...refused, scan(locked)])
    expect([code, err.split("\n").length, err.slice(0, 9)]).toEqual([2, 2, "db-scan: "]);
});

const SAME = 'console.log("No schema changes, nothing to migrate");';
test.each([
  [0, SAME],
  [2, `${SAME} console.error("Error: x\\n    at load (schema.ts:1:1)");`],
  [2, `${SAME} console.log("Error  x"); process.exit(1);`],
  [1, 'console.log("missing_hints: 1 unresolved decisions"); process.exit(2);'],
  [1, 'console.error("Error: Interactive prompts require a TTY terminal\\n    at f (a:1:1)");'],
])("S6 the answer of the kit gives exit %d: %s", (code, body) => {
  const root = folder({
    "node_modules/.bin/drizzle-kit": `#!/usr/bin/env bun\n${body}\n`,
    "packages/db/drizzle.config.ts": 'export default { out: "drizzle" };',
    "packages/db/drizzle/0000_a.sql": "SELECT 1;",
  });
  fs.chmodSync(join(root, "node_modules/.bin/drizzle-kit"), 0o755);
  expect(run("schema-drift.ts", "--root", join(root, "packages/db")).code).toBe(code);
});
