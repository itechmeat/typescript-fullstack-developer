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
    // `new.target.name` survives a subclass, a plain `this.constructor.name` does not survive minifying less.
    this.name = new.target.name;
    this.context = options.context ?? {};
  }
}

/** True for an error of this code, also when it was created in another realm or copy of the module. */
export function hasCode<Code extends string>(
  error: unknown,
  code: Code,
): error is AppError & { readonly code: Code } {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

/** A message for a log line from whatever was thrown. Never `String(thrown)` on an unknown value. */
export function messageOf(thrown: unknown): string {
  if (thrown instanceof Error) return thrown.message;
  if (typeof thrown === "string") return thrown;
  try {
    return JSON.stringify(thrown) ?? typeof thrown;
  } catch {
    return typeof thrown;
  }
}

/** The chain of causes, outermost first, for a log line. Stops at a cycle. */
export function causeChain(thrown: unknown): string[] {
  const chain: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = thrown;
  while (current !== undefined && current !== null && !seen.has(current)) {
    seen.add(current);
    chain.push(messageOf(current));
    current = current instanceof Error ? current.cause : undefined;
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
    throw new ConfigUnreadableError(`the config file ${path} is not valid JSON`, {
      cause,
      context: { path },
    });
  }
}
