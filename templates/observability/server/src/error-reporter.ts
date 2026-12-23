/**
 * Template: the port to an error tracker, with the adapter to start with.
 *
 * Two different jobs, kept apart:
 * - The log has every failure once, in full, on the line of the unit of work
 *   that failed (request-event.ts, background.ts, process-errors.ts).
 * - The tracker groups equal failures and tells somebody. Those same places
 *   hand the thrown value to `report()`. No other code calls it.
 *
 * `consoleReporter` is the adapter without a vendor: one short line with a
 * fingerprint, to count equal failures. It does not repeat the stack. For a
 * vendor, write one more function that returns an `ErrorReporter`, and import
 * the SDK of the vendor in that file only.
 *
 * SUBJECT: the adapter of the vendor, when there is one.
 * Reading: references/observability/errors.md
 */
import type { Log } from "./logger.ts";

export interface ErrorPlace {
  /** Which kind of work failed: `http.request`, `job.run`, `process`. */
  readonly source: string;
  /** What it was doing: the route pattern, the name of the job. Never a raw address. */
  readonly name: string;
  readonly requestId?: string;
}

export interface ErrorReporter {
  /** Never throws and never waits: a broken tracker must not break a request. */
  readonly report: (thrown: unknown, place: ErrorPlace) => void;
  /** Sends what is buffered. Called once, when the process stops. */
  readonly flush: () => Promise<void>;
}

/** The code of a failure for logs, metrics and grouping. Never a message: those are without number. */
export function errorCodeOf(thrown: unknown): string {
  if (!(thrown instanceof Error)) return "thrown-non-error";
  try {
    if ("code" in thrown && typeof thrown.code === "string" && thrown.code !== "")
      return thrown.code;
    return thrown.name;
  } catch {
    // A getter that throws must not cost the event of the request.
    return "Error";
  }
}

/** The function of the first stack line. Without file, line and column: they change with every release. */
function functionOf(thrown: unknown): string {
  if (!(thrown instanceof Error)) return "";
  const line = thrown.stack?.split("\n").find((text) => /^\s+at\s/.test(text)) ?? "";
  return /^\s+at\s+(?:async\s+)?([\w$.]+)\s\(/.exec(line)?.[1] ?? "";
}

/** Equal for equal failures: the code, the function that threw and the unit of work. */
export function fingerprintOf(thrown: unknown, { source, name }: ErrorPlace): string {
  const parts = [errorCodeOf(thrown), functionOf(thrown), source, name];
  return Bun.hash(parts.join("\n")).toString(16);
}

export function consoleReporter(log: Log): ErrorReporter {
  return {
    report: (thrown, place) =>
      log.warn("error.reported", {
        ...place,
        errorCode: errorCodeOf(thrown),
        fingerprint: fingerprintOf(thrown, place),
      }),
    flush: async () => {},
  };
}
