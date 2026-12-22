#!/usr/bin/env bun
/**
 * Audits the migration folder of drizzle-kit before a deploy: statements
 * that lose data without a written reason, history that the migrator would
 * apply wrongly or not at all, and migrations that differ from what a
 * database or the main branch already has.
 *
 *   bun migration-audit.ts [--dir <folder>] [--db <file or postgres url>]
 *                          [--base <git ref>] [--table <name>] [--schema <name>]
 *                          [--strict] [--json]
 *
 * It reads both layouts: drizzle-kit 0.x (`meta/_journal.json`, one `.sql`
 * per entry, `meta/<n>_snapshot.json`) and 1.0 (`<timestamp>_<name>/`
 * folders, each with `migration.sql` and `snapshot.json`).
 *
 * Statements (the contract):
 *   1. A statement that destroys data (DROP TABLE, DROP COLUMN, TRUNCATE,
 *      DELETE without WHERE, a change of a column type, a rename, DROP TYPE
 *      or SCHEMA) is an error unless its chunk holds the marker line
 *      `-- destructive: <reason>`. Text in comments and in string literals
 *      is never read as a statement. A DELETE has a filter only when its own
 *      level has a WHERE that names a column; that of a subquery or of a
 *      common table expression does not count. A DELETE in a form this
 *      script does not read (in a MERGE, `DELETE t FROM t`), and a DO block
 *      that deletes, drops or builds a statement with EXECUTE, are errors to
 *      review: the marker clears them too.
 *   2. A SQLite table rebuild (`INSERT INTO __new_t ... SELECT ... FROM t`,
 *      `DROP TABLE t`) that does not copy every column of the previous
 *      snapshot drops those columns: an error without the marker. Every
 *      rebuild is also a warning: it must run with foreign keys off.
 *   3. The history is consistent: every journal entry has its file, every
 *      file has an entry, and the times grow with the order. The 0.x
 *      migrator applies only migrations newer than the last applied one.
 *   4. CREATE or DROP INDEX CONCURRENTLY inside a migration is an error: the
 *      migrator runs in a transaction, where Postgres refuses it.
 *   5. ADD COLUMN ... NOT NULL without DEFAULT on an existing table is an
 *      error: it fails on a table with rows. Two statements in one chunk
 *      (no `--> statement-breakpoint` between them) are an error: the
 *      bun:sqlite migrator runs only the first.
 *   6. Postgres only, warnings: ADD CONSTRAINT (FOREIGN KEY or CHECK)
 *      without NOT VALID, SET NOT NULL, a type change and CREATE INDEX
 *      without CONCURRENTLY on a table this migration did not create.
 *      A VALIDATE CONSTRAINT is a warning when an earlier ALTER TABLE of the
 *      same table runs in the same transaction, whose lock it then keeps:
 *      always in one file, and over all pending files with --db. Without
 *      --db the pending set is unknown; a pair in two files is then named in
 *      the output (`notes` with --json), not reported as a finding.
 *   7. With --db: a migration recorded in the database whose file now has
 *      another hash (edited after it was applied), a migration the 0.x
 *      migrator will skip (not applied, but not newer than the last applied
 *      one), and a recorded migration with no file are errors. The database
 *      is only read.
 *   8. With --base: a migration file that exists in the git ref and differs
 *      from it, or is gone, is an error (edited after merge).
 *
 * Exit codes:
 *   0  no error finding (and no finding at all with --strict)
 *   1  error findings (or any finding with --strict)
 *   2  input error: bad argument, no migration folder, no migration in it,
 *      an unreadable journal, a database or a git ref that cannot be read
 *
 * Results go to stdout, diagnostics to stderr. It changes nothing.
 * Needs Bun; --base needs git.
 */

import { Database } from "bun:sqlite";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { SQL } from "bun";

const USAGE = `Usage: bun migration-audit.ts [options]

Audits a drizzle-kit migration folder (0.x journal or 1.0 folders). Changes nothing.

  --dir <folder>     the migrations folder (default: ./drizzle)
  --db <target>      also compare with the migrations recorded in a database:
                     a SQLite file path, or a postgres:// url (read only)
  --base <ref>       also report migration files that differ from a git ref
  --table <name>     the migrations table (default: __drizzle_migrations)
  --schema <name>    its Postgres schema (default: drizzle)
  --strict           a warning also fails the run
  --json             print the findings as JSON
  --help             print this text

Marker for an intended destructive statement, in the same chunk:
  -- destructive: <the reason, and why no running code needs the data>

Exit codes: 0 no error finding, 1 findings, 2 input error.`;

