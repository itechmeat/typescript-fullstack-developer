/**
 * Template: work without a request (a timer, a queue, a command), with one
 * event per run.
 *
 * Nobody waits for the answer of such work, so a failure that is not logged
 * is not known. `runJob` writes the event, hands the error to the tracker and
 * returns the outcome. It does not throw: the caller decides about a retry
 * from the result, and does not log it again.
 *
 * A job that never starts writes nothing. Alert on the absence of
 * `job.run` with `outcome: "ok"`, not only on failures.
 *
 * How to adapt: nothing to edit. Pass the id of the request that queued the
 * work in `facts`, so both can be found together.
 * Reading: references/observability/background-work.md
 */
import { errorCodeOf, type ErrorReporter } from "./error-reporter.ts";
import type { Log, LogFields } from "./logger.ts";

export interface JobDeps {
  readonly log: Log;
  readonly reporter: ErrorReporter;
}

export type JobResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: unknown };

export interface JobRun {
  /** A constant. It becomes a label. */
  readonly job: string;
  readonly facts?: LogFields;
}

export async function runJob<T>(
  { log, reporter }: JobDeps,
  { job, facts = {} }: JobRun,
  /** Gets the log of this run and a function that adds facts to its event. */
  work: (run: { readonly log: Log; readonly add: (more: LogFields) => void }) => Promise<T>,
): Promise<JobResult<T>> {
  const runId = crypto.randomUUID();
  const start = performance.now();
  let collected: LogFields = facts;
  const add = (more: LogFields): void => {
    collected = { ...collected, ...more };
  };
  const event = () => ({
    ...collected,
    job,
    runId,
    durationMs: Math.round(performance.now() - start),
  });
  try {
    const value = await work({ log: log.child({ job, runId }), add });
    log.info("job.run", { ...event(), outcome: "ok" });
    return { ok: true, value };
  } catch (error) {
    log.error("job.run", { ...event(), outcome: "failed", errorCode: errorCodeOf(error) }, error);
    reporter.report(error, { source: "job.run", name: job });
    return { ok: false, error };
  }
}
