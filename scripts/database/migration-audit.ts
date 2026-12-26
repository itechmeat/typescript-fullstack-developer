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
 *      DELETE without WHERE) or breaks running code (a change of a column type,
 *      a rename, DROP TYPE, SCHEMA or VIEW) is an error unless a line comment
 *      of its chunk is the marker `-- destructive: <reason>`. Text in comments and in string literals
 *      is never read as a statement. A DELETE has a filter only when its own
 *      level has a WHERE that names a column; that of a subquery or of a
 *      common table expression does not count. A DELETE in a form this
 *      script does not read (in a MERGE, `DELETE t FROM t`), and a DO block
 *      that deletes, drops or builds a statement with EXECUTE, are errors to
 *      review: the marker clears them too.
 *      Dropping a table that an earlier statement of the same migration created
 *      loses nothing and is no finding.
 *   2. A SQLite table rebuild (`INSERT INTO __new_t ... SELECT ... FROM t`,
 *      `DROP TABLE t`) that does not copy every column of the previous
 *      snapshot (each one named in the SELECT) loses them: an error without the
 *      marker. Whether a column gets its own value is not checked. Every
 *      rebuild is also a warning: it must run with foreign keys off.
 *   3. The history is consistent: every journal entry has its file, every
 *      file has an entry, and the times grow with the order. The 0.x
 *      migrator applies only migrations newer than the last applied one.
 *   4. CREATE or DROP INDEX CONCURRENTLY inside a migration is an error: the
 *      migrator runs in a transaction, where Postgres refuses it.
 *   5. ADD COLUMN ... NOT NULL without a value for the old rows (a DEFAULT,
 *      serial, GENERATED) on an existing table is an error: it fails on a
 *      table with rows. It is no finding when the same migration emptied the
 *      table before (DELETE with no condition, or TRUNCATE) and no statement in
 *      between can have added a row. Two statements in one chunk (no
 *      `--> statement-breakpoint` between them) are an error outside Postgres:
 *      the bun:sqlite migrator runs only the first. In Postgres it depends on
 *      the driver (PGlite refuses it): a warning. Each file is named once. A
 *      `?` or `$1` in a CHECK, which drizzle-kit writes for a value passed
 *      into check(), is an error.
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
 *      one), and a recorded migration with no file are errors. A database with
 *      tables but no migrations table is a warning. It is only read.
 *   8. With --base: a migration file that exists in the git ref and differs
 *      from it, or is gone, is an error (edited after merge); a folder that was
 *      moved since the ref is a warning, one that is new there a note. The
 *      statements of a file that is the same in the ref are not judged
 *      (statements 1, 2, 4, 5 and 6): it may not be edited, so nobody could
 *      act on the finding. A note says how many files that are.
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
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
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

/** The start of a line comment that is the marker: the reason stands on the same line. */
/** Without --base the script cannot know which files may still be edited. */
const MARK =
  "If intended, add the marker to a migration that is not merged yet; never edit an applied one, leave those out with --base <main branch>";
const MARKER = /^--[^\S\n]*destructive:[^\S\n]*\S/i;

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

function readText(path: string): string {
  try {
    return readFileSync(path, "utf8");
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
      const text = readText(path);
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
    // The 1.0 kit writes "postgres", the 0.x kit "postgresql".
    if (isRecord(snapshot) && typeof snapshot["dialect"] === "string")
      dialect = snapshot["dialect"] === "postgres" ? "postgresql" : snapshot["dialect"];
    const text = readText(path);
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
  /** A line comment since the end of the previous statement is the marker. */
  readonly marked: boolean;
  readonly line: number;
  /** The number of the chunk between `--> statement-breakpoint` lines. */
  readonly chunk: number;
}

const DOLLAR_QUOTE = /^\$(?:[a-z_\u0080-\uFFFF][\w\u0080-\uFFFF]*)?\$/i;
const QUOTED_NAME = /"[^"]*"|`[^`]*`/g;

/** The code with every quoted name as a plain word: a name is no keyword and holds no comma. */
const plainNames = (code: string): string => code.replaceAll(QUOTED_NAME, "name");

/** The position after the block comment at `from`. In Postgres comments nest. */
function commentEnd(sql: string, from: number, nested: boolean): number {
  const mark = /\/\*|\*\//g;
  mark.lastIndex = from + 2;
  let depth = 1;
  for (let found = mark.exec(sql); found !== null; found = mark.exec(sql)) {
    if (found[0] === "*/") depth--;
    else if (nested) depth++;
    else mark.lastIndex = found.index + 1;
    if (depth === 0) return mark.lastIndex;
  }
  return sql.length;
}

