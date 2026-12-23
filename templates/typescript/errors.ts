/**
 * Errors that are thrown: one base class with a stable code, the cause that
 * led to it, and the facts needed to act on it.
 *
 * Invariant: a caller branches on `code`, never on `message`. The message is
 * for a person and may change.
 *
 * Copy the first block as it is. Replace the block marked SUBJECT.
 */

export type ErrorContext = Readonly<Record<string, string | number | boolean | null>>;

export interface AppErrorOptions {
  /** What was caught, when this error wraps another one. */
  readonly cause?: unknown;
  /** Identifiers and values that say which thing failed. Never a secret. */
  readonly context?: ErrorContext;
}

export abstract class AppError extends Error {
  /** A stable, lowercase code with hyphens. Part of the contract of the module. */
  abstract readonly code: string;
  readonly context: ErrorContext;

  constructor(message: string, options: AppErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    // The name of the subclass. A minifier shortens it, so match on `code`, never on `name`.
    this.name = new.target.name;
    this.context = options.context ?? {};
  }
}

/** True for an AppError of this code, also when it was created in another realm or copy of the module. */
export function hasCode<Code extends string>(
  error: unknown,
  code: Code,
): error is AppError & { readonly code: Code } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === code &&
    // A system error has a code too (ENOENT), and no context.
    "context" in error &&
    typeof error.context === "object" &&
    error.context !== null
  );
}

/**
 * A message for a log line from whatever was thrown. Never `String(thrown)`
 * on an unknown value. A thrown object without a message is written whole:
 * redact the line when such objects can hold a secret.
 */
export function messageOf(thrown: unknown): string {
  if (typeof thrown === "string") return thrown;
  // An error of another realm is no `instanceof Error`, so the shape decides.
  if (typeof thrown === "object" && thrown !== null && "message" in thrown) {
    if (typeof thrown.message === "string" && thrown.message !== "") return thrown.message;
    if (thrown instanceof Error) return thrown.name;
  }
  try {
    return JSON.stringify(thrown) ?? typeof thrown;
  } catch {
    return typeof thrown;
  }
}

/** What led to an error: the parts of an AggregateError or a SuppressedError, then its cause. */
function partsOf(error: object): unknown[] {
  const parts: unknown[] = [];
  if (error instanceof AggregateError) parts.push(...(error.errors as unknown[]));
  if ("error" in error && "suppressed" in error) parts.push(error.error, error.suppressed);
  if ("cause" in error) parts.push(error.cause);
  return parts;
}

/** The chain of causes, outermost first, for a log line. Stops at a cycle. */
export function causeChain(thrown: unknown): string[] {
  const chain: string[] = [];
  const seen = new Set<unknown>();
  const open: unknown[] = [thrown];
  while (open.length > 0) {
    const current = open.shift();
    if (current === undefined || current === null || seen.has(current)) continue;
    seen.add(current);
    chain.push(messageOf(current));
    if (typeof current === "object") open.unshift(...partsOf(current));
  }
  return chain;
}

// SUBJECT ----------------------------------------------------------------------
// The errors of one module. Replace them.

export class ConfigMissingError extends AppError {
  readonly code = "config-missing";
}

export class ConfigUnreadableError extends AppError {
  readonly code = "config-unreadable";
}

/** Wrapping keeps the cause and adds the identifier the caller needs. */
export function readConfig(path: string, read: (path: string) => string | null): unknown {
  const text = read(path);
  if (text === null)
    throw new ConfigMissingError(`no config file at ${path}`, { context: { path } });
  try {
    return JSON.parse(text) as unknown;
  } catch (cause) {
    // The message of JSON.parse quotes the text. Leave out `cause` when the file can hold a secret.
    throw new ConfigUnreadableError(`the config file ${path} is not valid JSON`, {
      cause,
      context: { path },
    });
  }
}
