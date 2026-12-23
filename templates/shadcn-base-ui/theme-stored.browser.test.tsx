/**
 * Template: a stored choice is read when the page loads. It has a file of its
 * own because theme.ts reads the storage once per page, and every test file
 * gets a page of its own.
 *
 * Reading: references/shadcn-base-ui/tokens-and-themes.md
 */
import { afterEach, expect, test } from "vitest";
import { render } from "vitest-browser-react";

import { STORAGE_KEY, useTheme } from "./theme.ts";

afterEach(() => localStorage.removeItem(STORAGE_KEY));

function Choice() {
  return <p>{useTheme().choice}</p>;
}

test("a stored choice is read when the page loads", async () => {
  localStorage.setItem(STORAGE_KEY, "dark");
  const screen = await render(<Choice />);
  await expect.element(screen.getByText("dark")).toBeVisible();
});
