/**
 * Tests of the passkey settings with the answers of the server replaced. The
 * dialog of the browser is the subject of the journey of the API package.
 *
 * SUBJECT: the sentences. Reading: references/auth/testing.md
 */
import { expect, test, vi } from "vitest";

import { PasskeySettings } from "./PasskeySettings.tsx";
import { renderWithProviders } from "./render-with-providers.tsx";
import { clickTwiceWhileBusy } from "./test/click-twice.ts";

const PASSKEY = { id: "p1", backedUp: true, createdAt: "2026-01-01T00:00:00.000Z" };

/** Lists one passkey. Every other call waits for `answer` and is then refused. */
function stubPasskeys() {
  const { promise, resolve } = Promise.withResolvers<void>();
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const { pathname } = new URL(input, location.origin);
    if (pathname.endsWith("/list-user-passkeys")) return Response.json([PASSKEY]);
    calls.push(pathname);
    await promise;
    return Response.json({ code: "SESSION_NOT_FRESH" }, { status: 403 });
  });
  return { calls, answer: resolve };
}

test.each([
  ["Remove", "Sign out and sign in again to add a passkey."],
  ["Add a passkey", "Sign out and sign in again to add a passkey."],
])("%s: a second click while busy does nothing", async (name, message) => {
  const { calls, answer } = stubPasskeys();
  const screen = await renderWithProviders(<PasskeySettings userId="u1" />);
  const button = screen.getByRole("button", { name });
  await clickTwiceWhileBusy(button);
  answer();
  await expect.element(screen.getByText(message)).toBeVisible();
  await expect.element(button).toHaveAttribute("aria-disabled", "false");
  expect(calls).toHaveLength(1);
});
