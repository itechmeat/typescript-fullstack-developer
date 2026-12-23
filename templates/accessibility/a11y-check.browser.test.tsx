/**
 * Tests of a11y-check.ts: each one shows the check red on a seeded fault,
 * so that an empty list in another test means something.
 */

import { expect, test } from "vitest";
import { render } from "vitest-browser-react";

import { checkAccessibility } from "./a11y-check.ts";

const rules = (lines: readonly string[]) => lines.map((line) => line.split(":", 1).join(""));

test("finds nothing in a labelled field", async () => {
  const { container } = await render(
    <label>
      Email <input type="email" />
    </label>,
  );
  expect(await checkAccessibility(container)).toEqual({ problems: [], undecided: [] });
});

test("reports an icon button without a name", async () => {
  const icon = <svg aria-hidden="true" width="24" height="24" />;
  const { container } = await render(<button type="button">{icon}</button>);
  expect(rules((await checkAccessibility(container)).problems)).toEqual(["button-name"]);
});

test("reports text with too little contrast", async () => {
  const { container } = await render(
    <p style={{ color: "#999999", backgroundColor: "#ffffff" }}>Pale</p>,
  );
  expect(rules((await checkAccessibility(container)).problems)).toEqual(["color-contrast"]);
});

test("reports targets that are small and close together (WCAG 2.2)", async () => {
  const small = { width: 12, height: 12, padding: 0 };
  const { container } = await render(
    <div style={{ display: "flex" }}>
      <button type="button" aria-label="Previous" style={small} />
      <button type="button" aria-label="Next" style={small} />
    </div>,
  );
  expect(rules((await checkAccessibility(container)).problems)).toEqual([
    "target-size",
    "target-size",
  ]);
});

test("does not call text over a gradient fine", async () => {
  const { container } = await render(
    <p style={{ backgroundImage: "linear-gradient(#ffffff, #000000)" }}>Over a gradient</p>,
  );
  const { problems, undecided } = await checkAccessibility(container);
  expect(problems).toEqual([]);
  expect(rules(undecided)).toEqual(["color-contrast"]);
});

test("waits for a fade before it measures contrast", async () => {
  const { container } = await render(<p style={{ color: "#000000" }}>Fades in</p>);
  container.animate([{ opacity: 0 }, { opacity: 1 }], 300);
  expect((await checkAccessibility(container)).problems).toEqual([]);
});

test("refuses an empty element", async () => {
  const { container } = await render(null);
  await expect(checkAccessibility(container)).rejects.toThrow("the element is empty");
});
