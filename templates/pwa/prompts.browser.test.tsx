/**
 * Template: what UpdatePrompt and OfflineIndicator say and do, in Vitest
 * browser mode with Playwright and Chromium (the `browser` project of
 * templates/vitest/vitest.config.ts). Place it next to them. Run with
 * `bun run test`. Elements are found by role and name, as a screen reader
 * finds them; how a screen reader speaks the change is checked by hand.
 * Reading: references/pwa/testing-and-quality.md, references/vitest/browser-mode.md
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import { describe } from "./connectivity-text.ts";
import type { Connectivity, ConnectivityState } from "./connectivity.ts";
import { OfflineIndicator } from "./OfflineIndicator.tsx";
import type { UpdateController, UpdateState } from "./sw-update.ts";
import { UpdatePrompt } from "./UpdatePrompt.tsx";

const idle: UpdateState = {
  offlineReady: false,
  needRefresh: false,
  updating: false,
  failed: false,
};

const updates = (
  state: UpdateState,
  applyUpdate: () => Promise<void> = async () => undefined,
  dismiss: () => void = () => undefined,
): UpdateController => ({
  subscribe: () => () => undefined,
  getSnapshot: () => state,
  applyUpdate,
  dismiss,
});

const base: ConnectivityState = {
  storage: "ok",
  known: true,
  online: true,
  pending: 0,
  rejected: 0,
  sending: false,
  lastStop: null,
};
/** A store whose state the test changes. */
function connectivity(state: ConnectivityState) {
  const listeners = new Set<() => void>();
  let current = state;
  const store: Connectivity = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot: () => current,
    db: new Promise(() => undefined),
    showOwner: () => undefined,
    save: async () => undefined,
    sendNow: async () => undefined,
    stop: () => undefined,
  };
  const change = (next: ConnectivityState) => {
    current = next;
    for (const listener of listeners) listener();
  };
  return { store, change };
}

test("a waiting version is announced politely, and Reload applies it", async () => {
  const applyUpdate = vi.fn(async () => undefined);
  const screen = await render(
    <UpdatePrompt controller={updates({ ...idle, needRefresh: true }, applyUpdate)} />,
  );

  const status = screen.getByRole("status");
  await expect.element(status).toHaveAttribute("aria-live", "polite");
  // The announcement is the message alone; the buttons are not part of it.
  expect(status.element().textContent).toBe(
    "A new version is ready. Reload to use it; your saved work stays.",
  );
  await screen.getByRole("button", { name: "Reload" }).click();

  expect(applyUpdate).toHaveBeenCalledOnce();
});

test("Later dismisses the prompt, and the first install says what works now", async () => {
  const dismiss = vi.fn();
  const waiting = updates({ ...idle, needRefresh: true }, undefined, dismiss);
  const screen = await render(<UpdatePrompt controller={waiting} />);
  await screen.getByRole("button", { name: "Later" }).click();
  expect(dismiss).toHaveBeenCalledOnce();

  await screen.rerender(<UpdatePrompt controller={updates({ ...idle, offlineReady: true })} />);
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("The app now also works without a connection.");
});

test("the live region exists before anything is announced", async () => {
  const screen = await render(<UpdatePrompt controller={updates(idle)} />);

  await expect.element(screen.getByRole("status")).toBeEmptyDOMElement();
});

test("the indicator speaks about the data, and refused writes come first", async () => {
  expect(describe({ ...base, online: false, pending: 2 }).text).toBe(
    "Offline. 2 changes are saved on this device, not sent yet.",
  );
  expect(describe({ ...base, pending: 1, rejected: 1 }).kind).toBe("rejected");
  expect(describe({ ...base, pending: 1, lastStop: "sign-in" }).kind).toBe("sign-in");
  expect(describe(base).text).toBe("All changes saved.");
  // A flush with nothing to send is not news.
  expect(describe({ ...base, sending: true }).text).toBe("All changes saved.");
  expect(describe({ ...base, sending: true, pending: 1 }).text).toBe("Sending 1 change.");

  expect(describe({ ...base, known: false }).text).toBe("");
  expect(describe({ ...base, storage: "failed" }).text).toBe(
    "Changes cannot be saved on this device.",
  );

  const { store, change } = connectivity(base);
  const screen = await render(<OfflineIndicator connectivity={store} />);
  const status = screen.getByRole("status");
  await expect.element(status).toHaveTextContent("All changes saved.");
  await expect.element(status).toHaveAttribute("data-status", "saved");
  change({ ...base, pending: 1 });
  await expect.element(status).toHaveTextContent("1 change is waiting to be sent.");
  change({ ...base, rejected: 1 });
  await expect.element(status).toHaveTextContent("1 change was not accepted. Review them.");
});