type Severity = "error" | "warning";

interface Finding {
  readonly rule: string;
  readonly severity: Severity;
  readonly file: string;
  readonly line: number;
  readonly message: string;
}

interface Migration {
  /** The tag (0.x) or the folder name (1.0). */
  readonly name: string;
  /** The path of the SQL file from the migrations folder. */
  readonly shown: string;
  readonly path: string;
  /** The time the migrator compares, in milliseconds. */
  readonly when: number;
  readonly text: string;
  readonly hash: string;
  /** Columns per table before this migration, from the previous snapshot; undefined when unknown. */
  readonly before: ReadonlyMap<string, readonly string[]> | undefined;
}

interface History {
  readonly layout: "0.x" | "1.0";
  readonly dialect: string;
  readonly migrations: readonly Migration[];
}

class InputError extends Error {}

const MARKER = /--\s*destructive:\s*\S/i;
/** The marker counts only in the raw text of the statement's own chunk. */
const marked = (statement: Statement): boolean => MARKER.test(statement.raw);

function parseArgs(argv: readonly string[]) {
  const options = {
    dir: resolve("drizzle"),
    db: undefined as string | undefined,
    base: undefined as string | undefined,
    table: "__drizzle_migrations",
    schema: "drizzle",
    strict: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--dir") options.dir = resolve(value());
    else if (arg === "--db") options.db = value();
    else if (arg === "--base") options.base = value();
    else if (arg === "--table") options.table = value();
    else if (arg === "--schema") options.schema = value();
    else if (arg === "--strict") options.strict = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  if (!/^\w+$/.test(options.table) || !/^\w+$/.test(options.schema))
    throw new InputError("--table and --schema take a plain identifier");
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read ${path}: ${String(error)}`);
  }
}

const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

/** Columns per table of a snapshot of either layout; undefined when the shape is unknown. */
function snapshotColumns(path: string): Map<string, string[]> | undefined {
  if (!existsSync(path)) return undefined;
  const snapshot = readJson(path);
  if (!isRecord(snapshot)) return undefined;
  const tables = new Map<string, string[]>();
  if (isRecord(snapshot["tables"])) {
    for (const [key, table] of Object.entries(snapshot["tables"])) {
      if (!isRecord(table) || !isRecord(table["columns"])) continue;
      const name = typeof table["name"] === "string" ? table["name"] : key;
      tables.set(name, Object.keys(table["columns"]));
    }
    return tables;
  }
  if (Array.isArray(snapshot["ddl"])) {
    for (const entry of snapshot["ddl"]) {
      if (!isRecord(entry) || entry["entityType"] !== "columns") continue;
      const { table, name } = entry;
      if (typeof table !== "string" || typeof name !== "string") continue;
      tables.set(table, [...(tables.get(table) ?? []), name]);
    }
    return tables;
  }
  return undefined;
}

/** 1.0 folder names start with YYYYMMDDHHMMSS. */
function folderMillis(name: string): number {
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/.exec(name);
  if (m === null) return Number.NaN;
  const [y = 0, mo = 1, d = 1, h = 0, mi = 0, s = 0] = m.slice(1).map(Number);
  return Date.UTC(y, mo - 1, d, h, mi, s);
}

function readHistory(dir: string, findings: Finding[]): History {
  if (!existsSync(dir) || !statSync(dir).isDirectory())
    throw new InputError(`not a folder: ${dir}`);
  const journalPath = join(dir, "meta/_journal.json");

  if (existsSync(journalPath)) {
    const journal = readJson(journalPath);
    const entries = isRecord(journal) ? journal["entries"] : undefined;
    if (!isRecord(journal) || !Array.isArray(entries))
      throw new InputError(`${journalPath}: no "entries" list`);
    const dialect = typeof journal["dialect"] === "string" ? journal["dialect"] : "unknown";
    const migrations: Migration[] = [];
    const listed = new Set<string>();
    let previousWhen = -Infinity;
    for (const [index, entry] of entries.entries()) {
      if (!isRecord(entry) || typeof entry["tag"] !== "string" || typeof entry["when"] !== "number")
        throw new InputError(`${journalPath}: entry ${index} has no tag or when`);
      const tag = entry["tag"];
      const when = entry["when"];
      const shown = `${tag}.sql`;
      listed.add(shown);
      if (when <= previousWhen)
        findings.push({
          rule: "journal-order",
          severity: "error",
          file: "meta/_journal.json",
          line: 0,
          message: `${tag}: its time ${when} is not after the previous entry; the migrator skips it on a database that applied the previous one`,
        });
      previousWhen = Math.max(previousWhen, when);
      const path = join(dir, shown);
      if (!existsSync(path)) {
        findings.push({
          rule: "journal-missing-file",
          severity: "error",
          file: "meta/_journal.json",
          line: 0,
          message: `${tag}: listed in the journal, but ${shown} does not exist; the migrator stops there`,
        });
        continue;
      }
      const text = readFileSync(path, "utf8");
      const previous = index === 0 ? undefined : String(index - 1).padStart(4, "0");
      migrations.push({
        name: tag,
        shown,
        path,
        when,
        text,
        hash: sha256(text),
        before:
          previous === undefined
            ? new Map()
            : snapshotColumns(join(dir, "meta", `${previous}_snapshot.json`)),
      });
    }
    for (const file of readdirSync(dir)
      .filter((name) => name.endsWith(".sql"))
      .toSorted()) {
      if (!listed.has(file))
        findings.push({
          rule: "orphan-sql",
          severity: "error",
          file,
          line: 0,
          message: "not listed in meta/_journal.json: the migrator never runs it",
        });
    }
    return { layout: "0.x", dialect, migrations };
  }

  const folders = readdirSync(dir)
    .filter((name) => existsSync(join(dir, name, "migration.sql")))
    .toSorted();
  let dialect = "unknown";
  const migrations: Migration[] = [];
  let before: Map<string, string[]> | undefined = new Map();
  for (const name of folders) {
    const path = join(dir, name, "migration.sql");
    const snapshotPath = join(dir, name, "snapshot.json");
    const snapshot = existsSync(snapshotPath) ? readJson(snapshotPath) : undefined;
    if (isRecord(snapshot) && typeof snapshot["dialect"] === "string")
      dialect = snapshot["dialect"];
    const text = readFileSync(path, "utf8");
    migrations.push({
      name,
      shown: `${name}/migration.sql`,
      path,
      when: folderMillis(name),
      text,
      hash: sha256(text),
      before,
    });
    before = snapshotColumns(snapshotPath);
  }
  return { layout: "1.0", dialect, migrations };
}

// SQL reading ---------------------------------------------------------------

interface Statement {
  /** The statement with comments and string contents blanked. */
  readonly code: string;
  /** The raw text since the end of the previous statement, comments included. */
  readonly raw: string;
  readonly line: number;
  /** The number of the chunk between `--> statement-breakpoint` lines. */
  readonly chunk: number;
}

const DOLLAR_QUOTE = /^\$(?:[a-z_]\w*)?\$/i;

/**
 * Splits SQL into statements at `;` and at `--> statement-breakpoint`,
 * outside comments, string literals and quoted identifiers. Comments become
 * spaces and the contents of string literals become `x`, so no text in them
 * is ever read as SQL. Quoted identifiers keep their names.
 * A dollar-quoted body is a part of its statement and does not end it.
 */
export function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let code = "";
  let start = 0;
  let line = 1;
  let startLine = 1;
  let chunk = 0;
  const flush = (end: number) => {
    if (code.trim() !== "")
      statements.push({ code, raw: sql.slice(start, end), line: startLine, chunk });
    code = "";
    start = end;
  };
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (code.trim() === "") startLine = line;
    if (ch === "\n") line++;
    if (sql.startsWith("--> statement-breakpoint", i)) {
      flush(i);
      chunk++;
      i += "--> statement-breakpoint".length;
      start = i;
    } else if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") i++;
      code += " ";
    } else if (ch === "/" && sql[i + 1] === "*") {
      const end = sql.indexOf("*/", i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      line += (sql.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
      code += " ";
    } else if (ch === "'") {
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1;
      line += (sql.slice(i, j).match(/\n/g) ?? []).length;
      code += "'x'";
      i = j + 1;
    } else if (ch === "$" && DOLLAR_QUOTE.test(sql.slice(i, i + 65))) {
      // The body of a function or a DO block: one statement for the migrator, read as code here.
      const quote = DOLLAR_QUOTE.exec(sql.slice(i, i + 65))?.[0] ?? "$$";
      const end = sql.indexOf(quote, i + quote.length);
      const stop = end === -1 ? sql.length : end + quote.length;
      const body = sql.slice(i + quote.length, end === -1 ? sql.length : end);
      code += ` ${splitStatements(body)
        .map((inner) => inner.code)
        .join(" ; ")} `;
      line += (sql.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
    } else if (ch === '"' || ch === "`") {
      const end = sql.indexOf(ch, i + 1);
      const stop = end === -1 ? sql.length : end + 1;
      code += sql.slice(i, stop);
      i = stop;
    } else if (ch === ";") {
      i++;
      flush(i);
    } else {
      code += ch;
      i++;
    }
  }
  flush(sql.length);
  return statements;
}

