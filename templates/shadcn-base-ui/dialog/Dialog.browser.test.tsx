/**
 * Template: Dialog tested by what a keyboard and screen reader user gets, in
 * a real browser (Vitest browser mode): the name, the focus on open and on
 * close, Escape, and a controlled dialog that refuses to close.
 *
 * Reading: references/shadcn-base-ui/overlays.md, references/shadcn-base-ui/accessibility.md
 */
import { useState } from "react";
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

// SUBJECT: the global stylesheet of the topic css (templates/css/global.css),
// here at src/styles/ with the components at src/components/ui/<name>/.
import "../../../styles/global.css";
import { Button } from "../button/index.ts";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  type DialogOpenChangeHandler,
} from "./index.ts";

// SUBJECT -------------------------------------------------------------------

function RenameDialog({ onOpenChange }: { readonly onOpenChange?: DialogOpenChangeHandler }) {
  return (
    <Dialog {...(onOpenChange === undefined ? {} : { onOpenChange })}>
      <DialogTrigger render={<Button variant="outline" />}>Rename</DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Rename project</DialogTitle>
          <DialogDescription>The new name shows on every page.</DialogDescription>
        </DialogHeader>
        <label>
          Name
          <input name="name" defaultValue="Alpha" />
        </label>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

test("the dialog is named by its title and described by its description", async () => {
  const screen = await render(<RenameDialog />);
  await screen.getByRole("button", { name: "Rename" }).click();

  const dialog = screen.getByRole("dialog", { name: "Rename project" });
  await expect.element(dialog).toBeVisible();
  await expect.element(dialog).toHaveAccessibleDescription("The new name shows on every page.");
});

test("focus moves into the dialog on open and back to the trigger on Escape", async () => {
  const screen = await render(<RenameDialog />);
  const trigger = screen.getByRole("button", { name: "Rename" });
  await trigger.click();

  await expect.element(screen.getByRole("textbox", { name: "Name" })).toHaveFocus();
  await userEvent.keyboard("{Escape}");

  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});

test("Tab stays inside the open dialog", async () => {
  const screen = await render(<RenameDialog />);
  await screen.getByRole("button", { name: "Rename" }).click();
  const dialog = screen.getByRole("dialog").element();

  for (let step = 0; step < 4; step += 1) {
    await userEvent.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
  }
});

test("the close button has a name and closes the dialog", async () => {
  const onOpenChange = vi.fn<DialogOpenChangeHandler>();
  const screen = await render(<RenameDialog onOpenChange={onOpenChange} />);
  await screen.getByRole("button", { name: "Rename" }).click();
  await screen.getByRole("button", { name: "Close" }).click();

  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(onOpenChange).toHaveBeenLastCalledWith(
    false,
    expect.objectContaining({ reason: "close-press" }),
  );
});

test("a title with srOnly takes no room and still names the dialog", async () => {
  const screen = await render(
    <Dialog defaultOpen>
      <DialogContent>
        <DialogTitle srOnly>Search</DialogTitle>
      </DialogContent>
    </Dialog>,
  );

  await expect.element(screen.getByRole("dialog", { name: "Search" })).toBeVisible();
  const title = document.querySelector<HTMLElement>('[data-slot="dialog-title"]');
  expect(title?.offsetWidth).toBe(1);
});

test("the popup is centred on a page that reads from right to left", async () => {
  document.documentElement.dir = "rtl";
  try {
    const screen = await render(
      <Dialog defaultOpen>
        <DialogContent>
          <DialogTitle>Rename</DialogTitle>
        </DialogContent>
      </Dialog>,
    );
    const popup = screen.getByRole("dialog", { name: "Rename" }).element();
    await vi.waitFor(() => {
      const box = popup.getBoundingClientRect();
      expect(box.left + box.right).toBeCloseTo(document.documentElement.clientWidth, 0);
    });
  } finally {
    document.documentElement.removeAttribute("dir");
  }
});

function GuardedDialog() {
  const [open, setOpen] = useState(true);
  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        // An outside press must not throw away typed work; every other reason may close.
        if (!next && details.reason === "outside-press") {
          details.cancel();
          return;
        }
        setOpen(next);
      }}
    >
      <DialogContent showCloseButton={false}>
        <DialogTitle>Unsaved changes</DialogTitle>
        <DialogClose render={<Button />}>Discard</DialogClose>
      </DialogContent>
    </Dialog>
  );
}

test("a controlled dialog can refuse one reason to close and accept another", async () => {
  const screen = await render(<GuardedDialog />);
  const dialog = screen.getByRole("dialog", { name: "Unsaved changes" });
  await expect.element(dialog).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Close" })).not.toBeInTheDocument();

  // The backdrop is outside the popup; its data-slot is a stable hook, a class name is not.
  const backdrop = document.querySelector<HTMLElement>('[data-slot="dialog-overlay"]');
  if (backdrop === null) throw new Error("no backdrop");
  await userEvent.click(backdrop, { position: { x: 4, y: 4 } });
  await expect.element(dialog).toBeVisible();

  await screen.getByRole("button", { name: "Discard" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});
