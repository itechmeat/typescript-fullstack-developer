/**
 * Tests of the sign-out button. Reading: references/auth/pwa-and-shared-devices.md
 */
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import type { SignOutResult } from "./session.ts";
import { SignOutButton } from "./SignOutButton.tsx";
import { clickTwiceWhileBusy } from "./test/click-twice.ts";

test.each([
  ["not-ended", "You are still signed in. Try again."],
  ["unknown", "You may still be signed in. Check the connection and try again."],
] as const)("%s is said as it is, and the page does not move on", async (result, sentence) => {
  const onSignedOut = vi.fn<() => void>();
  const signOut = vi.fn<() => Promise<SignOutResult>>().mockResolvedValueOnce(result);
  signOut.mockResolvedValueOnce("ended");
  const screen = await render(<SignOutButton signOut={signOut} onSignedOut={onSignedOut} />);

  await screen.getByRole("button", { name: "Sign out" }).click();
  await expect.element(screen.getByRole("status")).toHaveTextContent(sentence);
  expect(onSignedOut).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Sign out" }).click();
  await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledTimes(1));
  await expect.element(screen.getByRole("status")).toHaveTextContent("");
});

test("a second click while busy does nothing", async () => {
  const { promise, resolve } = Promise.withResolvers<SignOutResult>();
  const signOut = vi.fn(async () => promise);
  const onSignedOut = vi.fn<() => void>();
  const screen = await render(<SignOutButton signOut={signOut} onSignedOut={onSignedOut} />);
  const button = screen.getByRole("button", { name: "Sign out" });

  await clickTwiceWhileBusy(button);
  resolve("ended");
  await expect.element(button).toHaveAttribute("aria-disabled", "false");
  expect(signOut).toHaveBeenCalledTimes(1);
});
