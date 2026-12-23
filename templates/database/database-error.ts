/**
 * Template: the boundary where a database failure becomes a safe error.
 *
 * What a driver or the ORM throws carries data: the message of
 * `DrizzleQueryError` lists every parameter, and a message of PostgreSQL may
 * quote the value it refused. The adapter of a repository therefore lets
 * none of them out. A `DatabaseError` has the name of the operation, the
 * code of the driver and the name of the constraint, and nothing else.
 *
 * - It has no `cause` on purpose: a serializer walks the causes, and the
 *   original holds the parameters. Look at the original in a debugger.
 * - An error that is not from the database (a bug in the adapter, a refusal
 *   of the domain) passes unchanged.
 *
 * How to adapt: nothing to edit for SQLite and PostgreSQL. Wrap every
 * method of an adapter in `databaseErrors()`.
 * Checked with drizzle-orm 0.45.4 on Bun 1.5.0.
 * Reading: references/database/security.md
 */
import { SQLiteError } from "bun:sqlite";

import { DrizzleQueryError } from "drizzle-orm";

export class DatabaseError extends Error {
  override readonly name = "DatabaseError";
  /** `SQLITE_CONSTRAINT_UNIQUE`, a SQLSTATE such as `23505`, or `database-error`. */
  readonly code: string;
  readonly context: { readonly operation: string; readonly constraint?: string };

  constructor(operation: string, code: string, constraint: string | undefined) {
    super(`the database refused or failed: ${operation}`);
    this.code = code;
    this.context = constraint === undefined ? { operation } : { operation, constraint };
  }
}

const field = (source: unknown, key: string): string | undefined => {
  if (typeof source !== "object" || source === null) return undefined;
  const value: unknown = Reflect.get(source, key);
  return typeof value === "string" ? value : undefined;
};

/** Only a value with the shape of a code: another text could be data. */
const codeOf = (failure: unknown): string => {
  // `Bun.SQL` has the SQLSTATE in `errno`, other PostgreSQL drivers in `code`.
  const candidates = [field(failure, "errno"), field(failure, "code")];
  return (
    candidates.find((text) => text !== undefined && /^[A-Z0-9_]{5,60}$/.test(text)) ??
    "database-error"
  );
};

/** PostgreSQL has a field for it, which postgres.js calls `constraint_name`. SQLite names the constraint, or the columns, in its message. */
const constraintOf = (failure: unknown): string | undefined =>
  field(failure, "constraint") ??
  field(failure, "constraint_name") ??
  /^(?:UNIQUE|CHECK|NOT NULL) constraint failed: ([\w., ]{1,200})$/.exec(
    field(failure, "message") ?? "",
  )?.[1];

/** The safe error for a failure of the database, and any other error as it is. */
export function toSafeError(thrown: unknown, operation: string): unknown {
  if (thrown instanceof DrizzleQueryError) {
    return new DatabaseError(operation, codeOf(thrown.cause), constraintOf(thrown.cause));
  }
  // Drizzle wraps the error of a statement, not that of COMMIT (a deferred constraint, a
  // serialization failure): it is the error of the PostgreSQL driver, which has a severity.
  if (thrown instanceof SQLiteError || field(thrown, "severity") !== undefined) {
    return new DatabaseError(operation, codeOf(thrown), constraintOf(thrown));
  }
  return thrown;
}

/** One method of an adapter whose database failures leave as `DatabaseError`. */
export const databaseErrors =
  <Args extends readonly unknown[], Result>(
    operation: string,
    run: (...args: Args) => Promise<Result>,
  ) =>
  async (...args: Args): Promise<Result> => {
    try {
      return await run(...args);
    } catch (error) {
      throw toSafeError(error, operation);
    }
  };