const unquote = (name: string): string => name.replace(/^["`[]|["`\]]$/g, "");
const IDENT = String.raw`((?:"[^"]+"|\x60[^\x60]+\x60|\w+)(?:\.(?:"[^"]+"|\x60[^\x60]+\x60|\w+))?)`;
const lastPart = (name: string): string => unquote(name.split(".").at(-1) ?? name);

function createdTable(code: string): string | undefined {
  const table = new RegExp(
    String.raw`^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${IDENT}`,
    "i",
  ).exec(code)?.[1];
  return table === undefined ? undefined : lastPart(table).toLowerCase();
}

const DESTRUCTIVE: readonly { readonly pattern: RegExp; readonly what: string }[] = [
  { pattern: /^\s*TRUNCATE\b/i, what: "TRUNCATE removes every row" },
  {
    // The word COLUMN is optional.
    pattern:
      /^\s*ALTER\s+TABLE\b[\s\S]*\bDROP\s+(?!CONSTRAINT\b|NOT\s+NULL\b|DEFAULT\b|IDENTITY\b|EXPRESSION\b)/i,
    what: "DROP COLUMN removes the data of the column",
  },
  {
    pattern: /\bALTER\s+(COLUMN\s+)?\S+\s+(SET\s+DATA\s+)?TYPE\b/i,
    what: "a type change can lose or reject data and breaks running code",
  },
  {
    pattern: /\bRENAME\s+(COLUMN\s+)?\S+\s+TO\b/i,
    what: "a rename breaks every running version that uses the old name",
  },
  {
    pattern: /\bRENAME\s+TO\b/i,
    what: "a rename breaks every running version that uses the old name",
  },
  {
    pattern: /^\s*DROP\s+(TYPE|SCHEMA|VIEW|MATERIALIZED\s+VIEW)\b/i,
    what: "a DROP removes what running code may use",
  },
  {
    pattern: /^\s*DO\b[\s\S]*\b(EXECUTE|DROP|TRUNCATE|DELETE|MERGE|RENAME)\b/i,
    what: "a DO block with this content can remove data in ways this script cannot read",
  },
];

/** Words of a condition that are not the name of a column. */
const CONDITION_WORDS = new Set(["true", "false", "null", "not", "and", "or", "is", "in", "like"]);

/** `code` from `start` to the end of its own level. Deeper levels become spaces, so positions stay. */
function ownLevel(code: string, start: number): string {
  let depth = 0;
  let text = "";
  for (const ch of code.slice(start)) {
    if (ch === ")") depth--;
    if (depth < 0) break;
    text += depth === 0 ? ch : " ";
    if (ch === "(") depth++;
  }
  return text;
}

/** What is dangerous about a DELETE in the statement, or undefined when every one has a filter. */
function unfilteredDelete(statement: string): string | undefined {
  // The name of a table or a column is no keyword, whatever it is.
  const code = statement.replaceAll(/"[^"]*"|`[^`]*`/g, "name");
  for (const { index } of code.matchAll(/\bDELETE\b/gi)) {
    // ON DELETE CASCADE, a trigger that fires on DELETE, a policy or a right about it.
    if (/(\b(ON|AFTER|BEFORE|OR|FOR|GRANT|REVOKE)\s+|,\s*)$/i.test(code.slice(0, index))) continue;
    const own = ownLevel(code, index);
    if (!/^DELETE\s+FROM\b/i.test(own))
      return "a DELETE in a form this script cannot read may remove every row";
    const where = /\bWHERE\b/i.exec(own);
    if (where === null) return "DELETE without WHERE removes every row";
    const from = where.index + "WHERE".length;
    const tail = /\b(RETURNING|ORDER|LIMIT)\b/i.exec(own.slice(from));
    const to = tail === null ? own.length : from + tail.index;
    const condition = code.slice(index + from, index + to).replaceAll("'x'", " ");
    const words = condition.match(/[a-z_]\w*/gi) ?? [];
    if (words.every((word) => CONDITION_WORDS.has(word.toLowerCase())))
      return "DELETE whose WHERE names no column removes every row or none";
  }
  return undefined;
}

