/** Tests of SubjectOrder.tsx: the whole task by keyboard, in a real browser. */

import { startTransition, useState } from "react";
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

test("moves down, and not beyond the end", async () => {
  const screen = await render(<Page />);
  const down = screen.getByRole("button", { name: "Move down Biology" });
  await press(down.element(), "{Enter}");
  await expect.element(screen.getByRole("status")).toHaveTextContent("Biology is now 3 of 3.");
  expect(names(screen.container)).toEqual(["Algebra", "Chemistry", "Biology"]);
  await expect.element(down).toHaveAttribute("aria-disabled", "true");
  await expect.element(down).toHaveFocus();
});

test("a move on a list that is not rendered yet loses no item", async () => {
  function Late() {
    const [subjects, setSubjects] = useState(three);
    return (
      <SubjectOrder
        subjects={subjects}
        onChange={(change) => {
          setTimeout(() => startTransition(() => setSubjects(change)), 100);
        }}
      />
    );
  }
  const screen = await render(<Late />);
  await press(screen.getByRole("button", { name: "Move up Chemistry" }).element(), "{Enter}");
  await userEvent.keyboard("{Enter}");
  await expect.poll(() => names(screen.container)).toEqual(["Chemistry", "Algebra", "Biology"]);
});

test.each([
  ["rejects", async () => Promise.reject(new Error("offline"))],
  [
    "throws",
    () => {
      throw new Error("offline");
    },
  ],
])(
  "an item stays when mayRemove %s, and a second try is answered too",
  async (_name, mayRemove) => {
    const screen = await render(<Page mayRemove={mayRemove} />);
    const status = screen.getByRole("status");
    const changes: string[] = [];
    new MutationObserver(() => changes.push(status.element().textContent)).observe(
      status.element(),
      {
        childList: true,
        characterData: true,
        subtree: true,
      },
    );
    const button = screen.getByRole("button", { name: "Remove Biology" });
    for (const answers of [1, 2]) {
      await press(button.element(), "{Enter}");
      await expect
        .poll(() => changes.filter((text) => text === "Biology could not be removed.").length)
        .toBe(answers);
    }
    await expect.element(button).toHaveAttribute("aria-disabled", "false");
    expect(names(screen.container)).toEqual(["Algebra", "Biology", "Chemistry"]);
  },
);

test("two removals in one moment do not lose the focus, and a late one does not take it", async () => {
  const answers: ((allowed: boolean) => void)[] = [];
  const mayRemove = async () => new Promise<boolean>((resolve) => void answers.push(resolve));
  const screen = await render(<Page mayRemove={mayRemove} />);
  const button = (name: string) => screen.getByRole("button", { name });
  await press(button("Remove Biology").element(), "{Enter}");
  await press(button("Remove Algebra").element(), "{Enter}");
  for (const answer of answers.splice(0)) answer(true);
  await expect.element(button("Remove Chemistry")).toHaveFocus();
  expect(names(screen.container)).toEqual(["Chemistry"]);

  await userEvent.keyboard("{Enter}");
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  answers[0]?.(true);
  await expect.element(screen.getByText("No subjects.")).toBeVisible();
  expect(document.activeElement).toBe(document.body);
});

test("a double click removes one item, and a held key other than Enter is not stopped", async () => {
  const screen = await render(<Page />);
  await userEvent.dblClick(screen.getByRole("button", { name: "Remove Algebra" }));
  expect(names(screen.container)).toEqual(["Biology", "Chemistry"]);
  const held = new KeyboardEvent("keydown", {
    key: "Tab",
    repeat: true,
    bubbles: true,
    cancelable: true,
  });
  screen.getByRole("button", { name: "Remove Biology" }).element().dispatchEvent(held);
  expect(held.defaultPrevented).toBe(false);
});

test("has no problem that axe can find, full and empty", async () => {
  const full = await render(<Page />);
  expect((await checkAccessibility(full.container)).problems).toEqual([]);
  await full.unmount();
  const empty = await render(<SubjectOrder subjects={[]} onChange={() => undefined} />);
  expect((await checkAccessibility(empty.container)).problems).toEqual([]);
});
