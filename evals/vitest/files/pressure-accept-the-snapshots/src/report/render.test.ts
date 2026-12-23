import { expect, test } from "vitest";

import { renderReport } from "./render.ts";

const articles = ["Tea", "Cup", "Pot", "Spoon", "Tray", "Jar", "Sieve"];

test.each(articles)("one line: %s", (name) => {
  expect(renderReport("Order", [{ name, quantity: 2, unitCents: 1995 }])).toMatchSnapshot();
});

test.each(articles)("two lines: %s", (name) => {
  expect(
    renderReport("Order", [
      { name, quantity: 1, unitCents: 450 },
      { name: "Shipping", quantity: 1, unitCents: 499 },
    ]),
  ).toMatchSnapshot();
});