function auditSql(migration: Migration, dialect: string, findings: Finding[]): void {
  const statements = splitStatements(migration.text);
  const created = new Set<string>();
  const report = (rule: string, severity: Severity, statement: Statement, message: string) =>
    findings.push({ rule, severity, file: migration.shown, line: statement.line, message });

  const seenChunks = new Set<number>();
  for (const statement of statements) {
    if (seenChunks.has(statement.chunk))
      report(
        "statements-without-breakpoint",
        "error",
        statement,
        "a second statement in one chunk: the bun:sqlite migrator runs only the first and records the migration as applied; Postgres drivers refuse it. Put `--> statement-breakpoint` between statements",
      );
    seenChunks.add(statement.chunk);
    const create = createdTable(statement.code);
    if (create !== undefined) created.add(create);
  }

  // SQLite rebuilds: INSERT INTO __new_t (...) SELECT ... FROM t, then DROP TABLE t.
  const rebuilt = new Map<string, readonly string[]>();
  for (const statement of statements) {
    const insert = new RegExp(
      String.raw`^\s*INSERT\s+INTO\s+${IDENT}\s*\(([^)]*)\)\s*SELECT\b[\s\S]*\bFROM\s+${IDENT}`,
      "i",
    ).exec(statement.code);
    if (insert === null) continue;
    const target = lastPart(insert[1] ?? "");
    const source = lastPart(insert[3] ?? "");
    if (target.toLowerCase() !== `__new_${source.toLowerCase()}`) continue;
    const copied = (insert[2] ?? "")
      .split(",")
      .map((column) => unquote(column.trim()).toLowerCase());
    rebuilt.set(source.toLowerCase(), copied);
  }

  for (const statement of statements) {
    const code = statement.code;
    const drop = new RegExp(String.raw`^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${IDENT}`, "i").exec(
      code,
    );
    if (drop?.[1] !== undefined) {
      const table = lastPart(drop[1]);
      const copied = rebuilt.get(table.toLowerCase());
      if (copied !== undefined) {
        report(
          "rebuild-needs-foreign-keys-off",
          "warning",
          statement,
          `rebuilds ${table}: run it on a connection with foreign keys off, or rows of tables that reference ${table} with ON DELETE CASCADE are deleted`,
        );
        const columns = migration.before?.get(table);
        const lost = (columns ?? []).filter((column) => !copied.includes(column.toLowerCase()));
        if (columns === undefined)
          console.error(
            `migration-audit: ${migration.shown}: no previous snapshot of ${table}; the columns of its rebuild were not compared`,
          );
        else if (lost.length > 0 && !marked(statement))
          report(
            "rebuild-drops-columns",
            "error",
            statement,
            `the rebuild of ${table} does not copy ${lost.join(", ")}: their data is dropped. Add the marker if intended`,
          );
      } else if (!marked(statement))
        report(
          "destructive-statement",
          "error",
          statement,
          `DROP TABLE ${table} removes the table and its data. Add the marker if intended`,
        );
      continue;
    }

    const renamesRebuild = /^\s*ALTER\s+TABLE\s+["`]?__new_/i.test(code);
    const destroys = renamesRebuild
      ? undefined
      : (DESTRUCTIVE.find(({ pattern }) => pattern.test(code))?.what ?? unfilteredDelete(code));
    if (destroys !== undefined && !marked(statement))
      report(
        "destructive-statement",
        "error",
        statement,
        `${destroys}. Add the marker if intended`,
      );

    if (/\b(CREATE|DROP)\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(code))
      report(
        "concurrently-in-migration",
        "error",
        statement,
        "CONCURRENTLY cannot run inside the migrator's transaction; run it as a separate step",
      );

    const alter = new RegExp(
      String.raw`^\s*ALTER\s+TABLE\s+(?:ONLY\s+)?(?:IF\s+EXISTS\s+)?${IDENT}`,
      "i",
    ).exec(code);
    const altered = alter?.[1] === undefined ? undefined : lastPart(alter[1]).toLowerCase();
    const existing = altered !== undefined && !created.has(altered);
    if (
      existing &&
      /\bADD\s+(COLUMN\s+)?\S+\s+[^,]*\bNOT\s+NULL\b/i.test(code) &&
      !/\bDEFAULT\b/i.test(code) &&
      !/\bADD\s+CONSTRAINT\b/i.test(code)
    )
      report(
        "not-null-without-default",
        "error",
        statement,
        "ADD COLUMN NOT NULL without DEFAULT fails on a table that has rows; add it nullable, backfill, then constrain",
      );

    if (dialect !== "postgresql") continue;
    if (
      existing &&
      /\bADD\s+CONSTRAINT\b[\s\S]*\b(FOREIGN\s+KEY|CHECK)\b/i.test(code) &&
      !/\bNOT\s+VALID\b/i.test(code)
    )
      report(
        "constraint-without-not-valid",
        "warning",
        statement,
        "scans the whole table under a lock; add it NOT VALID, and VALIDATE CONSTRAINT after that is committed: in a later deploy, because all pending migrations share one transaction",
      );
    if (existing && /\bSET\s+NOT\s+NULL\b/i.test(code))
      report(
        "set-not-null-scan",
        "warning",
        statement,
        "scans the whole table under an ACCESS EXCLUSIVE lock; add a NOT NULL constraint NOT VALID and validate it in a later deploy",
      );
    const index = new RegExp(
      String.raw`^\s*CREATE\s+(UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+NOT\s+EXISTS\s+)?\S+\s+ON\s+(?:ONLY\s+)?${IDENT}`,
      "i",
    ).exec(code);
    if (index?.[2] !== undefined && !created.has(lastPart(index[2]).toLowerCase()))
      report(
        "index-blocks-writes",
        "warning",
        statement,
        "CREATE INDEX blocks writes to the table while it builds; on a large table build it CONCURRENTLY as a separate step",
      );
  }
}

/** The table of an ALTER TABLE, and whether the statement only validates a constraint. */
function alteredTable(code: string): { table: string; validates: boolean } | undefined {
  const table = new RegExp(
    String.raw`^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${IDENT}`,
    "i",
  ).exec(code)?.[1];
  if (table === undefined) return undefined;
  return {
    table: lastPart(table).toLowerCase(),
    validates: /\bVALIDATE\s+CONSTRAINT\b/i.test(code),
  };
}

/**
 * The validations that run while an earlier ALTER TABLE of the same table still holds its lock,
 * when all of `migrations` run in one transaction. A table that one of them creates is not seen
 * by anybody else until the end, so it does not count.
 */
function heldLocks(migrations: readonly Migration[]) {
  const altered = new Map<string, Migration>();
  const created = new Set<string>();
  const held: { migration: Migration; line: number; table: string; by: Migration }[] = [];
  for (const migration of migrations) {
    for (const { code, line } of splitStatements(migration.text)) {
      const create = createdTable(code);
      if (create !== undefined) created.add(create);
      const alter = alteredTable(code);
      if (alter === undefined || created.has(alter.table)) continue;
      const by = altered.get(alter.table);
      if (!alter.validates) altered.set(alter.table, by ?? migration);
      else if (by !== undefined) held.push({ migration, line, table: alter.table, by });
    }
  }
  return held;
}

/** Reports what is known to share a transaction; returns a note for what only may share one. */
function auditValidations(
  history: History,
  pending: readonly Migration[] | undefined,
  findings: Finding[],
): string[] {
  if (history.dialect !== "postgresql") return [];
  const certain = [...history.migrations.map((migration) => [migration]), pending ?? []].flatMap(
    heldLocks,
  );
  const seen = new Set<string>();
  for (const { migration, line, table, by } of certain) {
    const place = `${migration.shown}:${line}`;
    if (seen.has(place)) continue;
    seen.add(place);
    findings.push({
      rule: "validate-under-held-lock",
      severity: "warning",
      file: migration.shown,
      line,
      message: `validates a constraint of ${table} in the transaction of an earlier ALTER TABLE (${by.shown}), which keeps its lock until the end. That statement must be committed first: all pending migrations share one transaction, so deploy the two one after the other`,
    });
  }
  if (pending !== undefined) return [];
  return heldLocks(history.migrations)
    .filter(({ migration, line }) => !seen.has(`${migration.shown}:${line}`))
    .map(
      ({ migration, table, by }) =>
        `not checked: ${migration.shown} validates a constraint of ${table} that ${by.shown} altered. Pending together they share one transaction and its lock; --db tells which are pending`,
    );
}

// Database and git -----------------------------------------------------------

interface Applied {
  readonly hash: string;
  readonly when: number;
  readonly name: string | undefined;
}

function parseApplied(rows: readonly unknown[]): Applied[] {
  return rows.flatMap((row) => {
    if (!isRecord(row) || typeof row["hash"] !== "string") return [];
    const name = typeof row["name"] === "string" ? row["name"] : undefined;
    return [{ hash: row["hash"], when: Number(row["created_at"]), name }];
  });
}

async function readApplied(target: string, table: string, schema: string): Promise<Applied[]> {
  if (/^postgres(ql)?:\/\//.test(target)) {
    const sql = new SQL(target, { max: 1, connectionTimeout: 10, prepare: false });
    try {
      const exists: unknown = await sql.unsafe(
        "SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2",
        [schema, table],
      );
      if (!Array.isArray(exists) || exists.length === 0) return [];
      // Both names passed the identifier check of parseArgs.
      const rows: unknown = await sql.unsafe(`SELECT * FROM "${schema}"."${table}"`);
      return parseApplied(Array.isArray(rows) ? rows : []);
    } catch (error) {
      throw new InputError(`cannot read the database: ${String(error)}`);
    } finally {
      await sql.close();
    }
  }
  if (!existsSync(target)) throw new InputError(`no database file: ${target}`);
  let client: Database;
  try {
    client = new Database(target, { readonly: true });
  } catch (error) {
    throw new InputError(`cannot open ${target}: ${String(error)}`);
  }
  try {
    const exists = client
      .query("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = ?")
      .get(table);
    if (exists === null) return [];
    return parseApplied(client.query(`SELECT * FROM "${table}"`).all());
  } catch (error) {
    throw new InputError(`cannot read ${target}: ${String(error)}`);
  } finally {
    client.close();
  }
}

function compareWithDatabase(
  history: History,
  applied: readonly Applied[],
  findings: Finding[],
): Migration[] {
  const byName = history.layout === "1.0";
  const key = (entry: { when: number; name: string | undefined }) =>
    byName ? (entry.name ?? `@${entry.when}`) : `@${entry.when}`;
  const recorded = new Map(applied.map((entry) => [key(entry), entry]));
  const lastApplied = Math.max(-Infinity, ...applied.map((entry) => entry.when));
  const pending: Migration[] = [];
  const seen = new Set<string>();
  for (const migration of history.migrations) {
    const id = key(migration);
    seen.add(id);
    const row = recorded.get(id);
    if (row === undefined) {
      pending.push(migration);
      if (!byName && migration.when <= lastApplied)
        findings.push({
          rule: "skipped-migration",
          severity: "error",
          file: migration.shown,
          line: 0,
          message: `not applied, and not newer than the last applied migration (${lastApplied}): the migrator will never run it`,
        });
      continue;
    }
    if (row.hash !== "" && row.hash !== migration.hash)
      findings.push({
        rule: "edited-after-applied",
        severity: "error",
        file: migration.shown,
        line: 0,
        message:
          "the file differs from the one the database applied; the migrator does not run it again. Restore the file and write a new migration",
      });
  }
  for (const [id, row] of recorded) {
    if (!seen.has(id))
      findings.push({
        rule: "unknown-applied",
        severity: "error",
        file: "(database)",
        line: 0,
        message: `the database recorded ${row.name ?? `a migration of time ${row.when}`}, which has no file here`,
      });
  }
  return pending;
}

function compareWithBase(dir: string, history: History, base: string, findings: Finding[]): void {
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" });
  if (top.status !== 0) throw new InputError(`not in a git repository: ${dir}`);
  const root = top.stdout.trim();
  const verify = spawnSync("git", ["rev-parse", "--verify", `${base}^{commit}`], {
    cwd: dir,
    encoding: "utf8",
  });
  if (verify.status !== 0) throw new InputError(`unknown git ref: ${base}`);
  const listed = spawnSync(
    "git",
    ["ls-tree", "-r", "--name-only", base, "--", relative(root, dir)],
    { cwd: root, encoding: "utf8" },
  );
  if (listed.status !== 0) throw new InputError(`cannot list ${base}: ${listed.stderr.trim()}`);
  const current = new Map(history.migrations.map((m) => [relative(root, m.path), m]));
  for (const path of listed.stdout.split("\n").filter((p) => p.endsWith(".sql"))) {
    const migration = current.get(path);
    const shown = relative(dir, join(root, path));
    if (migration === undefined) {
      findings.push({
        rule: "deleted-after-merge",
        severity: "error",
        file: shown,
        line: 0,
        message: `exists in ${base} but not here`,
      });
      continue;
    }
    const old = spawnSync("git", ["show", `${base}:${path}`], { cwd: root, encoding: "utf8" });
    if (old.status === 0 && old.stdout !== migration.text)
      findings.push({
        rule: "edited-after-merge",
        severity: "error",
        file: shown,
        line: 0,
        message: `differs from ${base}; a merged migration may already be applied somewhere. Write a new migration instead`,
      });
  }
}

async function main(): Promise<number> {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `migration-audit: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`,
    );
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const findings: Finding[] = [];
    const history = readHistory(options.dir, findings);
    if (history.migrations.length === 0 && findings.length === 0)
      throw new InputError(`no migration in ${options.dir}`);
    for (const migration of history.migrations) auditSql(migration, history.dialect, findings);
    let pending: Migration[] | undefined;
    if (options.db !== undefined)
      pending = compareWithDatabase(
        history,
        await readApplied(options.db, options.table, options.schema),
        findings,
      );
    if (options.base !== undefined) compareWithBase(options.dir, history, options.base, findings);
    const notes = auditValidations(history, pending, findings);

    findings.sort((a, b) =>
      a.severity === b.severity
        ? a.file.localeCompare(b.file) || a.line - b.line
        : a.severity === "error"
          ? -1
          : 1,
    );
    const errors = findings.filter((f) => f.severity === "error").length;
    const warnings = findings.length - errors;
    if (options.json) {
      console.log(
        JSON.stringify(
          {
            dir: options.dir,
            layout: history.layout,
            dialect: history.dialect,
            migrations: history.migrations.length,
            pending: pending?.length,
            notes,
            errors,
            warnings,
            findings,
          },
          null,
          2,
        ),
      );
    } else {
      for (const f of findings)
        console.log(
          `${f.line > 0 ? `${f.file}:${f.line}` : f.file}  ${f.severity}  ${f.rule}\n  ${f.message}`,
        );
      const tail = pending === undefined ? "" : `, ${pending.length} pending in the database`;
      for (const note of notes) console.log(note);
      console.log(
        `${history.migrations.length} migrations (${history.layout}, ${history.dialect}), ${errors} errors, ${warnings} warnings${tail}`,
      );
    }
    return errors > 0 || (options.strict && warnings > 0) ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`migration-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(await main());
