/**
 * Template: a component test in Vitest browser mode with Playwright and
 * `vitest-browser-react`, checked against Vitest 5.1.
 *
 * The rules this file follows:
 * 1. Find elements the way a user does: by role and accessible name.
 * 2. Act through the locator (`click`, `fill`): it sends real browser
 *    events, so focus, labels and disabled states behave as in the app.
 * 3. Assert with `await expect.element(...)`, which retries until the DOM
 *    settles. A plain `expect` on the DOM reads it once.
 * 4. `render` is async in `vitest-browser-react`: await it.
 * 5. Assert what the user sees and what the component reports, not the
 *    class names or the internal state.
 *
 * How to adapt: replace the SUBJECT tests. Name component test files
 * `*.browser.test.tsx` so the `browser` project of the config picks them.
 *
 * Reading: references/vitest/browser-mode.md
 */
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import { SubjectToggle } from "./SubjectToggle.tsx";

// SUBJECT -------------------------------------------------------------------

test("turns on when clicked and reports the new state once", async () => {
  const onCheckedChange = vi.fn();
  const screen = await render(
    <SubjectToggle label="Email alerts" onCheckedChange={onCheckedChange} />,
  );
  const toggle = screen.getByRole("switch", { name: "Email alerts" });

  await expect.element(toggle).not.toBeChecked();
  await toggle.click();

  await expect.element(toggle).toBeChecked();
  expect(onCheckedChange).toHaveBeenCalledExactlyOnceWith(true);
});

test("a disabled toggle ignores clicks", async () => {
  const onCheckedChange = vi.fn();
  const screen = await render(
    <SubjectToggle label="Email alerts" disabled onCheckedChange={onCheckedChange} />,
  );
  const toggle = screen.getByRole("switch", { name: "Email alerts" });

  await expect.element(toggle).toBeDisabled();
  await toggle.click({ force: true });

  await expect.element(toggle).not.toBeChecked();
  expect(onCheckedChange).not.toHaveBeenCalled();
});
