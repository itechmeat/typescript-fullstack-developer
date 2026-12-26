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
 *   S7  db-scan: a name in a statement is another finding than a value, and none when it
 *       comes from literals of the file; a loop over tables is no N+1.
 *   S9  db-scan: text from literals of the file and from constants is no finding, whatever
 *       way it takes; a constant that the file fills from outside is one.
 *   S10 db-scan: a quoting function protects a plain place, not quotes and not a $$ body.
 *   S11 db-scan: a marker with a reason accepts the finding of its line and nothing else.
 *   S12 db-scan: --skip leaves out what it names, says so, and refuses what is no rule.
 *   S13 db-scan: a float is money by the name of its column, not a count or a duration.
 *   S8  migration-audit: a table that the migration emptied takes a NOT NULL column.
 *   S5  db-scan: package scripts, unread places, unreadable input.
 *   S6  schema-drift: the answer of the kit decides, not a print of the schema, and the
 *       kit gets the configuration of the project whole.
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
destructive-statement | DO $é$ BEGIN DROP TABLE t; END $é$;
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

test.each(["-a", "-r", "^HEAD", "HEAD..HEAD", "nowhere"])("S3 --base %s is no commit", (ref) => {
  const dir = folder(migrations("sqlite", ["SELECT 1;"]));
  commit(dir);
  const ran = audit(dir, "--base", ref);
  expect([ran.code, ran.out]).toEqual([2, ""]);
  expect(ran.err).toContain(`unknown git ref: ${ref}`);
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
string-built-statement | db.query(${"`DO $b$ BEGIN PERFORM f('${c}'); END $b$`"});
string-built-statement | db.query(${"`DO LANGUAGE plpgsql $$ BEGIN PERFORM f('${c}'); END $$`"});
- | db.query(${"`do ${c}`"});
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

/** `q` stands for the statement: a row is `rules | code around it | statement`. */
const LISTS = [
  'const TABLES = ["a", "b"] as const;',
  "const SPECS = [\n  { table: 'a', column: \"x\" },\n  { table: 'b', column: \"y\" },\n];",
  'const COLUMNS = { created: "created_at", number: "number" } as const;',
  'const grown = ["a"];\ngrown.push(input);',
].join("\n");
const NAME = "string-built-name";
const VALUE = "string-built-statement";
const inLoop = (head: string, sql: string) => `for (const ${head}) client.run(\`${sql}\`, [v]);`;
const inside = (sql: string) =>
  `function f(table: string, column: string, v: string) { client.run(\`${sql}\`); }`;
const NAMES: readonly (readonly [rules: string, code: string])[] = [
  // From literals of the file: nothing to ask.
  ["-", inLoop("table of TABLES", "DELETE FROM ${table} WHERE id = ?")],
  ["-", inLoop("table of ['a', 'b']", 'DELETE FROM "${table}" WHERE id = ?')],
  ["-", inLoop("spec of SPECS", "DELETE FROM ${spec.table} WHERE ${spec.column} = ANY($1)")],
  ["-", inLoop("{ table, column: c } of SPECS", "DELETE FROM ${table} WHERE ${c} IN (?, ?)")],
  ["-", inLoop("[word, column] of Object.entries(COLUMNS)", "SELECT ${column} FROM t")],
  ["-", "TABLES.forEach((table) => client.run(`DELETE FROM ${table}`));"],
  ["-", "const g = (sort: 'a') => client.query(`SELECT id FROM t ORDER BY ${COLUMNS[sort]}`);"],
  [
    "-",
    'const g = (up: boolean) => client.query(`SELECT id FROM t ORDER BY a ${up ? "ASC" : "DESC"}`);',
  ],
  ["-", 'const table = "a";\nclient.run(`DELETE FROM ${table} WHERE id = ?`, [v]);'],
  ["-", 'for (const table of TABLES) client.run("DELETE FROM " + table + " WHERE id = ?", [v]);'],
  // The number of a parameter, and a list of parameters.
  ["-", "const g = (n: string[]) => client.query(`SELECT a FROM t WHERE b = $${n.length}`, n);"],
  [
    "-",
    'const g = (n: string[]) => client.query(`SELECT a FROM t WHERE b IN (${n.map(() => "?").join(", ")})`);',
  ],
  // A name from somewhere else, in each place of a name.
  [NAME, inside("DELETE FROM ${table} WHERE id = ?")],
  [NAME, inside('SELECT a FROM t JOIN "${table}" ON true')],
  [NAME, inside("INSERT INTO ${table} (${column}) VALUES (?)")],
  [NAME, inside("INSERT INTO t (a, ${column}) VALUES (?, ?)")],
  [NAME, inside("UPDATE t SET a = 1, ${column} = ? WHERE id = ?")],
  [NAME, inside("SELECT a, ${column} AS b FROM t")],
  [NAME, inside("SELECT count(${column}) FROM t")],
  [NAME, inside("SELECT a FROM t WHERE a = 1 AND ${column} IS NOT NULL")],
  [NAME, inside("SELECT a FROM t WHERE lower(${column}) = ?")],
  [NAME, inside("SELECT a FROM t WHERE t.${column} = ?")],
  [NAME, inside("SELECT a FROM t ORDER BY a, ${column} LIMIT 5")],
  [NAME, inside("CREATE INDEX i ON t (${column})")],
  [NAME, inside("ALTER TABLE log_${table} ADD COLUMN a text")],
  [NAME, inside("PRAGMA table_info(${table})")],
  [NAME, "const g = (table: string) => client.run('DELETE FROM ' + table);"],
  [NAME, "const g = (table: string) => sql.unsafe(`DELETE FROM ${table} WHERE id = $1`, [v]);"],
  // The list is open: grown, reassigned, from outside, or the name means something else here.
  [NAME, inLoop("table of grown", "DELETE FROM ${table}")],
  [NAME, inLoop("table of ['a', input]", "DELETE FROM ${table}")],
  [NAME, inLoop("table of await load()", "DELETE FROM ${table}")],
  [NAME, "for (const table of TABLES) rows.map((table) => client.run(`DELETE FROM ${table}`));"],
  [NAME, "for (const table of TABLES) f(table);\nclient.run(`DELETE FROM ${table}`);"],
  [NAME, 'let table = "a";\ntable = input;\nclient.run(`DELETE FROM ${table}`);'],
  [NAME, "TABLES.reduce((all, table) => client.run(`DELETE FROM ${table}`));"],
  [NAME, "TABLES.forEach((table) => { table = input; client.run(`DELETE FROM ${table}`); });"],
  // A value stays an error, also beside a name, in quotes, and where a name could stand.
  [VALUE, inLoop("table of TABLES", "DELETE FROM ${table} WHERE id = ${v}")],
  [VALUE, inLoop("table of TABLES", "DELETE FROM ${table} WHERE id = '${table}'")],
  [`${NAME}, ${VALUE}`, inside("DELETE FROM ${table} WHERE id = '${v}'")],
  [`${NAME}, ${VALUE}`, inside("SELECT a FROM t WHERE ${column} = ${v}")],
  [VALUE, inside("SELECT a FROM t WHERE ${v} = b")],
  [VALUE, inside("SELECT a FROM t WHERE ${v}")],
  [VALUE, inside("INSERT INTO t (a) VALUES (${v})")],
  [VALUE, inside("INSERT INTO t (a, b) VALUES (?, ${v})")],
  [VALUE, inside("UPDATE t SET a = ${v}")],
  [VALUE, inside("SELECT a FROM t LIMIT ${v}")],
  [VALUE, inside("SELECT a FROM t ORDER BY a LIMIT ${v}")],
  [VALUE, inside("SELECT a FROM t ORDER BY a <-> ${v}")],
  [VALUE, inside("SELECT a FROM t WHERE a IS DISTINCT FROM ${v}")],
  [VALUE, inside("SELECT a FROM t WHERE a IN (${v})")],
  [VALUE, inside("SELECT a FROM t WHERE a = lower(${v})")],
  [VALUE, inside("SELECT a FROM t WHERE a BETWEEN 1 AND ${v}")],
  [VALUE, inside("ALTER TABLE t ADD COLUMN a text DEFAULT ${v}")],
  [VALUE, "const g = (v: string) => client.run('DELETE FROM t WHERE id = ' + v);"],
  ["unsafe-dynamic", "const g = (v: string) => sql.unsafe(`DELETE FROM t WHERE id = ${v}`);"],
];

test("S7 a name in a statement is a question about its origin, a value is an error", () => {
  const file = (i: number) => `src/f${i}.ts`;
  const pragmas = 'c.run("PRAGMA foreign_keys, PRAGMA busy_timeout, PRAGMA journal_mode");';
  const files = NAMES.map(
    ([, code], i) => [file(i), [IMPORTS[0], LISTS, code].join("\n")] as const,
  );
  const rows = NAMES.map(([rules, code]) => ({ rules, code }));
  const output = scan(folder({ "p.ts": pragmas, ...Object.fromEntries(files) }));
  expectTable(rows, file, output);
  expect(output.out).toContain("allow list");
  const one = scan(
    folder({ "p.ts": pragmas, "a.ts": `${IMPORTS[0]}\n${inside("DELETE FROM ${table}")}` }),
  );
  expect(one.code).toBe(0);
});

test("S7 a loop over tables is no N+1, a loop over rows is", () => {
  const lines = (code: string) => {
    const { out } = scan(folder({ "a.ts": code }));
    const parsed: unknown = JSON.parse(out);
    const findings = isRecord(parsed) ? parsed["findings"] : undefined;
    return Array.isArray(findings) ? findings.filter(isRecord).map((it) => it["line"]) : [];
  };
  for (const code of [
    "for (const table of [users, posts]) await db.delete(table);",
    "for (const table of [users, posts]) {\n  const [row] = await db.select({ n: count() }).from(table);\n}",
    "for (const { table, rows } of seeds) await db.insert(table).values(rows);",
    "for (const spec of specs) await db.update(spec.table).set({ a: 1 });",
    "for (const name of names) await db.query[name].findMany();",
    "for (const name of ['a', 'b']) await db.execute(sql`DELETE FROM ${sql.identifier(name)}`);",
    "for (const name of ['a', 'b']) await db.run(`TRUNCATE ${name}`);",
    "await Promise.all(tables.map((table) => db.delete(table)));",
  ])
    expect([code, lines(code)]).toEqual([code, []]);
  for (const code of [
    "\nfor (const id of [first, second]) await db.delete(users).where(eq(users.id, id));",
    "for (const table of tables)\n  for (const id of ids) await db.delete(table).where(eq(table.id, id));",
    "for (const table of tables) { await db.delete(table);\n  await db.select().from(users); }",
    "\nfor (const user of users) await db.insert(posts).values({ user });",
    "\nfor (const id of ids) await db.execute(sql`DELETE FROM users WHERE id = ${id}`);",
  ])
    expect([code, lines(code)]).toEqual([code, [2]]);
});

const RAW = "sql-raw-dynamic";
const RAW_NAME = "sql-raw-identifier";
const PG = [
  'import { sql } from "drizzle-orm";',
  'import pg from "pg";',
  'import { MODE, modes } from "./modes.ts";',
  "const client = new pg.Client();",
  'const READ_ONLY = "READ ONLY";',
  'const readOnly = "READ ONLY";',
  'const LEVELS = { a: "serializable", b: "repeatable read" } as const;',
  'const NAMES = ["a", "b"] as const;',
].join("\n");
const raw = (text: string) => `sql.raw(\`${text}\`);`;
const ORIGINS: readonly (readonly [rules: string, code: string])[] = [
  // Constants and literals of the file.
  ["-", raw("BEGIN ${READ_ONLY}")],
  ["-", 'sql.raw("BEGIN " + READ_ONLY);'],
  ["-", raw("BEGIN ${readOnly}")],
  ["-", 'sql.raw("BEGIN " + readOnly);'],
  ["-", raw("BEGIN ${MODE}")],
  ["-", `const f = (l: keyof typeof LEVELS) => ${raw("BEGIN ${LEVELS[l]}")}`],
  ["-", `const f = (l: "a", o: boolean) => ${raw('BEGIN ${LEVELS[l]}${o ? ` ${readOnly}` : ""}')}`],
  ["-", `const f = (o: { l: "a" }) => ${raw("BEGIN ${LEVELS[o.l]}")}`],
  ["-", 'for (const name of ["a", "b"]) f(sql.raw(`"${name}"`));'],
  ["-", "NAMES.map((name) => sql.raw(`'${name}'`));"],
  ["-", 'const f = (by: string) => { const c = by === "b" ? "b" : "a"; sql.raw(`"${c}"`); };'],
  ["-", `const mode = (l: "a") => LEVELS[l];\nconst f = (l: "a") => ${raw("BEGIN ${mode(l)}")}`],
  ["-", `function mode(l: "a") { return LEVELS[l]; }\n${raw('BEGIN ${mode("a")}')}`],
  ["-", `const all = [...NAMES, "c"].join(", ");\n${raw("BEGIN ${all}")}`],
  ["-", `const f = (l: "a") => { const mode = LEVELS[l] ?? "x"; ${raw("BEGIN ${mode}")} };`],
  [
    "-",
    `function mode(l: string[]) { const it = l.find((a) => a); return LEVELS[it]; }\n${raw("BEGIN ${mode(input)}")}`,
  ],
  // A constant that is filled with what the project holds.
  ["-", `const LIMIT = Number(process.argv[2]);\n${raw("BEGIN ${LIMIT}")}`],
  ["-", `const TEXT = readFileSync(join(import.meta.dir, "a.sql"), "utf8");\n${raw("a ${TEXT}")}`],
  [
    "-",
    `const ALL = Object.values(modes).filter((it) => is(it, X)).map(({ a: b, c }) => \`"\${b}"."\${c}"\`).join();\n${raw("TRUNCATE ${ALL} CASCADE")}`,
  ],
  // The same forms with something from outside in them.
  [RAW, `const f = (l: "a", tail: string) => ${raw("BEGIN ${LEVELS[l]} ${tail}")}`],
  [RAW, `const f = (tail: string) => sql.raw("BEGIN " + READ_ONLY + tail);`],
  [RAW, raw("BEGIN ${modes.a}")],
  [RAW, `const OPEN: any = { a: "x" };\nOPEN.b = input;\n${raw("BEGIN ${OPEN[l]}")}`],
  [RAW, `const mode = (m: string) => m;\n${raw("BEGIN ${mode(input)}")}`],
  [RAW, `const mode = (l: "a") => LEVELS[l];\nconst f = (mode: any) => ${raw("BEGIN ${mode(1)}")}`],
  [
    RAW,
    `function a() { function mode() { return "x"; } }\nfunction mode(m: string) { return m; }\n${raw("BEGIN ${mode(input)}")}`,
  ],
  [
    RAW,
    `function mode(m: string) { [1].map(() => { return "x"; }); return m; }\n${raw("BEGIN ${mode(input)}")}`,
  ],
  [RAW, `const f = (m: string) => { const mode = m ? m : "x"; ${raw("BEGIN ${mode}")} };`],
  [RAW, `const f = (m: string) => { const mode = m ? "x" : m; ${raw("BEGIN ${mode}")} };`],
  [RAW, `const f = (m?: string) => { const mode = m ?? "x"; ${raw("BEGIN ${mode}")} };`],
  [RAW, `const f = (m: string) => { const mode = LEVELS[1] ?? m; ${raw("BEGIN ${mode}")} };`],
  [RAW, `const f = (m: string) => { const mode = \`a \${m}\`; ${raw("BEGIN ${mode}")} };`],
  [RAW, `const f = (m: string) => { const all = [...NAMES, m].join(); ${raw("BEGIN ${all}")} };`],
  [RAW_NAME, 'const f = (by: string) => { const c = by === "b" ? by : "a"; sql.raw(`"${c}"`); };'],
  // Every argument of a call is judged, not only the branches of a choice in the last one.
  ["-", raw('SELECT ${"".concat("a", o ? " ASC" : " DESC")}')],
  ["-", raw('SELECT ${NAMES.concat(["c"], o ? "d" : "e").join(o ? ", " : ",")}')],
  [RAW, raw('SELECT ${"".concat(input, o ? " ASC" : " DESC")}')],
  [RAW, raw('SELECT ${NAMES.concat(input, o ? "d" : "e").join()}')],
  // A second name for an object changes it, a second name for a text does not.
  ["-", `const one = ["a"];\nconst two = one;\nf(two[0]);\n${raw("SELECT ${one[0]}")}`],
  ["-", `let two = readOnly;\ntwo = input;\n${raw("BEGIN ${readOnly}")}`],
  ["-", `const one = ["a"];\nif (two === one) two[0] = input;\n${raw("SELECT ${one[0]}")}`],
  [RAW, `const one = ["a"];\nconst two = one;\ntwo[0] = input;\n${raw("SELECT ${one[0]}")}`],
  [RAW, `const one = ["a"];\nconst two: string[] = one;\ntwo.push(v);\n${raw("a ${one[0]}")}`],
  [
    RAW,
    `const one = ["a"];\nconst two = one;\nconst three = two;\nObject.assign(three, v);\n${raw("a ${one[0]}")}`,
  ],
  [RAW, `const one: any = { a: ["a"] };\none.a.push(input);\n${raw("SELECT ${one.a}")}`],
  // The spelling of a constant promises nothing when the file fills it from outside.
  [RAW, `const f = (req: any) => { const MODE = req.query.mode; ${raw("BEGIN ${MODE}")} };`],
  [RAW, `const f = (MODE: string) => ${raw("BEGIN ${MODE}")}`],
  [RAW, `const f = ({ MODE }: any) => ${raw("BEGIN ${MODE}")}`],
  [RAW, `const OWN = await ask();\n${raw("BEGIN ${OWN}")}`],
  [RAW, `const OWN = await ask();\nconst NEXT = \`a \${OWN}\`;\n${raw("BEGIN ${NEXT}")}`],
  [RAW, `let OWN = "a";\nconst f = (m: string) => { OWN = m; ${raw("BEGIN ${OWN}")} };`],
  [RAW, `const f = (m: string[]) => { const OWN = m.join(); ${raw("BEGIN ${OWN}")} };`],
  [RAW, `const f = (m: string[]) => { const OWN = m.filter(Boolean).join(); ${raw("a ${OWN}")} };`],
  [RAW, `const OWN = NAMES.map((name) => ask(name)).join();\n${raw("BEGIN ${OWN}")}`],
];

/** Runs every row as a file of its own, under the same head. */
function expectRows(head: string, list: readonly (readonly [rules: string, code: string])[]): void {
  const file = (i: number) => `src/f${i}.ts`;
  const files = list.map(([, code], i) => [file(i), `${head}\n${code}`] as const);
  const rows = list.map(([rules, code]) => ({ rules, code }));
  expectTable(rows, file, scan(folder(Object.fromEntries(files))));
}

test("S9 text is judged by where it comes from", () => expectRows(PG, ORIGINS));

test("S7 a word of a type or a default is no parameter, a parameter of that name is", () => {
  const by = "client.query(`SELECT id FROM t ORDER BY ${LEVELS[sort]}`);";
  expectRows(PG, [
    ["-", `const f = (sort: keyof typeof LEVELS) => ${by}`],
    ["-", `const f = (sort = LEVELS.a) => ${by}`],
    [NAME, `const f = (LEVELS: Record<string, string>, sort: string) => ${by}`],
    [NAME, `const f = (sort: string, LEVELS = { a: sort }) => ${by}`],
  ]);
});

const quoted = (text: string) => `const f = (v: string) => client.query(\`${text}\`);`;
const HEAD = "CREATE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS";
const LONG = `$${"b".repeat(90)}$`;
const RUN_BY_POSTGRES = [
  `${HEAD} #`,
  "CREATE OR REPLACE PROCEDURE p() AS # LANGUAGE sql",
  "DO #",
  "DO LANGUAGE plpgsql #",
  "SELECT cron.schedule('a', '* * * * *', #)",
  "SELECT * FROM dblink('b', #) AS t (a int)",
];
const QUOTED: readonly (readonly [rules: string, code: string])[] = [
  // A plain place: the function sets the quotes itself.
  ["-", quoted("ALTER ROLE app PASSWORD ${client.escapeLiteral(v)}")],
  ["-", quoted("ALTER ROLE app PASSWORD ${escapeLiteral(v)}")],
  ["-", quoted("SET search_path = ${pg.escapeLiteral(v)}")],
  ["-", quoted("COPY (SELECT a FROM t WHERE a = ${pg.escapeLiteral(v)}) TO STDOUT")],
  ["-", quoted("DROP TABLE ${pg.escapeIdentifier(v.trim())}")],
  ["-", "const f = (v: string) => sql.unsafe(`COPY t TO ${pg.escapeLiteral(v)}`);"],
  ["-", "const f = (v: string) => sql.raw(`SET x = ${pg.escapeLiteral(v)}`);"],
  [
    "-",
    "const f = (v: string) => { const q = pg.escapeLiteral(v); client.query(`SET x = ${q}`); };",
  ],
  ["-", quoted("SELECT a -- it's a note\nFROM t WHERE a = ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT 'a', $$b$$, ${pg.escapeLiteral(v)}")],
  // The whole body in one call, and a literal of the file inside a body.
  ["-", quoted(`${HEAD} \${pg.escapeLiteral(v)}`)],
  [
    "-",
    `const c = "orders";\nclient.query(\`${HEAD} $$ BEGIN PERFORM pg_notify(\${pg.escapeLiteral(c)}, ''); END $$\`);`,
  ],
  // Inside quotes the quotes of the call end the text.
  [VALUE, quoted("SELECT a FROM t WHERE a = '${pg.escapeLiteral(v)}'")],
  [VALUE, quoted("SELECT a FROM t WHERE a = '${pg.escapeIdentifier(v)}'")],
  [RAW, "const f = (v: string) => sql.raw(`SET x = '${pg.escapeLiteral(v)}'`);"],
  // A value may hold the end of the body.
  [VALUE, quoted(`${HEAD} $$ BEGIN PERFORM pg_notify(\${pg.escapeLiteral(v)}, ''); END $$`)],
  [VALUE, quoted(`${HEAD} $b$ BEGIN PERFORM a(\${pg.escapeLiteral(v)}); END $b$`)],
  [VALUE, quoted(`${HEAD} $$ BEGIN IF a = \${pg.escapeLiteral(v)} THEN END IF; END $$`)],
  [
    VALUE,
    `const f = (v: string) => { const q = pg.escapeLiteral(v); client.query(\`${HEAD} $$ BEGIN PERFORM a(\${q}); END $$\`); };`,
  ],
  [VALUE, quoted(`${HEAD} $$ BEGIN PERFORM a(\${pg.escapeLiteral(v, o ? "a" : "b")}); END $$`)],
  // A comment has no quotes: a line break or the end mark in the value leaves it.
  [VALUE, quoted("SELECT a FROM t -- ${pg.escapeLiteral(v)}")],
  [VALUE, quoted("SELECT a FROM t /* ${pg.escapeLiteral(v)} */")],
  [VALUE, quoted("SELECT a /* b /* c */ ${pg.escapeIdentifier(v)} */ FROM t")],
  [VALUE, quoted("SELECT a -- it's\\n, '${pg.escapeLiteral(v)}'")],
  ["-", quoted("SELECT a FROM t -- it's\\nWHERE a = ${pg.escapeLiteral(v)}")],
  ["-", quoted("/* don't /* won't */ */ SELECT ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT 'a--b', '/*', ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT a FROM t -- ${pg.escapeLiteral('note')}")],
  // In E'...' a backslash keeps the quote inside, in '...' it does not.
  [VALUE, quoted("SELECT E'it\\\\'s ${pg.escapeLiteral(v)}'")],
  [VALUE, quoted("SELECT e'it''s \\\\' ${pg.escapeLiteral(v)}'")],
  ["-", quoted("SELECT E'a\\\\\\\\', ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT 'a\\\\', ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT 'it''s', ${pg.escapeLiteral(v)}")],
  // A mark in a comment of a body still ends the body.
  ["-", quoted(`${HEAD} $$ BEGIN -- it's\nEND $$; SELECT \${pg.escapeLiteral(v)}`)],
  ["-", quoted(`${HEAD} $$ BEGIN END; -- done $$; SELECT \${pg.escapeLiteral(v)}`)],
  // The text that JavaScript makes of the source is judged: an escape may be a quote.
  [VALUE, quoted("SELECT \\x27${pg.escapeLiteral(v)}\\x27")],
  [VALUE, quoted("SELECT \\u0027${pg.escapeLiteral(v)}\\u0027")],
  [VALUE, quoted("SELECT \\u{27}${pg.escapeLiteral(v)}\\u{027}")],
  [VALUE, "const f = (v: any) => client.query('SELECT \\47' + pg.escapeLiteral(v) + '\\47');"],
  [RAW, `const f = (v: any) => ${raw("SELECT a -\\\n- ${pg.escapeLiteral(v)}")}`],
  ["-", quoted("SELECT \\x41, \\u{41}, \\X27, ${pg.escapeLiteral(v)}")],
  ["-", quoted("SELECT \\x27a\\u0027, ${pg.escapeLiteral(v)}")],
  // The mark of a body: any letter, any length. A dollar inside a name begins none.
  [VALUE, quoted(`${HEAD} $é$ BEGIN PERFORM a(\${pg.escapeLiteral(v)}); END $é$`)],
  [VALUE, quoted(`${HEAD} ${LONG} BEGIN PERFORM a(\${pg.escapeLiteral(v)}); END ${LONG}`)],
  ["-", quoted(`${HEAD} $é$ BEGIN END $é$; SELECT \${pg.escapeLiteral(v)}`)],
  ["-", quoted("SELECT é$b$, ${pg.escapeLiteral(v)}")],
  // A literal before the call may open the quotes: the place cannot be told then.
  [RAW, `const a = "SELECT '";\nconst f = (v: any) => ${raw("${a}${pg.escapeLiteral(v)}'")}`],
  [
    RAW,
    `const a = "SELECT '", z = "'";\nconst f = (v: any) => ${raw("${a} ${pg.escapeLiteral(v)}${z}")}`,
  ],
  [
    RAW,
    `const a = { b: o ? "a -- " : "a " };\nconst f = (v: any) => ${raw("${a.b} ${pg.escapeLiteral(v)}")}`,
  ],
  [
    RAW,
    `function a() { return "a $$ "; }\nconst f = (v: any) => ${raw("${a()} ${pg.escapeLiteral(v)}")}`,
  ],
  [VALUE, quoted("SELECT ${MODE}${pg.escapeLiteral(v)}'")],
  ["-", `const a = "SELECT ";\nconst f = (v: any) => ${raw("${a} ${pg.escapeLiteral(v)}")}`],
  [
    "-",
    `const a = NAMES.map((it) => \`"\${it}"\`).join(", ");\nconst f = (v: any) => ${raw("a ${a}, 'it''s', ${pg.escapeLiteral(v)}")}`,
  ],
  ["-", `const a = "'";\n${raw("SELECT ${a}b${a}, ${pg.escapeLiteral('note')}")}`],
  // The argument is a statement where Postgres runs it, and data anywhere else.
  ...RUN_BY_POSTGRES.flatMap((text): [rules: string, code: string][] => {
    const body = (inner: string) =>
      raw(
        text.replace("#", () => `\${pg.escapeLiteral(\`DELETE FROM t WHERE a = \${${inner}}\`)}`),
      );
    return [
      [RAW, body("v")],
      ["-", body("pg.escapeLiteral(v)")],
    ];
  }),
  ["-", quoted("SELECT ${pg.escapeLiteral(`SELECT ${v}`)} AS label")],
  ["-", quoted("SELECT a AS b, ${pg.escapeLiteral(`please select ${v};`)}")],
  ["-", quoted(`${HEAD} $$ BEGIN END $$; SELECT \${pg.escapeLiteral(\`Update \${v};\`)}`)],
  // Behind a substitution the place is not known: what reads as a statement is judged as one.
  [RAW, `const f = (v: any) => ${raw("${MODE} ${pg.escapeLiteral(`BEGIN SELECT ${v}; END`)}")}`],
  ["-", `const f = (v: any) => ${raw("${MODE} ${pg.escapeLiteral(`a ${v}`)}")}`],
  // Only what is inside the call is quoted, and it protects one level.
  [VALUE, quoted("SELECT ${pg.escapeLiteral(v)} WHERE a = ${v}")],
  [VALUE, quoted("SELECT a FROM t WHERE a = ${pg.escapeLiteral(v) + v}")],
  [VALUE, quoted(`${HEAD} \${pg.escapeLiteral(\`BEGIN UPDATE t SET a = \${v}; END\`)}`)],
];
test("S10 a quoting function is judged by its place", () => expectRows(PG, QUOTED));

test("S11 a marker with a reason accepts the finding of its line and nothing else", () => {
  const lines = (code: string) => {
    const { out, code: exit } = scan(folder({ "a.ts": code }));
    const parsed: unknown = JSON.parse(out);
    const findings = isRecord(parsed) ? parsed["findings"] : undefined;
    if (!Array.isArray(findings)) throw new Error(out);
    const found = findings.filter(isRecord).map((it) => [it["line"], it["rule"]].join(" "));
    return [String(exit), ...found.toSorted()];
  };
  const bad = "sql.raw(b + c);";
  const marker = (rule = RAW, reason = ": from a checked list") =>
    `db-scan-ignore ${rule}${reason}`;
  const none = "1 ignore-without-reason";
  const unused = "1 ignore-unused";
  const cases: readonly (readonly [string, readonly string[]])[] = [
    [`${bad} // ${marker()}`, []],
    [`// ${marker()}\n${bad}`, []],
    [`/* ${marker()} */\n${bad}`, []],
    [`// ${marker()}\n\n${bad}`, [`3 ${RAW}`, unused]],
    [`${bad} // ${marker()}\n${bad}`, [`2 ${RAW}`]],
    [`sql.raw("a"); // ${marker()}`, [unused]],
    [`${bad} // ${marker("float-money")}`, [`1 ${RAW}`, unused]],
    [`${bad} // ${marker("no-such-rule")}`, [`1 ${RAW}`, unused]],
    [`${bad} // ${marker(RAW, "")}`, [`1 ${RAW}`, none]],
    [`${bad} // ${marker(RAW, ":")}`, [`1 ${RAW}`, none]],
    [`/* ${marker(RAW, ":")} */\n${bad}`, [`2 ${RAW}`, none]],
    [`${bad} // ${marker("", ": why")}`, [`1 ${RAW}`, none]],
    // Prose that names the marker.
    [`${bad} // ${marker("", "")}`, [`1 ${RAW}`]],
    [`// Write ${marker("", "")}\n${bad}`, [`2 ${RAW}`]],
    // The bare word alone on its line is a marker that is not finished.
    [`// ${marker("", "")}\n${bad}`, [`2 ${RAW}`, none]],
    [`/*\n * ${marker("", "")}\n */\n${bad}`, [`4 ${RAW}`, "2 ignore-without-reason"]],
    // Beside a brace of the code a marker has its own line only; a pair around it is JSX.
    [`if (b) {\n} // ${marker()}\n${bad}`, [`3 ${RAW}`, "2 ignore-unused"]],
    [`if (b)\n{ // ${marker()}\n${bad} }`, [`3 ${RAW}`, "2 ignore-unused"]],
    [`{/* ${marker()} */}\n${bad}`, []],
    [`${bad} const s = "// ${marker()}";`, [`1 ${RAW}`]],
  ];
  for (const [code, found] of cases)
    expect([code, lines(code)]).toEqual([
      code,
      [found.length === 0 ? "0" : "1", ...found.toSorted()],
    ]);
  // A rule that reports once per file: each place has its marker.
  const times = (...ends: readonly string[]) =>
    [IMPORTS[1], ...ends.map((end) => `p.timestamp("a"); ${end}`)].join("\n");
  const zone = "timestamp-without-time-zone";
  const accepted = `// ${marker(zone)}`;
  expect(lines(times(accepted, ""))).toEqual(["0", `3 ${zone}`]);
  expect(lines(times("", accepted))).toEqual(["0", `2 ${zone}`]);
  expect(lines(times(accepted, accepted))).toEqual(["0"]);
});

test("S12 --skip leaves out what it names, says so, and refuses what is no rule", () => {
  const dir = folder({
    "a.ts": `${PG}\nsql.raw(b + c);\nconst f = (t: string) => client.query(\`DROP TABLE \${t}\`);`,
    "package.json": '{"scripts":{"up":"drizzle-kit push"}}',
  });
  const rules = (...args: readonly string[]) => {
    const { out, err, code } = scan(dir, ...args);
    return [[...rulesByFile({ out }).values()].toSorted().join(" + "), err, code];
  };
  const push = "kit-push-in-scripts";
  expect(rules()).toEqual([`${push} + ${RAW}, ${NAME}`, "", 1]);
  const said = (list: string) => `db-scan: left out by --skip: ${list}\n`;
  expect(rules("--skip", RAW)).toEqual([`${push} + ${NAME}`, said(RAW), 0]);
  // The rule for a name is its own, also when the rule for the value is left out.
  expect(rules("--skip", VALUE)).toEqual([`${push} + ${RAW}, ${NAME}`, said(VALUE), 1]);
  expect(rules("--skip", push, "--skip", NAME)).toEqual([RAW, said(`${push}, ${NAME}`), 1]);
  const parsed: unknown = JSON.parse(scan(dir, "--skip", RAW).out);
  expect(isRecord(parsed) ? parsed["skipped"] : undefined).toEqual([RAW]);
  const list: unknown = JSON.parse(
    fs.readFileSync(join(SKILL, "assets/database/scan-rules.json"), "utf8"),
  );
  const known =
    isRecord(list) && Array.isArray(list["rules"]) ? list["rules"].filter(isRecord) : [];
  const every = known.flatMap((rule) => ["--skip", String(rule["id"])]);
  for (const [args, message] of [
    [
      ["--skip", "no-such-rule"],
      "--skip no-such-rule: no such rule; the rules are sql-raw-dynamic",
    ],
    [["--skip"], "--skip"],
    [every, "--skip leaves every rule out: nothing would be checked"],
  ] as const) {
    const { code, err, out } = scan(dir, ...args);
    expect([code, out]).toEqual([2, ""]);
    expect(err).toContain(message);
  }
  // A rule that is left out costs nothing, and a chain of constants is read once.
  const chain = (first: string, name: string, ...args: readonly string[]) => {
    const links = Array.from(
      { length: 40 },
      (_, i) => `const ${name}${i + 1} = o ? ${name}${i} : ${name}${i};`,
    );
    const code = [PG, `const ${name}0 = ${first};`, ...links, raw(`BEGIN \${${name}40}`)];
    const script = join(SKILL, "scripts/database/db-scan.ts");
    const root = folder({ "a.ts": code.join("\n") });
    const argv = [script, "--root", root, ...args];
    return spawnSync("bun", argv, { cwd: scratch, timeout: 20_000 }).status;
  };
  expect(chain('"x"', "a", "--skip", RAW)).toBe(0);
  expect(chain('"x"', "a")).toBe(0);
  expect(chain("ask()", "A")).toBe(1);
  expect(chain("modes.a", "A")).toBe(0);
  // The marker of a rule that is left out records nothing false.
  const marked = folder({ "a.ts": `sql.raw(b + c); // db-scan-ignore ${RAW}: a checked list` });
  expect(scan(marked, "--skip", RAW).code).toBe(0);
});

test("S13 a float is money by the name of its column", () => {
  const column = (name: string) => `p.doublePrecision("${name}");`;
  const money =
    "price unit_price total amount grandTotal api_cost_usd estimatedCost cost_per_token costPerMillionTokens tokens_cost price_ms fee_rate amount_per_km";
  const other =
    "total_tokens totalTokens latency_total_ms total_score balance_ratio amount_ml totalSeconds total_distance_km cost_ratio TOTAL_TOKENS coffee subtotals_count";
  expectRows(IMPORTS[1] ?? "", [
    ...money.split(" ").map((name) => ["float-money", column(name)] as const),
    ...other.split(" ").map((name) => ["-", column(name)] as const),
  ]);
  const { out } = scan(folder({ "a.ts": `${IMPORTS[1]}\n${column("api_cost_usd")}` }));
  expect(out).toContain("below the minor unit");
});

test.each(["sqlite", "postgresql"])(
  "S8 an emptied table takes a NOT NULL column: %s",
  (dialect) => {
    const add = "ALTER TABLE t ADD COLUMN c text NOT NULL;";
    const isRefused = (sql: string) =>
      audit(
        folder(migrations(dialect, [sql.replaceAll(" --> ", "\n--> statement-breakpoint\n")])),
      ).out.includes("not-null-without-default");
    for (const sql of [
      `DELETE FROM t; --> ${add}`,
      `DELETE FROM "t"; --> UPDATE u SET id = 1; --> INSERT INTO u VALUES (1); --> ${add}`,
      `DELETE FROM t; --> ${add} --> INSERT INTO t VALUES (1, 'a', 'b', 'c');`,
    ])
      expect([sql, isRefused(sql)]).toEqual([sql, false]);
    for (const sql of [
      add,
      `${add} --> DELETE FROM t;`,
      `DELETE FROM u; --> ${add}`,
      `DELETE FROM t WHERE a = 1; --> ${add}`,
      `DELETE FROM t; --> INSERT INTO "t"(id) VALUES (1); --> ${add}`,
      `DELETE FROM t; --> INSERT INTO t(id) SELECT id FROM u; --> ${add}`,
      `DELETE FROM t; --> WITH x AS (SELECT 1) INSERT INTO t(id) SELECT * FROM x; --> ${add}`,
      `DELETE FROM t; --> DROP TABLE t; --> ALTER TABLE u RENAME TO t; --> ${add}`,
    ])
      expect([sql, isRefused(sql)]).toEqual([sql, true]);
  },
);

test("S8 what SQLite does with the column agrees", () => {
  const runs = (...statements: readonly string[]) => {
    const db = new Database(":memory:");
    db.run("CREATE TABLE t (id int)");
    db.run("INSERT INTO t VALUES (1)");
    try {
      for (const statement of statements) db.run(statement);
      return true;
    } catch {
      return false;
    } finally {
      db.close();
    }
  };
  const add = "ALTER TABLE t ADD COLUMN c text NOT NULL";
  expect(runs(add)).toBe(false);
  expect(runs("BEGIN", "DELETE FROM t", add, "COMMIT")).toBe(true);
  expect(runs("DELETE FROM t", "INSERT INTO t VALUES (2)", add)).toBe(false);
});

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

test("S6 the kit gets the functions and the patterns of the configuration", () => {
  const root = folder({
    // A kit that loads the configuration it is given, as the real one does.
    "node_modules/.bin/drizzle-kit": `#!/usr/bin/env bun
const { default: config } = await import(process.argv[process.argv.indexOf("--config") + 1]);
const isWhole = config.name() === "own" && config.only.test("app_a") && config.schema === "./s.ts";
console.log(isWhole && config.out !== "drizzle" ? "No schema changes" : "Error: a part is lost");
`,
    "name.ts": 'export const own = () => "own";',
    "drizzle.config.ts":
      'import { own } from "./name.ts";\nexport default { out: "drizzle", schema: "./s.ts", name: () => own(), only: /^app_/ };',
    "drizzle/0000_a.sql": "SELECT 1;",
  });
  fs.chmodSync(join(root, "node_modules/.bin/drizzle-kit"), 0o755);
  const { code, err } = run("schema-drift.ts", "--root", root);
  expect([code, err]).toEqual([0, ""]);
  expect(run("schema-drift.ts", "--help").out).toContain("runs the project's kit configuration");
});
