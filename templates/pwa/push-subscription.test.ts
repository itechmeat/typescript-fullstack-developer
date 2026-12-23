/**
 * Template: the client push flow with a fake PushManager. Run with
 * `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test } from "vitest";

import { FakePushManager, FakePushSubscription, FakeRegistration } from "../test/pwa-fakes.ts";
import {
  disablePush,
  enablePush,
  pushSupport,
  syncPushSubscription,
  urlBase64ToBytes,
} from "./push-subscription.ts";

const KEY =
  "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";

function fakeRegistration(existing: boolean, madeWith = KEY) {
  const key = urlBase64ToBytes(madeWith).buffer;
  const subscription = new FakePushSubscription("https://push.example/abc", undefined, key);
  const pushManager = new FakePushManager(existing ? subscription : null, subscription);
  const registration = new FakeRegistration({ pushManager });
  return { registration, subscription, subscribeCalls: pushManager.subscribeCalls };
}

function fakeServer() {
  const saved: PushSubscriptionJSON[] = [];
  const removed: string[] = [];
  return {
    saved,
    removed,
    server: {
      save: async (s: PushSubscriptionJSON) => void saved.push(s),
      remove: async (endpoint: string) => void removed.push(endpoint),
    },
  };
}

test("the VAPID key decodes to an uncompressed P-256 point", () => {
  const bytes = urlBase64ToBytes(KEY);
  expect([bytes.length, bytes[0]]).toEqual([65, 4]);
});

test("permission first, then a user-visible subscription, then the server", async () => {
  const { registration, subscribeCalls } = fakeRegistration(false);
  const { saved, server } = fakeServer();
  const result = await enablePush({
    registration,
    vapidPublicKey: KEY,
    server,
    requestPermission: async () => "granted",
  });
  expect(result).toBe("subscribed");
  expect(subscribeCalls).toEqual([
    { userVisibleOnly: true, applicationServerKey: urlBase64ToBytes(KEY) },
  ]);
  expect(saved.map((s) => s.endpoint)).toEqual(["https://push.example/abc"]);
});

test("a subscription is used again, unless it was made with another key", async () => {
  const other = `BF${KEY.slice(2)}`;
  for (const [madeWith, calls] of [
    [KEY, 0],
    [other, 1],
  ] as const) {
    const { registration, subscription, subscribeCalls } = fakeRegistration(true, madeWith);
    const { server } = fakeServer();
    const requestPermission = async () => "granted" as const;
    await enablePush({ registration, vapidPublicKey: KEY, server, requestPermission });
    expect([subscribeCalls.length, subscription.unsubscribed]).toEqual([calls, calls === 1]);
  }
});

test("turning off tells the server, then ends the subscription", async () => {
  const { registration, subscription } = fakeRegistration(true);
  const { removed, server } = fakeServer();
  await disablePush(registration, server);
  expect(removed).toEqual(["https://push.example/abc"]);
  expect(subscription.unsubscribed).toBe(true);
});

test("a refusal or a closed prompt subscribes nothing", async () => {
  for (const [answer, expected] of [
    ["denied", "denied"],
    ["default", "dismissed"],
  ] as const) {
    const { registration, subscribeCalls } = fakeRegistration(false);
    const { saved, server } = fakeServer();
    expect(
      await enablePush({
        registration,
        vapidPublicKey: KEY,
        server,
        requestPermission: async () => answer,
      }),
    ).toBe(expected);
    expect([subscribeCalls.length, saved.length]).toEqual([0, 0]);
  }
});

test("every start re-sends an existing subscription", async () => {
  const { saved, server } = fakeServer();
  expect(await syncPushSubscription(fakeRegistration(true).registration, server)).toBe(true);
  expect(await syncPushSubscription(fakeRegistration(false).registration, server)).toBe(false);
  expect(saved.length).toBe(1);
});

test("support: Home Screen first on Apple WebKit without PushManager, unsupported elsewhere", () => {
  const base = {
    hasServiceWorker: true,
    hasPushManager: false,
    hasNotification: false,
    permission: null,
  };
  expect(pushSupport({ ...base, appleWebKit: true })).toBe("install-first");
  expect(pushSupport({ ...base, appleWebKit: false })).toBe("unsupported");
  expect(
    pushSupport({
      ...base,
      hasPushManager: true,
      hasNotification: true,
      permission: "denied",
      appleWebKit: false,
    }),
  ).toBe("denied");
});
