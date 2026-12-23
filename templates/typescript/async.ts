/**
 * Async work that can be cancelled, bounded in time and collected without
 * losing a failure.
 *
 * Invariant: every promise created here is awaited or has a handler, and
 * the timer and the listener of `sleep` are removed when it ends.
 *
 * Copy the file as it is; the SUBJECT block shows use. It needs the types of
 * timers, AbortSignal and fetch: in a library set `types` (["node"] or
 * ["bun"]) or add "dom" to `lib`.
 */

/** A timer holds at most this many milliseconds. Above it, it fires at once. */
const LONGEST_TIMER = 2_147_483_647;

function checkMs(ms: number): void {
  if (!(ms >= 0 && ms <= LONGEST_TIMER))
    throw new RangeError(`ms must be from 0 to ${LONGEST_TIMER}, got ${ms}`);
}

/**
 * Resolves after `ms`, or rejects with the reason of the signal as soon as it
 * aborts: an Error as it is, any other reason as the cause of an Error.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    checkMs(ms);
    if (signal === undefined) {
      setTimeout(resolve, ms);
      return;
    }
    if (signal.aborted) {
      reject(abortError(signal));
      return;
    }
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortError(signal));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** The reason of an aborted signal as an Error; a reason of another type becomes the cause. */
function abortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  return reason instanceof Error ? reason : new Error("aborted", { cause: reason });
}

/**
 * Runs `work` with a signal that aborts after `ms` or when `outer` aborts.
 * The work must pass the signal on to whatever it awaits: a timeout that
 * only stops waiting leaves the work running. The signal still aborts after
 * `ms` when the work has ended, so return nothing that is bound to it.
 */
export async function withTimeout<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
): Promise<T> {
  checkMs(ms);
  const timeout = AbortSignal.timeout(ms);
  const signal = outer === undefined ? timeout : AbortSignal.any([outer, timeout]);
  return work(signal);
}

export interface Settled<T> {
  readonly values: readonly T[];
  readonly failures: readonly unknown[];
}

/**
 * Waits for all, keeps every result and every failure. Use it when one
 * failure must not hide the others; use Promise.all when the first failure
 * should stop the whole step.
 */
export async function settleAll<T>(promises: Iterable<Promise<T>>): Promise<Settled<T>> {
  const values: T[] = [];
  const failures: unknown[] = [];
  for (const outcome of await Promise.allSettled(promises)) {
    if (outcome.status === "fulfilled") values.push(outcome.value);
    else failures.push(outcome.reason);
  }
  return { values, failures };
}

/**
 * Runs `task` over the items with at most `limit` running at once, in
 * order of the input. The first failure or an abort of `outer` rejects, no
 * new item starts, and the signal handed to the tasks aborts so the rest can
 * stop.
 */
export async function mapLimit<Item, Out>(
  items: readonly Item[],
  limit: number,
  task: (item: Item, signal: AbortSignal) => Promise<Out>,
  outer?: AbortSignal,
): Promise<Out[]> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError(`limit must be a whole number above 0, got ${limit}`);
  const results: Out[] = [];
  const failed = new AbortController();
  const signal = outer === undefined ? failed.signal : AbortSignal.any([outer, failed.signal]);
  // One iterator shared by every worker: each step hands out the next unclaimed item.
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      if (signal.aborted) throw abortError(signal);
      try {
        results[index] = await task(item, signal);
      } catch (error) {
        failed.abort(error);
        throw error;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

// SUBJECT ----------------------------------------------------------------------
// A fetch with a time limit that really stops the request. Replace it.

export async function fetchText(
  url: string,
  ms: number,
  fetcher: (url: string, init: { signal: AbortSignal }) => Promise<Response> = fetch,
  outer?: AbortSignal,
): Promise<string> {
  return withTimeout(
    ms,
    async (signal) => {
      const response = await fetcher(url, { signal });
      if (!response.ok) {
        // An unread body keeps the connection open.
        await response.body?.cancel();
        // Without the query, which can hold a key.
        throw new Error(`GET ${url.split("?")[0]} answered ${response.status}`);
      }
      return response.text();
    },
    outer,
  );
}
