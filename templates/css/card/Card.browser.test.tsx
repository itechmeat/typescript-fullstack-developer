/**
 * Template: the card proven in a real browser: the layout follows the
 * width of the slot, the whole card is the link's target while the action
 * stays its own, the focus ring shows on the card, and the description
 * stops at three lines.
 *
 * SUBJECT: the widths around the container query of card.module.css.
 * Reading: references/css/responsive.md
 */
import { expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

import "../global.css";
import { Card } from "./Card.tsx";

const IMAGE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 4 3'/%3E";
const LONG = "A description long enough to need more than three lines in a narrow card. ".repeat(6);

function renderIn(width: string) {
  return render(
    <div style={{ inlineSize: width }}>
      <Card
        title="Quarterly report"
        href="#report"
        description={LONG}
        image={{ src: IMAGE, alt: "Report cover" }}
        actions={<button type="button">Save</button>}
      />
    </div>,
  );
}

const box = (element: Element): DOMRect => element.getBoundingClientRect();

test("a narrow slot stacks the image above the text, a wide one puts them side by side", async () => {
  const screen = await render(
    <div>
      {["20rem", "48rem"].map((width) => (
        <div key={width} data-testid={width} style={{ inlineSize: width }}>
          <Card
            title="Quarterly report"
            href="#report"
            description={LONG}
            image={{ src: IMAGE, alt: "Report cover" }}
          />
        </div>
      ))}
    </div>,
  );
  const parts = (width: string) => ({
    image: box(screen.getByTestId(width).getByRole("img").element()),
    title: box(screen.getByTestId(width).getByRole("heading").element()),
  });
  const narrow = parts("20rem");
  expect(narrow.title.top).toBeGreaterThanOrEqual(narrow.image.bottom);
  const wide = parts("48rem");
  expect(wide.title.left).toBeGreaterThanOrEqual(wide.image.right);
});

test("a click anywhere on the card reaches the link, a click on the action reaches the action", async () => {
  const screen = await renderIn("24rem");
  const description = box(screen.getByText(/A description/).element());
  const onText = document.elementFromPoint(description.left + 10, description.top + 5);
  expect(onText).toBe(screen.getByRole("link", { name: "Quarterly report" }).element());

  const action = box(screen.getByRole("button", { name: "Save" }).element());
  const onAction = document.elementFromPoint(
    action.left + action.width / 2,
    action.top + action.height / 2,
  );
  expect(onAction).toBe(screen.getByRole("button", { name: "Save" }).element());
});

test("keyboard focus on the link draws the ring on the card", async () => {
  const screen = await renderIn("24rem");
  const article = screen.getByRole("article").element();
  expect(getComputedStyle(article).outlineStyle).toBe("none");
  await userEvent.tab();
  expect(document.activeElement).toBe(screen.getByRole("link").element());
  expect(getComputedStyle(article).outlineStyle).toBe("solid");
});

test("the description stops at three lines", async () => {
  const screen = await renderIn("20rem");
  const description = screen.getByText(/A description/).element();
  const lineHeight = Number.parseFloat(getComputedStyle(description).lineHeight);
  expect(box(description).height).toBeLessThanOrEqual(lineHeight * 3 + 1);
});
