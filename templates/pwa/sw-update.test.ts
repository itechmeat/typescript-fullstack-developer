/**
 * Template: the update flow of sw-update.ts, driven by a fake registerSW.
 * Place it next to it. Run with `bun run test` (Vitest). What a real
 * browser does (waiting, skipWaiting, the reload) is checked in a browser,
 * see references/pwa/testing-and-quality.md.
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import type { RegisterSWOptions } from "vite-plugin-pwa/types";
import { expect, test } from "vitest";

import { FakeRegistration, FakeServiceWorker } from "../test/pwa-fakes.ts";
import { createUpdateController, type UpdateEnvironment, UPDATE_CHECK_MS } from "./sw-update.ts";

interface Harness {
  readonly options: () => RegisterSWOptions;
  readonly updateCalls: () => number;
  readonly env: UpdateEnvironment & { online: boolean; tick: () => void; show: () => void };
}

function harness(): Harness & { controller: ReturnType<typeof createUpdateController> } {
  let captured: RegisterSWOptions | undefined;
  let updates = 0;
  let interval: (() => void) | undefined;
  let visible: (() => void) | undefined;
  const env = {
    online: true,
    isOnline: () => env.online,
    onVisible: (callback: () => void) => {
      visible = callback;
      return () => undefined;
    },
    setInterval: (callback: () => void, ms: number) => {
      expect(ms).toBe(UPDATE_CHECK_MS);
      interval = callback;
      return 1;
    },
    tick: () => interval?.(),
    show: () => visible?.(),
  };
  const controller = createUpdateController((options) => {
    captured = options;
    return async () => {
      updates += 1;
    };
  }, env);
  return {
    controller,
    env,
    options: () => {
      if (captured === undefined) throw new Error("registerSW was not called");
      return captured;
    },
    updateCalls: () => updates,
  };
}

function fakeRegistration(installing: boolean) {
  const registration = new FakeRegistration({
    installing: installing ? new FakeServiceWorker() : null,
  });
  return { registration, checks: () => registration.updates };
}

test("a waiting version shows the prompt and reloads only after the user accepts", async () => {
  const h = harness();
  expect(h.controller.getSnapshot().needRefresh).toBe(false);
  h.options().onNeedRefresh?.();
  expect(h.controller.getSnapshot().needRefresh).toBe(true);
  expect(h.updateCalls()).toBe(0);
  await h.controller.applyUpdate();
  expect(h.updateCalls()).toBe(1);
  expect(h.controller.getSnapshot().updating).toBe(true);
});

test("accepting twice sends one skip-waiting request", async () => {
  const h = harness();
  h.options().onNeedRefresh?.();
  await Promise.all([h.controller.applyUpdate(), h.controller.applyUpdate()]);
  expect(h.updateCalls()).toBe(1);
});

test("nothing to apply before a version waits", async () => {
  const h = harness();
  await h.controller.applyUpdate();
  expect(h.updateCalls()).toBe(0);
});

test("periodic and on-visible checks skip offline and installing states", () => {
  const h = harness();
  const ready = fakeRegistration(false);
  h.options().onRegisteredSW?.("/sw.js", ready.registration);
  h.env.tick();
  h.env.show();
  expect(ready.checks()).toBe(2);
  h.env.online = false;
  h.env.tick();
  expect(ready.checks()).toBe(2);

  const busy = harness();
  const installing = fakeRegistration(true);
  busy.options().onRegisteredSW?.("/sw.js", installing.registration);
  busy.env.tick();
  expect(installing.checks()).toBe(0);
});

test("subscribers hear every change; a failed registration is reported", () => {
  const h = harness();
  let heard = 0;
  const stop = h.controller.subscribe(() => {
    heard += 1;
  });
  h.options().onOfflineReady?.();
  h.options().onRegisterError?.(new Error("blocked"));
  stop();
  h.controller.dismiss();
  expect(heard).toBe(2);
  expect(h.controller.getSnapshot()).toEqual({
    offlineReady: false,
    needRefresh: false,
    updating: false,
    failed: true,
  });
});
