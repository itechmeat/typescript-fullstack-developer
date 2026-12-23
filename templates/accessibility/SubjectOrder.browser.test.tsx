/** Tests of SubjectOrder.tsx: the whole task by keyboard, in a real browser. */

import { useState } from "react";
import { expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

import { checkAccessibility } from "./a11y-check.ts";
import { SubjectOrder, type Subject } from "./SubjectOrder.tsx";

const three: readonly Subject[] = [
  { id: "1", name: "Algebra" },
  { id: "2", name: "Biology" },
  { id: "3", name: "Chemistry" },
];

function Page({ mayRemove }: { readonly mayRemove?: (subject: Subject) => Promise<boolean> }) {
  const [subjects, setSubjects] = useState(three);
  return (
    <SubjectOrder
      subjects={subjects}
      onChange={setSubjects}
      {...(mayRemove === undefined ? {} : { mayRemove })}
    />
  );
}

const names = (container: Element) =>
  [...container.querySelectorAll("li")].map((item) => item.firstChild?.textContent);

const press = (element: Element, key: string) => {
  if (element instanceof HTMLElement) element.focus();
  return userEvent.keyboard(key);
};

test("moves an item with repeated presses and keeps the focus on the button", async () => {
  const screen = await render(<Page />);
  const up = screen.getByRole("button", { name: "Move up Chemistry" });

  await press(up.element(), "{Enter}");
  await userEvent.keyboard("{Enter}");

  await expect.element(screen.getByRole("status")).toHaveTextContent("Chemistry is now 1 of 3.");
  expect(names(screen.container)).toEqual(["Chemistry", "Algebra", "Biology"]);
  await expect.element(up).toHaveFocus();
  await expect.element(up).toHaveAttribute("aria-disabled", "true");

  // At the top the button does nothing and still has the focus.
  await userEvent.keyboard("{Enter}");
  expect(names(screen.container)).toEqual(["Chemistry", "Algebra", "Biology"]);
  await expect.element(up).toHaveFocus();
});

test("removing item after item never loses the focus", async () => {
  const screen = await render(<Page />);

  await press(screen.getByRole("button", { name: "Remove Biology" }).element(), "{Enter}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("Biology removed.");
  await expect.element(screen.getByRole("button", { name: "Remove Chemistry" })).toHaveFocus();

  // The last one of the list: back to the one before it.
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("button", { name: "Remove Algebra" })).toHaveFocus();

  // The only one: to the heading.
  await userEvent.keyboard("{Enter}");
  await expect.element(screen.getByRole("heading", { name: "Order of subjects" })).toHaveFocus();
  await expect.element(screen.getByText("No subjects.")).toBeVisible();
});

test("a removal that the server decides works on the list and the focus of that moment", async () => {
  const answers = new Map<string, (allowed: boolean) => void>();
  const mayRemove = ({ name }: Subject) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    answers.set(name, resolve);
    return promise;
  };
  const screen = await render(<Page mayRemove={mayRemove} />);
  const button = (name: string) => screen.getByRole("button", { name, exact: true });

  await press(button("Remove Algebra").element(), "{Enter}");
  await expect.element(button("Remove Algebra")).toHaveAttribute("aria-disabled", "true");
  await press(button("Remove Chemistry").element(), "{Enter}");
  // Two are asked for. The first answer moves no focus: the user is elsewhere.
  answers.get("Algebra")?.(true);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Algebra removed.");
  await expect.element(button("Remove Chemistry")).toHaveFocus();
  answers.get("Chemistry")?.(true);
  await expect.element(screen.getByRole("status")).toHaveTextContent("Chemistry removed.");
  await expect.element(button("Remove Biology")).toHaveFocus();
  expect(names(screen.container)).toEqual(["Biology"]);

  await userEvent.keyboard("{Enter}");
  answers.get("Biology")?.(false);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("Biology could not be removed.");
  await expect.element(button("Remove Biology")).toHaveFocus();
  expect(names(screen.container)).toEqual(["Biology"]);
});

test("a held Enter key removes one item and not the list", async () => {
  const screen = await render(<Page />);
  await press(screen.getByRole("button", { name: "Remove Algebra" }).element(), "{Enter>4/}");
  expect(names(screen.container)).toEqual(["Biology", "Chemistry"]);
});

test("has no problem that axe can find, full and empty", async () => {
  const full = await render(<Page />);
  expect((await checkAccessibility(full.container)).problems).toEqual([]);
  await full.unmount();
  const empty = await render(<SubjectOrder subjects={[]} onChange={() => undefined} />);
  expect((await checkAccessibility(empty.container)).problems).toEqual([]);
});
