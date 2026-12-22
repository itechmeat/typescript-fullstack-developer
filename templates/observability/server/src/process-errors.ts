/**
 * Template: the last line of a process that dies of an error nobody caught.
 *
 * Without it Bun prints the error as text for a terminal, and the log
 * platform receives a dozen lines that are not JSON.
 *
 * Both events are needed. On Bun 1.5 an unhandled rejection does not reach
 * `uncaughtException`, as it does on Node.
 *
 * The process always ends: after such an error its state is unknown. The
 * supervisor starts a new one.
 *
 * How to adapt: nothing to edit.
 * Reading: references/observability/errors.md
 */
import { errorCodeOf, type ErrorReporter } from "./error-reporter.ts";
import type { Log } from "./logger.ts";

const FLUSH_MS = 2_000;

export function exitOnUnhandledErrors(log: Log, reporter: ErrorReporter): void {
  let ending = false;
  const end = (name: string) => (thrown: unknown) => {
    // A second failure while the first one is sent must not start this again.
    if (ending) return;
    ending = true;
    log.fatal("process.crash", { reason: name, errorCode: errorCodeOf(thrown) }, thrown);
    reporter.report(thrown, { source: "process", name });
    void Promise.race([reporter.flush(), Bun.sleep(FLUSH_MS)])
      .catch(() => {
        // The tracker is down. The line above is written, and the process has to end.
      })
      .finally(() => process.exit(1));
  };
  process.on("uncaughtException", end("uncaughtException"));
  process.on("unhandledRejection", end("unhandledRejection"));
}
