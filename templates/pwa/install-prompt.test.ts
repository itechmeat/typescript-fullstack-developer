/**
 * Template: the rules of install-prompt.ts with a fake browser. Run with
 * `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test, vi } from "vitest";

import { FakeInstallPromptEvent } from "../test/pwa-fakes.ts";
import {
  browserInstallEnvironment,
  createInstallPrompt,
  DISMISS_DAYS,
  type InstallEnvironment,
} from "./install-prompt.ts";

function fake(options: { hasInstallEvent: boolean; standalone?: boolean; dismissedAt?: number }) {
  let onPrompt: ((event: BeforeInstallPromptEvent) => void) | undefined;
  let onInstalled: (() => void) | undefined;
  let stored = options.dismissedAt ?? null;
  const env: InstallEnvironment & { time: number } = {
    time: 1_000_000_000_000,
    hasInstallEvent: options.hasInstallEvent,
    isStandalone: () => options.standalone ?? false,
    now: () => env.time,
    readDismissedAt: () => stored,
    writeDismissedAt: (time) => {
      stored = time;
    },
    listen: (handlers) => {
      onPrompt = handlers.onPrompt;
      onInstalled = handlers.onInstalled;
      return () => undefined;
    },
  };
  const event = (outcome: "accepted" | "dismissed") => {
    const value = new FakeInstallPromptEvent(outcome);
    return { value, prompts: () => value.prompts };
  };
  return {
    env,
    event,
    firePrompt: (e: BeforeInstallPromptEvent) => onPrompt?.(e),
    fireInstalled: () => onInstalled?.(),
  };
}

test("nothing is offered until the browser says the app can be installed", () => {
  const f = fake({ hasInstallEvent: true });
  const p = createInstallPrompt(f.env);
  expect(p.getSnapshot()).toBe("hidden");
  f.firePrompt(f.event("accepted").value);
  expect(p.getSnapshot()).toBe("prompt");
});

test("the browser dialog opens once per event", async () => {
  const f = fake({ hasInstallEvent: true });
  const p = createInstallPrompt(f.env);
  const e = f.event("accepted");
  f.firePrompt(e.value);
  expect(await p.install()).toBe("accepted");
  expect(await p.install()).toBe("unavailable");
  expect(e.prompts()).toBe(1);
});

test("a dismissal hides the offer for the stated days, then it may return", async () => {
  const f = fake({ hasInstallEvent: true });
  const p = createInstallPrompt(f.env);
  f.firePrompt(f.event("dismissed").value);
  expect(await p.install()).toBe("dismissed");
  f.firePrompt(f.event("accepted").value);
  expect(p.getSnapshot()).toBe("hidden");
  f.env.time += (DISMISS_DAYS + 1) * 24 * 60 * 60 * 1000;
  f.firePrompt(f.event("accepted").value);
  expect(p.getSnapshot()).toBe("prompt");
});

test("Not now hides the offer; a dismissal from a clock that was ahead does not", () => {
  const f = fake({ hasInstallEvent: true });
  const p = createInstallPrompt(f.env);
  f.firePrompt(f.event("accepted").value);
  p.dismiss();
  expect(p.getSnapshot()).toBe("hidden");

  const ahead = fake({ hasInstallEvent: true, dismissedAt: 2_000_000_000_000 });
  const later = createInstallPrompt(ahead.env);
  ahead.firePrompt(ahead.event("accepted").value);
  expect(later.getSnapshot()).toBe("prompt");
});

test("the browser's own banner is held back, and blocked storage stops nothing", async () => {
  const page = Object.assign(new EventTarget(), { matchMedia: () => ({ matches: false }) });
  vi.stubGlobal("window", page);
  vi.stubGlobal("localStorage", {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("denied");
    },
  });
  const p = createInstallPrompt(browserInstallEnvironment());
  const event = new FakeInstallPromptEvent("dismissed");
  page.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(await p.install()).toBe("dismissed");
  // prompt() works once per event, so the button must go.
  expect(p.getSnapshot()).not.toBe("prompt");
});

test("browsers without the event get instructions; installed apps get nothing", () => {
  expect(createInstallPrompt(fake({ hasInstallEvent: false }).env).getSnapshot()).toBe(
    "instructions",
  );
  expect(
    createInstallPrompt(fake({ hasInstallEvent: false, standalone: true }).env).getSnapshot(),
  ).toBe("installed");
  const f = fake({ hasInstallEvent: true });
  const p = createInstallPrompt(f.env);
  f.firePrompt(f.event("accepted").value);
  f.fireInstalled();
  expect(p.getSnapshot()).toBe("installed");
});
