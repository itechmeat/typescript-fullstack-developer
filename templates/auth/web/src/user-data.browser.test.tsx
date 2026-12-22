/**
 * Tests of the deletion of user data. In a browser, for its localStorage.
 * Reading: references/auth/pwa-and-shared-devices.md
 */
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { claimUserData, clearUserData, onClearUserData } from "./user-data.ts";

const clear = vi.fn(async () => {});
let forget: () => void;

beforeEach(() => {
  localStorage.clear();
  forget = onClearUserData(clear);
});
afterEach(() => {
  forget();
  clear.mockReset();
});

test("the same user keeps the data, the next user finds none of it", async () => {
  await claimUserData("ada");
  await claimUserData("ada");
  expect(clear).not.toHaveBeenCalled();
  await claimUserData("bob");
  expect(clear).toHaveBeenCalledTimes(1);
});

test("one deletion that fails does not stop the others and is not swallowed", async () => {
  const stop = onClearUserData(() => Promise.reject(new Error("blocked")));
  await claimUserData("ada");
  await expect(clearUserData()).rejects.toThrow("Some user data was not deleted");
  expect(clear).toHaveBeenCalledTimes(1);
  stop();
  // The owner is still recorded, so the next user triggers the deletion again.
  await claimUserData("bob");
  expect(clear).toHaveBeenCalledTimes(2);
});