/** Whether `code` stops inside BEGIN ... END of a trigger or of a BEGIN ATOMIC function. */
function insideBody(code: string): boolean {
  if (!/^\s*CREATE\b/i.test(code)) return false;
  const plain = plainNames(code);
  return (
    /\bTRIGGER\b[\s\S]*\bBEGIN\b|\bBEGIN\s+ATOMIC\b/i.test(plain) &&
    !/(;|\bATOMIC)\s*END\s*$/i.test(plain)
  );
}

/**
 * Splits SQL into statements at `;` and at `--> statement-breakpoint`,
 * outside comments, string literals and quoted identifiers. Comments become
 * spaces and the contents of string literals become `x`, so no text in them
 * is ever read as SQL. Quoted identifiers keep their names.
 * A dollar-quoted body, the body of a trigger and the string of a DO are a
 * part of their statement and do not end it. Postgres also nests comments and
 * has strings with backslashes.
 */
export function splitStatements(sql: string, postgres = false): Statement[] {
  const statements: Statement[] = [];
  let code = "";
  let marked = false;
  let line = 1;
  let startLine = 1;
  let chunk = 0;
  const flush = () => {
    if (code.trim() !== "") statements.push({ code, marked, line: startLine, chunk });
    code = "";
    marked = false;
  };
  const addBody = (body: string) => {
    const inner = splitStatements(body, postgres);
    marked ||= inner.some((statement) => statement.marked);
    code += ` ${inner.map((statement) => statement.code).join(" ; ")} `;
  };
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i]!;
    if (code.trim() === "") startLine = line;
    if (ch === "\n") line++;
    if (sql.startsWith("--> statement-breakpoint", i)) {
      flush();
      chunk++;
      i += "--> statement-breakpoint".length;
    } else if (ch === "-" && sql[i + 1] === "-") {
      const end = sql.indexOf("\n", i);
      const stop = end === -1 ? sql.length : end;
      marked ||= MARKER.test(sql.slice(i, stop));
      i = stop;
      code += " ";
    } else if (ch === "/" && sql[i + 1] === "*") {
      const stop = commentEnd(sql, i, postgres);
      line += (sql.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
      code += " ";
    } else if (ch === "'") {
      const escapes = postgres && /(?<![\w$"])E$/i.test(code);
      let j = i + 1;
      while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'"))
        j += sql[j] === "'" || (escapes && sql[j] === "\\") ? 2 : 1;
      line += (sql.slice(i, j).match(/\n/g) ?? []).length;
      if (/^\s*DO\b/i.test(code)) addBody(sql.slice(i + 1, j).replaceAll("''", "'"));
      else code += "'x'";
      i = j + 1;
    } else if (ch === "$" && DOLLAR_QUOTE.test(sql.slice(i, i + 65))) {
      // The body of a function or a DO block: one statement for the migrator, read as code here.
      const quote = DOLLAR_QUOTE.exec(sql.slice(i, i + 65))?.[0] ?? "$$";
      const end = sql.indexOf(quote, i + quote.length);
      const stop = end === -1 ? sql.length : end + quote.length;
      addBody(sql.slice(i + quote.length, end === -1 ? sql.length : end));
      line += (sql.slice(i, stop).match(/\n/g) ?? []).length;
      i = stop;
    } else if (ch === '"' || ch === "`") {
      const end = sql.indexOf(ch, i + 1);
      const stop = end === -1 ? sql.length : end + 1;
      code += sql.slice(i, stop);
      i = stop;
    } else if (ch === ";") {
      i++;
      if (insideBody(code)) code += ";";
      else flush();
    } else {
      code += ch;
      i++;
    }
  }
  flush();
  return statements;
}

const unquote = (name: string): string => name.replace(/^["`[]|["`\]]$/g, "");
const IDENT = String.raw`((?:"[^"]+"|\x60[^\x60]+\x60|\w+)(?:\.(?:"[^"]+"|\x60[^\x60]+\x60|\w+))?)`;
const lastPart = (name: string): string => unquote(name.split(".").at(-1) ?? name);
/** The name with its schema, for a comparison; the default schema is left out. */
const tableKey = (name: string): string =>
  name
    .split(".")
    .map(unquote)
    .join(".")
    .toLowerCase()
    .replace(/^(?:public|main)\./, "");

function createdTable(code: string): string | undefined {
  const table = new RegExp(
    String.raw`^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?${IDENT}`,
    "i",
  ).exec(code)?.[1];
  return table === undefined ? undefined : tableKey(table);
}

/**
 * A table that the migration itself makes: dropping it later loses no data. With
 * IF NOT EXISTS it can be an old one, unless it is temporary or the snapshot has no such table.
 */
function scratchTable(code: string, before: Migration["before"]): string | undefined {
  const [, temporary, optional, name] =
    new RegExp(
      String.raw`^\s*CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(TEMP(?:ORARY)?\s+)?(?:UNLOGGED\s+)?TABLE\s+(IF\s+NOT\s+EXISTS\s+)?${IDENT}`,
      "i",
    ).exec(code) ?? [];
  if (name === undefined) return undefined;
  const isKnown = (table: string): boolean =>
    [...(before?.keys() ?? [])].some((known) => known.toLowerCase() === table);
  const own = lastPart(name).toLowerCase();
  if (temporary === undefined && optional !== undefined && (before === undefined || isKnown(own)))
    return undefined;
  return tableKey(name);
}

/** The table of an ALTER TABLE and its actions, one by one: own level only, names as plain words. */
function alterTable(code: string): { table: string; actions: readonly string[] } | undefined {
  const head = new RegExp(
    String.raw`^\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?${IDENT}`,
    "i",
  ).exec(code);
  if (head?.[1] === undefined) return undefined;
  const actions = ownLevel(plainNames(code.slice(head[0].length)), 0).split(",");
  return { table: tableKey(head[1]), actions };
}

/** An action that adds a column which rows of the table cannot have a value for. */
const addsUnfilledColumn = (action: string): boolean =>
  /^\s*ADD\s+(?!(CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|EXCLUDE)\b)/i.test(action) &&
  /(?<!\bIS\s+)\bNOT\s+NULL\b/i.test(action) &&
  !/\bDEFAULT\s+(?!NULL\b)|\b(GENERATED|(small|big)?serial[248]?)\b|\bAS\s*\(/i.test(action);

const EMPTIES = new RegExp(
  String.raw`^\s*(?:DELETE\s+FROM|TRUNCATE(?:\s+TABLE)?)\s+(?!ONLY\b)${IDENT}\s*(?:(?:RESTART|CONTINUE)\s+IDENTITY\s*)?(?:CASCADE|RESTRICT)?\s*$`,
  "i",
);
const INSERTS = new RegExp(
  String.raw`\b(?:INSERT|REPLACE)\s+(?:OR\s+\w+\s+)?INTO\s+${IDENT}`,
  "gi",
);

/**
 * Keeps the set of tables that this migration has emptied so far. A row may come from
 * an INSERT, from code this script does not follow, and from a table that gets the name later.
 */
function trackEmptied(code: string, emptied: Set<string>): void {
  const table = EMPTIES.exec(code)?.[1];
  if (table !== undefined) {
    emptied.add(tableKey(table));
    return;
  }
  const plain = plainNames(code);
  // A new trigger may write to any table.
  if (
    /^\s*(?:DO|CALL|EXECUTE|SELECT|WITH|COPY|MERGE|CREATE\b[\s\S]*\bTRIGGER)\b|\b(?:RENAME|ATTACH|INHERIT)\b/i.test(
      plain,
    )
  )
    emptied.clear();
  for (const [, into = ""] of code.matchAll(INSERTS)) emptied.delete(tableKey(into));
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
    // No query names an index.
    pattern: /^(?!\s*ALTER\s+INDEX\b)[\s\S]*\bRENAME\s+((COLUMN\s+)?\S+\s+)?TO\b/i,
    what: "a rename breaks every running version that uses the old name",
  },
  {
    pattern: /^\s*DROP\s+(TYPE|SCHEMA|VIEW|MATERIALIZED\s+VIEW)\b/i,
    what: "a DROP removes what running code may use",
  },
  {
    pattern:
      /^\s*DO\b[\s\S]*\b(EXECUTE(?!\s+(FUNCTION|PROCEDURE)\b)|DROP|TRUNCATE|(?<!\b(ON|AFTER|BEFORE|OR|FOR)\s+)DELETE|MERGE|RENAME)\b/i,
    what: "a DO block with this content can remove data in ways this script cannot read",
  },
];

/** Words of a condition that are not the name of a column. */
const CONDITION_WORDS = new Set(["true", "false", "null", "not", "and", "or", "is", "in", "like"]);

/** `code` from `start` to the end of its own level or statement. Deeper levels become spaces, so positions stay. */
function ownLevel(code: string, start: number): string {
  let depth = 0;
  let text = "";
  for (const ch of code.slice(start)) {
    if (ch === ")") depth--;
    if (depth < 0 || ch === ";") break;
    text += depth === 0 ? ch : " ";
    if (ch === "(") depth++;
  }
  return text;
}

/** What is dangerous about a DELETE in the statement, or undefined when every one has a filter. */
function unfilteredDelete(statement: string): string | undefined {
  const code = plainNames(statement);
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
  const postgres = dialect === "postgresql";
  const statements = splitStatements(migration.text, postgres);
  const created = new Set<string>();
  const report = (rule: string, severity: Severity, statement: Statement, message: string) =>
    findings.push({ rule, severity, file: migration.shown, line: statement.line, message });

  const seenChunks = new Set<number>();
  const joined: Statement[] = [];
  for (const statement of statements) {
    if (seenChunks.has(statement.chunk)) joined.push(statement);
    seenChunks.add(statement.chunk);
    const create = createdTable(statement.code);
    if (create !== undefined) created.add(create);
  }

  const [second] = joined;
  if (second !== undefined)
    report(
      "statements-without-breakpoint",
      postgres ? "warning" : "error",
      second,
      `${joined.length} statement(s) share a chunk with the one before: ${
        postgres
          ? "whether they run depends on the driver, and PGlite refuses them"
          : "the bun:sqlite migrator runs only the first and records the migration as applied"
      }. Put \`--> statement-breakpoint\` between statements`,
    );

  // SQLite rebuilds: INSERT INTO __new_t (...) SELECT ... FROM t, then DROP TABLE t.
  const rebuilt = new Map<string, (column: string) => boolean>();
  for (const statement of statements) {
    const insert = new RegExp(
      String.raw`^\s*INSERT\s+INTO\s+${IDENT}\s*(?:\(([^)]*)\))?\s*SELECT\b([\s\S]*)\bFROM\s+${IDENT}`,
      "i",
    ).exec(statement.code);
    if (insert === null) continue;
    const target = lastPart(insert[1] ?? "");
    const source = lastPart(insert[4] ?? "");
    if (target.toLowerCase() !== `__new_${source.toLowerCase()}`) continue;
    const into = insert[2]?.split(",").map((column) => unquote(column.trim()).toLowerCase());
    const selected = insert[3] ?? "";
    // The name after AS is a new one: `NULL AS a` copies nothing.
    const read = new Set(
      selected
        .replaceAll(/\bAS\s+("[^"]*"|`[^`]*`|\w+)/gi, "")
        .match(/"[^"]*"|`[^`]*`|\w+/g)
        ?.map((name) => unquote(name).toLowerCase()),
    );
    const all = /^\s*\*/.test(selected);
    rebuilt.set(
      source.toLowerCase(),
      (column) => (all || read.has(column)) && (into?.includes(column) ?? true),
    );
  }

  const scratch = new Set<string>();
  const emptied = new Set<string>();
  for (const statement of statements) {
    const code = statement.code;
    trackEmptied(code, emptied);
    const made = scratchTable(code, migration.before);
    if (made !== undefined) scratch.add(made);
    const drop = new RegExp(String.raw`^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?${IDENT}`, "i").exec(
      code,
    );
    if (drop?.[1] !== undefined) {
      const table = lastPart(drop[1]);
      // Only once: a table that gets the name later is not the one made here.
      if (scratch.delete(tableKey(drop[1])) && !/,/.test(code)) continue;
      const copies = rebuilt.get(table.toLowerCase());
      if (copies !== undefined) {
        report(
          "rebuild-needs-foreign-keys-off",
          "warning",
          statement,
          `rebuilds ${table}: run it on a connection with foreign keys off, or rows of tables that reference ${table} with ON DELETE CASCADE are deleted`,
        );
        const columns = migration.before?.get(table);
        const lost = (columns ?? []).filter((column) => !copies(column.toLowerCase()));
        if (columns === undefined)
          console.error(
            `migration-audit: ${migration.shown}: no previous snapshot of ${table}; the columns of its rebuild were not compared`,
          );
        else if (lost.length > 0 && !statement.marked)
          report(
            "rebuild-drops-columns",
            "error",
            statement,
            `the rebuild of ${table} does not copy ${lost.join(", ")}: their data is dropped. ${MARK}`,
          );
      } else if (!statement.marked)
        report(
          "destructive-statement",
          "error",
          statement,
          `DROP TABLE ${table} removes the table and its data. ${MARK}`,
        );
      continue;
    }

    const renamesRebuild = /^\s*ALTER\s+TABLE\s+["`]?__new_/i.test(code);
    const destroys = renamesRebuild
      ? undefined
      : (DESTRUCTIVE.find(({ pattern }) => pattern.test(plainNames(code)))?.what ??
        unfilteredDelete(code));
    if (destroys !== undefined && !statement.marked)
      report("destructive-statement", "error", statement, `${destroys}. ${MARK}`);

    const placeholder = postgres ? /\bCHECK\s*\([^;]*\$\d/i : /\bCHECK\s*\([^;]*\?/i;
    if (/^\s*(CREATE|ALTER)\s+TABLE\b/i.test(code) && placeholder.test(plainNames(code)))
      report(
        "check-with-parameter",
        "error",
        statement,
        "a CHECK holds a placeholder (? or $1): a value was passed into check() of the schema, and the database refuses the migration. Write the condition there as literal SQL and generate again",
      );

    if (/\b(CREATE|DROP)\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/i.test(code))
      report(
        "concurrently-in-migration",
        "error",
        statement,
        "CONCURRENTLY cannot run inside the migrator's transaction; run it as a separate step",
      );

    const alter = alterTable(code);
    const actions = alter === undefined || created.has(alter.table) ? [] : alter.actions;
    if (actions.some(addsUnfilledColumn) && !emptied.has(alter?.table ?? ""))
      report(
        "not-null-without-default",
        "error",
        statement,
        "ADD COLUMN NOT NULL without DEFAULT fails on a table that has rows; add it nullable, backfill, then constrain",
      );

    if (!postgres) continue;
    if (
      actions.some(
        (action) =>
          /^\s*ADD\s+(CONSTRAINT\s+\S+\s+)?(FOREIGN\s+KEY|CHECK)\b/i.test(action) &&
          !/\bNOT\s+VALID\b/i.test(action),
      )
    )
      report(
        "constraint-without-not-valid",
        "warning",
        statement,
        "scans the whole table under a lock; add it NOT VALID, and VALIDATE CONSTRAINT after that is committed: in a later deploy, because all pending migrations share one transaction",
      );
    if (actions.some((action) => /\bSET\s+NOT\s+NULL\b/i.test(action)))
      report(
        "set-not-null-scan",
        "warning",
        statement,
        "scans the whole table under an ACCESS EXCLUSIVE lock; add a NOT NULL constraint (before Postgres 18 a CHECK) NOT VALID and validate it in a later deploy",
      );
    const index = new RegExp(
      String.raw`^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:"[^"]+"|(?!ON\s)\w+)\s+)?ON\s+(?:ONLY\s+)?${IDENT}`,
      "i",
    ).exec(code);
    if (index?.[1] !== undefined && !created.has(tableKey(index[1])))
      report(
        "index-blocks-writes",
        "warning",
        statement,
        "CREATE INDEX blocks writes to the table while it builds; on a large table build it CONCURRENTLY as a separate step",
      );
  }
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
    // Only the locks of Postgres are compared.
    for (const { code, line } of splitStatements(migration.text, true)) {
      const create = createdTable(code);
      if (create !== undefined) created.add(create);
      const alter = alterTable(code);
      if (alter === undefined || created.has(alter.table)) continue;
      const by = altered.get(alter.table);
      const validates = alter.actions.some((action) => /\bVALIDATE\s+CONSTRAINT\b/i.test(action));
      if (!validates) altered.set(alter.table, by ?? migration);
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

interface Recorded {
  readonly applied: readonly Applied[];
  /** Whether the database holds tables but no migrations table of this name. */
  readonly unknown: boolean;
}

async function readApplied(target: string, table: string, schema: string): Promise<Recorded> {
  if (/^postgres(ql)?:\/\//.test(target)) {
    const sql = new SQL(target, { max: 1, connectionTimeout: 10, prepare: false });
    try {
      const found: unknown = await sql.unsafe(
        "SELECT table_schema = $1 AND table_name = $2 AS wanted FROM information_schema.tables WHERE table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1 DESC LIMIT 1",
        [schema, table],
      );
      const first: unknown = Array.isArray(found) ? found[0] : undefined;
      if (!isRecord(first) || first["wanted"] !== true)
        return { applied: [], unknown: first !== undefined };
      // Both names passed the identifier check of parseArgs.
      const rows: unknown = await sql.unsafe(`SELECT * FROM "${schema}"."${table}"`);
      return { applied: parseApplied(Array.isArray(rows) ? rows : []), unknown: false };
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
    const names = client
      .query("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .values()
      .flat();
    if (!names.includes(table)) return { applied: [], unknown: names.length > 0 };
    return {
      applied: parseApplied(client.query(`SELECT * FROM "${table}"`).all()),
      unknown: false,
    };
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

/** A checkout may have the line ends of its system. */
const unixLines = (text: string): string => text.replaceAll("\r\n", "\n");

/** Returns a note when the folder is not in the ref. */
function compareWithBase(
  folder: string,
  history: History,
  base: string,
  findings: Finding[],
): { readonly notes: readonly string[]; readonly merged: ReadonlySet<Migration> } {
  const dir = realpathSync(folder);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: dir, encoding: "utf8" });
  if (top.status !== 0) throw new InputError(`not in a git repository: ${dir}`);
  const root = top.stdout.trim();
  // From here on git gets only the hash: a ref that starts with a hyphen would be an option.
  const verify = spawnSync(
    "git",
    ["rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`],
    { cwd: dir, encoding: "utf8" },
  );
  const commit = verify.stdout.trim();
  // `^main` prints its hash with the mark in front.
  if (base.startsWith("-") || !/^[0-9a-f]{40,64}$/.test(commit))
    throw new InputError(`unknown git ref: ${base}`);
  // -z: without it git quotes a path that is not ASCII.
  const listed = spawnSync("git", ["ls-tree", "-r", "-z", "--name-only", commit], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1 << 30,
  });
  if (listed.status !== 0) throw new InputError(`cannot list ${base}: ${listed.stderr.trim()}`);
  const scripts = listed.stdout.split("\0").filter((path) => path.endsWith(".sql"));
  const inside = relative(root, dir) === "" ? "" : `${relative(root, dir)}/`;
  const merged = scripts.filter((path) => path.startsWith(inside));
  if (merged.length === 0) {
    const names = history.migrations.map((migration) => `/${migration.shown}`);
    const moved = scripts.find((path) => names.some((name) => `/${path}`.endsWith(name)));
    if (moved !== undefined)
      findings.push({
        rule: "nothing-compared",
        severity: "warning",
        file: moved,
        line: 0,
        message: `${base} has this migration here and none in ${inside}: nothing was compared with ${base}`,
      });
    return {
      notes: [`not checked: ${base} has no migration in ${inside}`],
      merged: new Set(),
    };
  }
  const current = new Map(history.migrations.map((m) => [inside + m.shown, m]));
  const same = new Set<Migration>();
  for (const path of merged) {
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
    const old = spawnSync("git", ["show", `${commit}:${path}`], { cwd: root, encoding: "utf8" });
    if (old.status !== 0) throw new InputError(`cannot read ${base}:${path}: ${old.stderr.trim()}`);
    if (unixLines(old.stdout) === unixLines(migration.text)) same.add(migration);
    else
      findings.push({
        rule: "edited-after-merge",
        severity: "error",
        file: shown,
        line: 0,
        message: `differs from ${base}; a merged migration may already be applied somewhere. Write a new migration instead`,
      });
  }
  const notes =
    same.size === 0
      ? []
      : [`not judged: the statements of ${same.size} migrations merged in ${base}`];
  return { notes, merged: same };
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
    let pending: Migration[] | undefined;
    const notes: string[] = [];
    if (options.db !== undefined) {
      const { applied, unknown } = await readApplied(options.db, options.table, options.schema);
      if (unknown)
        findings.push({
          rule: "nothing-compared",
          severity: "warning",
          file: "(database)",
          line: 0,
          message: `has tables but no migrations table ${options.table}: nothing was compared. A project with its own name needs --table (and --schema on Postgres, now ${options.schema})`,
        });
      pending = compareWithDatabase(history, applied, findings);
    }
    const compared =
      options.base === undefined
        ? undefined
        : compareWithBase(options.dir, history, options.base, findings);
    notes.push(...(compared?.notes ?? []));
    for (const migration of history.migrations)
      if (compared?.merged.has(migration) !== true) auditSql(migration, history.dialect, findings);
    notes.push(...auditValidations(history, pending, findings));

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
