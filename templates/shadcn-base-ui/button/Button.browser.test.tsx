/**
 * Template: Button tested by what a user and a screen reader get, in a real
 * browser (Vitest browser mode). No test reads a generated class name.
 *
 * Reading: references/shadcn-base-ui/accessibility.md
 */
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// SUBJECT: the global stylesheet of the topic css (templates/css/global.css),
// here at src/styles/ with the components at src/components/ui/<name>/.
import "../../../styles/global.css";
import { Button, ButtonLink } from "./index.ts";

// SUBJECT -------------------------------------------------------------------

test("a button is a native button that does not submit a form", async () => {
  const onClick = vi.fn();
  const screen = await render(<Button onClick={onClick}>Save</Button>);
  const button = screen.getByRole("button", { name: "Save" });

  await expect.element(button).toHaveAttribute("type", "button");
  await expect.element(button).toHaveAttribute("data-variant", "default");
  await button.click();
  expect(onClick).toHaveBeenCalledOnce();
});

test("variant and size reach the element as data attributes for the CSS Module", async () => {
  const screen = await render(
    <Button variant="outline" size="sm">
      Cancel
    </Button>,
  );
  const button = screen.getByRole("button", { name: "Cancel" });

  await expect.element(button).toHaveAttribute("data-variant", "outline");
  await expect.element(button).toHaveAttribute("data-size", "sm");
  await expect.element(button).toHaveAttribute("data-slot", "button");
});

test("the variant changes the look, and a token set by the caller wins over every variant", async () => {
  const screen = await render(
    <>
      <Button>Save</Button>
      <Button variant="outline">Cancel</Button>
      <Button variant="outline" size="sm" className="special">
        Special
      </Button>
      <style>
        {"@layer components { .special { --button-bg: rgb(1 2 3); --button-height: 60px; } }"}
      </style>
    </>,
  );
  const look = (name: string) => getComputedStyle(screen.getByRole("button", { name }).element());

  expect(look("Save").backgroundColor).not.toBe(look("Cancel").backgroundColor);
  expect(look("Special").backgroundColor).toBe("rgb(1, 2, 3)");
  expect(look("Special").height).toBe("60px");
});

test("a busy button stays focusable but does not act", async () => {
  const onClick = vi.fn();
  const screen = await render(
    <Button disabled focusableWhenDisabled onClick={onClick}>
      Saving
    </Button>,
  );
  const button = screen.getByRole("button", { name: "Saving" });

  await expect.element(button).toHaveAttribute("data-disabled");
  await expect.element(button).toHaveAttribute("aria-disabled", "true");
  button.element().focus();
  await expect.element(button).toHaveFocus();
  await button.click({ force: true });
  expect(onClick).not.toHaveBeenCalled();
});

test("a link with the look of a button keeps the link role", async () => {
  const screen = await render(
    <ButtonLink variant="outline" href="#docs">
      Read the docs
    </ButtonLink>,
  );
  const link = screen.getByRole("link", { name: "Read the docs" });

  await expect.element(link).toHaveAttribute("href", "#docs");
  await expect.element(link).toHaveAttribute("data-variant", "outline");
  expect(screen.getByRole("button").query()).toBeNull();
});

test("the Base UI button rendered as an anchor is announced as a button, so links use ButtonLink", async () => {
  const screen = await render(
    // component-audit-ignore button-render-link: this test shows why the rule exists
    <Button nativeButton={false} render={<a href="#docs">Read the docs</a>} />,
  );

  await expect.element(screen.getByRole("button", { name: "Read the docs" })).toBeInTheDocument();
  expect(screen.getByRole("link").query()).toBeNull();
});

test("an icon-only button is named by its label, not by its icon", async () => {
  const screen = await render(
    <Button size="icon" aria-label="Close">
      <svg aria-hidden="true" viewBox="0 0 16 16" />
    </Button>,
  );

  await expect.element(screen.getByRole("button", { name: "Close" })).toBeInTheDocument();
});
