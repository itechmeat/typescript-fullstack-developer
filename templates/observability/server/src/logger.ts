/**
 * Template: the logger of the server. One JSON object per line on standard
 * output; the platform collects it.
 *
 * - `Log` is the interface the code of the project sees. Pino stays behind
 *   it, so a test uses `memoryLog()` and a library needs no dependency.
 * - The first argument is the name of the event, a constant. What varies goes
 *   into the fields. A sentence with values in it cannot be counted.
 * - The thrown value is the last argument, so `catch (error)` needs no cast.
 * - Every line passes the redaction, the name of the event too: secrets are
 *   removed for every caller.
 * - `child()` binds fields such as the request id. A bound field wins over a
 *   field of the call, so no caller can change the id of its line.
 *
 * Pino writes synchronously here, which is its default: a line written before
 * a crash is in the output. A Pino transport runs in a worker thread; its
 * lines are lost on SIGTERM, and `bun compile` cannot start it. For reading
 * in a terminal, pipe: `bun run dev | bunx pino-pretty --messageKey event`.
 *
 * How to adapt: nothing to edit. Settings come from observability-config.ts.
 * Reading: references/observability/logging.md
 */
import pino from "pino";

import { type LogRecord, redactText, toLogFields, toLogValue } from "./redact.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error", "fatal"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** What a caller may hand over. A `Request`, a class instance or a function does not compile. */
export type LogInput =
  | string
  | number
  | boolean
  | bigint
  | null
  | undefined
  | Date
  | URL
  | readonly LogInput[]
  | { readonly [key: string]: LogInput };

export type LogFields = { readonly [key: string]: LogInput };

type Write = (event: string, fields?: LogFields) => void;
type WriteFailure = (event: string, fields?: LogFields, thrown?: unknown) => void;

export interface Log {
  /** For a developer who is looking for something now. Off in production. */
  readonly debug: Write;
  /** Something happened that is worth counting. */
  readonly info: Write;
  /** It worked, but not as planned: a retry, a fallback, a failed check. Nobody is woken. */
  readonly warn: WriteFailure;
  /** Somebody did not get what they asked for, and the fault is ours. */
  readonly error: WriteFailure;
  /** The process ends after this line. */
  readonly fatal: WriteFailure;
  /** A log that adds these fields to every line. */
  readonly child: (bound: LogFields) => Log;
}

type Sink = (level: LogLevel, event: string, line: LogRecord) => void;

/** Names the logger writes itself. */
const RESERVED: ReadonlySet<string> = new Set(["level", "time", "event", "err"]);

/** A field that is named like one of ours moves aside instead of forging the line. */
const aside = (line: LogRecord): LogRecord =>
  Object.fromEntries(
    Object.entries(line).map(([key, value]) => [RESERVED.has(key) ? `field_${key}` : key, value]),
  );

function logOver(sink: Sink, bound: LogRecord): Log {
  const write =
    (level: LogLevel): WriteFailure =>
    (event, fields = {}, thrown) =>
      sink(level, redactText(event), {
        ...aside(toLogFields(fields)),
        ...bound,
        ...(thrown === undefined ? {} : { err: toLogValue(thrown) }),
      });
  return {
    debug: write("debug"),
    info: write("info"),
    warn: write("warn"),
    error: write("error"),
    fatal: write("fatal"),
    child: (more) => logOver(sink, { ...aside(toLogFields(more)), ...bound }),
  };
}

export interface LoggerOptions {
  readonly service: string;
  /** The release that runs: a version or a commit. Every line carries it. */
  readonly release: string;
  readonly environment: string;
  readonly level?: LogLevel;
  /** Fields read for every line, such as the ids of the active trace (tracing.ts). */
  readonly correlation?: () => LogRecord;
  /** Where lines go. Default: standard output. */
  readonly destination?: { readonly write: (line: string) => void };
}

function standardOutput() {
  const stream = pino.destination({ dest: 1, sync: true });
  // A full disk or a reader that is gone costs lines. Without a handler it would end the process.
  stream.on("error", () => {});
  return stream;
}

export function createLogger(options: LoggerOptions): Log {
  const { service, release, environment, level = "info", correlation, destination } = options;
  const settings: pino.LoggerOptions = {
    level,
    base: null,
    messageKey: "event",
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    // The error is plain data already. The default of Pino would rename its type to "Object".
    serializers: { err: (error: unknown) => error },
  };
  const output = pino(settings, destination ?? standardOutput());
  const same = { service, release, environment };
  return logOver((lineLevel, event, line) => {
    if (!output.isLevelEnabled(lineLevel)) return;
    // One object, so no key appears twice in a line.
    output[lineLevel]({ ...line, ...correlation?.(), ...same }, event);
  }, {});
}

export interface LoggedLine {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: LogRecord;
}

/** For tests: a log that keeps its lines. `lines` grows as the code under test writes. */
export function memoryLog(): { readonly log: Log; readonly lines: readonly LoggedLine[] } {
  const lines: LoggedLine[] = [];
  return {
    log: logOver((level, event, fields) => {
      lines.push({ level, event, fields });
    }, {}),
    lines,
  };
}
