/**
 * Template: the rules of install-prompt.ts with a fake browser. Run with
 * `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test } from "vitest";

import { FakeInstallPromptEvent } from "../test/pwa-fakes.ts";
import { createInstallPrompt, DISMISS_DAYS, type InstallEnvironment } from "./install-prompt.ts";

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
