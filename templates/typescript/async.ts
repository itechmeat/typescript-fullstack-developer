/**
 * Async work that can be cancelled, bounded in time and collected without
 * losing a failure.
 *
 * Invariant: every promise created here is awaited or has a handler, and
 * every timer and listener is removed when its work ends.
 *
 * Copy the file as it is; the SUBJECT block shows use.
 */

/**
 * Resolves after `ms`, or rejects with the reason of the signal as soon as it
 * aborts: an Error as it is, any other reason as the cause of an Error.
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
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
 * only stops waiting leaves the work running.
 */
export async function withTimeout<T>(
  ms: number,
  work: (signal: AbortSignal) => Promise<T>,
  outer?: AbortSignal,
): Promise<T> {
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
 * order of the input. The first failure rejects, and the signal handed to
 * the tasks aborts so the rest can stop.
 */
export async function mapLimit<Item, Out>(
  items: readonly Item[],
  limit: number,
  task: (item: Item, signal: AbortSignal) => Promise<Out>,
): Promise<Out[]> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new RangeError(`limit must be a whole number above 0, got ${limit}`);
  const results: Out[] = [];
  const controller = new AbortController();
  // One iterator shared by every worker: each step hands out the next unclaimed item.
  const queue = items.entries();
  const worker = async (): Promise<void> => {
    for (const [index, item] of queue) {
      if (controller.signal.aborted) return;
      results[index] = await task(item, controller.signal);
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  } catch (error) {
    controller.abort(error);
    throw error;
  }
  return results;
}

// SUBJECT ----------------------------------------------------------------------
// A fetch with a time limit that really stops the request. Replace it.

export async function fetchText(
  url: string,
  ms: number,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  return withTimeout(ms, async (signal) => {
    const response = await fetcher(url, { signal });
    if (!response.ok) throw new Error(`GET ${url} answered ${response.status}`);
    return response.text();
  });
}
