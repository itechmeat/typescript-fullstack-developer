/**
 * Template: the client side of push. Place it at src/pwa/push-subscription.ts.
 * `enablePush()` runs from the click handler of a control that says what
 * the notifications are for; `syncPushSubscription()` runs on every start.
 *
 * The rules (references/pwa/push-notifications.md):
 * - Ask in context, from a user gesture. Firefox and Safari refuse the
 *   prompt without one; a prompt on page load is usually blocked for good.
 * - On iOS and iPadOS push exists only in a web app opened from the Home
 *   Screen; in a Safari tab PushManager is missing. Say so instead of
 *   showing a dead button.
 * - `userVisibleOnly: true` is required: every push shows a notification.
 * - Subscriptions change or expire, and iOS never fires
 *   pushsubscriptionchange. So send the current subscription to the server
 *   on every start; the server stores it by endpoint (an upsert).
 * - A subscription belongs to the VAPID key it was made with. After a new
 *   key pair `enablePush()` replaces it; the old one gets no message.
 *
 * SUBJECT: where the VAPID public key comes from is the caller's choice
 * (a VITE_ variable or an endpoint); nothing else to edit.
 * Checked against TypeScript 7.1.2.
 */

export type PushSupport = "supported" | "denied" | "install-first" | "unsupported";
export type EnableResult = "subscribed" | "denied" | "dismissed" | "unsupported";

export interface PushServer {
  readonly save: (subscription: PushSubscriptionJSON) => Promise<void>;
  readonly remove: (endpoint: string) => Promise<void>;
}

/** Decodes the VAPID public key (base64url) for applicationServerKey. */
export function urlBase64ToBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url
    .replaceAll("-", "+")
    .replaceAll("_", "/")
    .padEnd(Math.ceil(base64url.length / 4) * 4, "=");
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function pushSupport(scope: {
  readonly hasServiceWorker: boolean;
  readonly hasPushManager: boolean;
  readonly hasNotification: boolean;
  readonly permission: NotificationPermission | null;
  readonly appleWebKit: boolean;
}): PushSupport {
  if (!scope.hasServiceWorker) return "unsupported";
  if (!scope.hasPushManager || !scope.hasNotification)
    return scope.appleWebKit ? "install-first" : "unsupported";
  return scope.permission === "denied" ? "denied" : "supported";
}

export function browserPushSupport(): PushSupport {
  const hasNotification = "Notification" in window;
  return pushSupport({
    hasServiceWorker: "serviceWorker" in navigator,
    hasPushManager: "PushManager" in window,
    hasNotification,
    permission: hasNotification ? Notification.permission : null,
    // WebKit on Apple platforms (iOS, iPadOS and macOS) exposes navigator.standalone.
    // A Safari tab on iOS has no PushManager; macOS Safari has one.
    appleWebKit: "standalone" in navigator,
  });
}

/** Whether a subscription was made with this key. True when the browser does not tell. */
function madeWith(subscription: PushSubscription, key: Uint8Array): boolean {
  const used = subscription.options.applicationServerKey;
  if (used === null) return true;
  const bytes = new Uint8Array(used);
  return bytes.length === key.length && bytes.every((byte, i) => byte === key[i]);
}

export async function enablePush(options: {
  readonly registration: ServiceWorkerRegistration;
  readonly vapidPublicKey: string;
  readonly server: PushServer;
  readonly requestPermission?: () => Promise<NotificationPermission>;
}): Promise<EnableResult> {
  const ask = options.requestPermission ?? (() => Notification.requestPermission());
  const permission = await ask();
  if (permission === "denied") return "denied";
  if (permission !== "granted") return "dismissed";
  const { pushManager } = options.registration;
  const applicationServerKey = urlBase64ToBytes(options.vapidPublicKey);
  let subscription = await pushManager.getSubscription();
  if (subscription !== null && !madeWith(subscription, applicationServerKey)) {
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey });
  await options.server.save(subscription.toJSON());
  return "subscribed";
}

/** On every start: tell the server the current subscription, if any. */
export async function syncPushSubscription(
  registration: ServiceWorkerRegistration,
  server: PushServer,
): Promise<boolean> {
  const subscription = await registration.pushManager.getSubscription();
  if (subscription === null) return false;
  await server.save(subscription.toJSON());
  return true;
}

export async function disablePush(
  registration: ServiceWorkerRegistration,
  server: PushServer,
): Promise<void> {
  const subscription = await registration.pushManager.getSubscription();
  if (subscription === null) return;
  await server.remove(subscription.endpoint);
  await subscription.unsubscribe();
}
