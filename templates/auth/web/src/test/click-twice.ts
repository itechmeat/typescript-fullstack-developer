/**
 * Template: two clicks on a button whose first click started something. The
 * second one comes as a user makes it, while the button says it is busy.
 *
 * SUBJECT: nothing. Reading: references/auth/testing.md
 */
import { expect } from "vitest";
import type { Locator } from "vitest/browser";

export async function clickTwiceWhileBusy(button: Locator): Promise<void> {
  await button.click();
  await expect.element(button).toHaveAttribute("aria-disabled", "true");
  // `force`: the click waits for an enabled button otherwise, and a user does not.
  await button.click({ force: true });
}
