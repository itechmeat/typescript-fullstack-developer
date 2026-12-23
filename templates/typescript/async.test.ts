import { expect, spyOn, test } from "bun:test";

import { fetchText, mapLimit, settleAll, sleep, withTimeout } from "./async.ts";

test("sleep resolves, and rejects with the reason when aborted", async () => {
  await sleep(1);
  const controller = new AbortController();
  const pending = sleep(10_000, controller.signal);
  controller.abort(new Error("stop"));
  await expect(pending).rejects.toThrow("stop");
  await expect(sleep(10_000, AbortSignal.abort(new Error("already")))).rejects.toThrow("already");
  await expect(sleep(1, AbortSignal.abort("why"))).rejects.toMatchObject({ cause: "why" });
});

test("sleep leaves no listener behind, and no timer after an abort", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const removed = spyOn(signal, "removeEventListener");
  await sleep(1, signal);
  expect(removed).toHaveBeenCalledTimes(1);
  const cleared = spyOn(globalThis, "clearTimeout");
  const pending = sleep(10_000, signal);
  controller.abort(new Error("stop"));
  await expect(pending).rejects.toThrow("stop");
  expect(cleared).toHaveBeenCalledTimes(1);
  cleared.mockRestore();
});

test("a time that no timer can hold is refused", async () => {
  for (const ms of [2 ** 31, Number.NaN, Number.POSITIVE_INFINITY, -1]) {
    await expect(sleep(ms)).rejects.toThrow(RangeError);
    await expect(withTimeout(ms, async () => "ok")).rejects.toThrow(RangeError);
  }
});

test("withTimeout aborts the work, not only the wait", async () => {
  let workSawAbort = false;
  const work = async (signal: AbortSignal): Promise<string> => {
    try {
      await sleep(10_000, signal);
      return "finished";
    } catch (error) {
      workSawAbort = signal.aborted;
      throw error;
    }
  };
  await expect(withTimeout(5, work)).rejects.toMatchObject({ name: "TimeoutError" });
  await sleep(20);
  expect(workSawAbort).toBe(true);
});

test("withTimeout returns the value when the work is in time, and follows the outer signal", async () => {
  expect(await withTimeout(1_000, async () => "ok")).toBe("ok");
  const outer = new AbortController();
  const pending = withTimeout(10_000, (signal) => sleep(10_000, signal), outer.signal);
  outer.abort(new Error("caller left"));
  await expect(pending).rejects.toThrow("caller left");
  const late = withTimeout(5, (signal) => sleep(10_000, signal), new AbortController().signal);
  await expect(late).rejects.toMatchObject({ name: "TimeoutError" });
});

test("settleAll keeps every value and every failure", async () => {
  const settled = await settleAll([
    Promise.resolve(1),
    Promise.reject(new Error("a")),
    Promise.resolve(3),
  ]);
  expect(settled.values).toEqual([1, 3]);
  expect(settled.failures).toHaveLength(1);
});

test("mapLimit keeps the order and never runs more than the limit", async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([5, 1, 3, 2, 4], 2, async (item) => {
    running += 1;
    most = Math.max(most, running);
    await sleep(item);
    running -= 1;
    return item * 10;
  });
  expect(out).toEqual([50, 10, 30, 20, 40]);
  expect(most).toBe(2);
});

test("mapLimit rejects on the first failure and aborts the rest", async () => {
  const aborted: number[] = [];
  const pending = mapLimit([1, 2, 3, 4], 2, async (item, signal) => {
    if (item === 1) throw new Error("first failed");
    try {
      await sleep(50, signal);
    } catch {
      aborted.push(item);
    }
    return item;
  });
  await expect(pending).rejects.toThrow("first failed");
  await sleep(20);
  expect(aborted).toEqual([2]);
  await expect(mapLimit([1], 0, async (item) => item)).rejects.toThrow(RangeError);
});

test("mapLimit starts nothing after a failure or an abort of the caller", async () => {
  const started: number[] = [];
  const gate = Promise.withResolvers<void>();
  const failing = mapLimit([1, 2, 3, 4, 5, 6], 3, async (item) => {
    started.push(item);
    await gate.promise;
    if (item === 1) throw new Error("first failed");
  });
  gate.resolve();
  await expect(failing).rejects.toThrow("first failed");
  await sleep(5);
  expect(started).toEqual([1, 2, 3]);

  const outer = new AbortController();
  const seen: number[] = [];
  const left = mapLimit(
    [1, 2, 3],
    1,
    async (item) => {
      seen.push(item);
      outer.abort(new Error("caller left"));
    },
    outer.signal,
  );
  await expect(left).rejects.toThrow("caller left");
  expect(seen).toEqual([1]);
});

test("fetchText returns the text, passes the signal on and refuses a failed status", async () => {
  const signals: AbortSignal[] = [];
  const answer = (response: Response) => async (_: string, init: { signal: AbortSignal }) => {
    signals.push(init.signal);
    return response;
  };
  expect(await fetchText("https://a.test/x", 1_000, answer(new Response("text")))).toBe("text");

  const outer = AbortSignal.abort(new Error("caller left"));
  const failed = new Response("body", { status: 500 });
  const pending = fetchText("https://a.test/x?key=s3cr3t", 1_000, answer(failed), outer);
  await expect(pending).rejects.toThrow(/^GET https:\/\/a\.test\/x answered 500$/);
  expect(signals.map((signal) => signal.aborted)).toEqual([false, true]);
  // The body was cancelled, so nothing is left to read.
  expect(failed.bodyUsed || (await failed.body?.getReader().read())?.done).toBe(true);
});
