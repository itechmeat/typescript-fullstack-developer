/**
 * Template: the accordion proven in a real browser: one item open at a
 * time through the shared name, the keyboard opens an item, and a group
 * without the name keeps several open.
 *
 * SUBJECT: the items.
 * Reading: references/css/native-elements.md
 */
import { expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

import "../global.css";
import { Accordion } from "./Accordion.tsx";

const items = [
  { id: "visit", summary: "Can I visit on a weekend?", content: <p>Yes, every Saturday.</p> },
  { id: "parking", summary: "Is parking included?", content: <p>One space in the garage.</p> },
];

function detailsOf(summary: Element): HTMLDetailsElement {
  const details = summary.closest("details");
  if (details === null) throw new Error("the summary is not inside a <details>");
  return details;
}

test("opening one item closes the open one", async () => {
  const screen = await render(<Accordion items={items} defaultOpenId="visit" />);
  const first = detailsOf(screen.getByText("Can I visit on a weekend?").element());
  const second = detailsOf(screen.getByText("Is parking included?").element());
  expect(first.open).toBe(true);

  await screen.getByText("Is parking included?").click();
  await expect.poll(() => second.open).toBe(true);
  expect(first.open).toBe(false);
  const content = screen.getByText("One space in the garage.").element();
  await expect
    .poll(() => second.getBoundingClientRect().bottom - content.getBoundingClientRect().bottom)
    .toBeGreaterThanOrEqual(0);

  // A changed default does not close what the reader opened.
  await screen.rerender(<Accordion items={items} defaultOpenId="parking" />);
  await screen.rerender(<Accordion items={items} defaultOpenId="visit" />);
  expect(second.open).toBe(true);
});

test("the keyboard opens an item", async () => {
  const screen = await render(<Accordion items={items} />);
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByText("Can I visit on a weekend?").element());
  await userEvent.keyboard("{Enter}");
  await expect
    .poll(() => detailsOf(screen.getByText("Can I visit on a weekend?").element()).open)
    .toBe(true);
});

test("without the shared name several items stay open", async () => {
  const screen = await render(<Accordion items={items} exclusive={false} />);
  await screen.getByText("Can I visit on a weekend?").click();
  await screen.getByText("Is parking included?").click();
  await expect
    .poll(() => detailsOf(screen.getByText("Is parking included?").element()).open)
    .toBe(true);
  expect(detailsOf(screen.getByText("Can I visit on a weekend?").element()).open).toBe(true);
});
