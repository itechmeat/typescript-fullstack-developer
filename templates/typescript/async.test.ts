import { expect, test } from "bun:test";

import { mapLimit, settleAll, sleep, withTimeout } from "./async.ts";

test("sleep resolves, and rejects with the reason when aborted", async () => {
  await sleep(1);
  const controller = new AbortController();
  const pending = sleep(10_000, controller.signal);
  controller.abort(new Error("stop"));
  await expect(pending).rejects.toThrow("stop");
  await expect(sleep(10_000, AbortSignal.abort(new Error("already")))).rejects.toThrow("already");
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
