/**
 * Template: the service worker, in TypeScript, built by vite-plugin-pwa
 * with the `injectManifest` strategy. Place it at src/pwa/sw.ts; it is
 * checked by tsconfig.sw.json (lib "webworker"), never by the app program.
 *
 * What it does, and why (references/pwa/service-worker.md, caching.md):
 * - Precaches the build (the plugin writes the list into self.__WB_MANIFEST)
 *   and deletes precaches of older versions on activate.
 * - Answers page loads with the precached index.html, except API and auth
 *   paths, so the app starts offline and deep links work.
 * - Caches public images cache-first with a limit; never caches API data.
 * - Waits: a new version activates only when the page asks for it
 *   (message SKIP_WAITING after the user accepts the update prompt), so no
 *   tab runs old code against new files before the user has agreed.
 * - Shows a notification for every push, opens the app on click.
 * - Flushes the outbox of the signed-in user on a Background Sync event
 *   where one exists.
 *
 * How to adapt: routes live in sw-routes.ts, the payload in push-message.ts.
 * Checked against vite-plugin-pwa 2.0.0, Workbox 7.4.1, TypeScript 7.1.2.
 */

import { CacheableResponsePlugin } from "workbox-cacheable-response";
import type { WorkboxPlugin } from "workbox-core/types";
import { ExpirationPlugin } from "workbox-expiration";
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";

import { sessionUser } from "./outbox-session.ts";
import { flush, openOutbox, OUTBOX_SYNC_TAG } from "./outbox.ts";
import { property, readPushMessage } from "./push-message.ts";
import { classify, navigationDenylist } from "./sw-routes.ts";

declare const self: ServiceWorkerGlobalScope & {
  /** Replaced at build time by the list of files to precache. */
  readonly __WB_MANIFEST: Array<PrecacheEntry | string>;
};

/**
 * Workbox 7.4.1 types each plugin hook as `WorkboxPlugin["hook"]`, which
 * includes undefined, while WorkboxPlugin declares `hook?: Callback`. Under
 * exactOptionalPropertyTypes the classes are refused although they work.
 * Every hook of WorkboxPlugin is optional, so any object is one to
 * TypeScript: widening the instance to object passes it without a cast, and
 * each class checks its hooks itself (it `implements WorkboxPlugin`).
 * Pass the instances directly when Workbox fixes the types.
 */
const plugin = (instance: object): WorkboxPlugin => instance;

// SUBJECT: the notification icon and the image cache limits -----------------

const NOTIFICATION_ICON = "/icons/icon-192.png";
const IMAGE_CACHE = { maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 };

// Precache ------------------------------------------------------------------

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Page loads get the app shell ----------------------------------------------

registerRoute(
  new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist: navigationDenylist }),
);

// Public images: cache first, bounded ---------------------------------------

registerRoute(
  ({ request, url }) =>
    classify({
      url,
      method: request.method,
      mode: request.mode,
      destination: request.destination,
      origin: self.location.origin,
    }) === "public-image",
  new CacheFirst({
    cacheName: "public-images",
    plugins: [
      plugin(new CacheableResponsePlugin({ statuses: [200] })),
      plugin(new ExpirationPlugin({ ...IMAGE_CACHE, purgeOnQuotaError: true })),
    ],
  }),
);

// Updates: activate only when the page asks ---------------------------------

self.addEventListener("message", (event) => {
  if (property(event.data, "type") === "SKIP_WAITING") void self.skipWaiting();
});

// Push and notifications ----------------------------------------------------

self.addEventListener("push", (event) => {
  let data: unknown = null;
  try {
    data = event.data?.json() ?? null;
  } catch {
    // A payload that is not JSON still has to show a notification: the fallback text.
    data = null;
  }
  const message = readPushMessage(data);
  event.waitUntil(
    self.registration.showNotification(message.title, {
      body: message.body,
      tag: message.tag,
      icon: NOTIFICATION_ICON,
      data: { url: message.url },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const path = readPushMessage({
    title: "x",
    url: property(event.notification.data, "url"),
  }).url;
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(
    (async () => {
      // Only windows this worker controls: `navigate` rejects for any other.
      const windows = await self.clients.matchAll({ type: "window" });
      const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
      if (open === undefined) {
        await self.clients.openWindow(target);
        return;
      }
      await open.focus();
      await open.navigate(target);
    })(),
  );
});

// Background Sync (Chromium); other browsers flush from the page -----------

self.addEventListener("sync", (event) => {
  if (event.tag !== OUTBOX_SYNC_TAG) return;
  event.waitUntil(
    (async () => {
      const db = await openOutbox();
      try {
        // The page may be closed and somebody else signed in: the server says who.
        const result = await flush(db, { sessionUser });
        // Rejecting asks the browser to retry later; it gives up after lastChance.
        if (result.stoppedBy === "offline" || result.stoppedBy === "server")
          throw new Error("outbox not empty");
      } finally {
        db.close();
      }
    })(),
  );
});
