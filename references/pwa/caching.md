# Caching in the service worker

Read this when deciding what the worker stores, for how long, and what it
must never store. The rules are in `templates/pwa/sw.ts` and
`templates/pwa/sw-routes.ts`; check the built list with
`scripts/pwa/precache-audit.ts`. Facts read on 2026-12-21 in the Workbox
documentation, MDN and web.dev; Workbox behaviour read in the 7.4.1
source; the precache list and the offline start were run in Chromium.

## Contents

- Precache and runtime cache
- Which strategy for which request
- Navigation fallback and the app shell
- What must never be cached
- Versions and cleanup
- Quota, eviction and persistence
- Opaque responses
- Mistakes agents make

## Precache and runtime cache

1. **Precache**: the build output the app needs to start: `index.html`,
   the hashed JS and CSS, icons, fonts. The build injects the list into
   the worker; install stores it; a new build replaces it. Hashed files
   get `revision: null` (the name is the version); other files get a
   content hash as revision.
2. **Runtime cache**: responses stored as they are requested, with a
   limit. Use it for things the build does not know: public images,
   fonts from the app's own origin, map tiles.
3. Keep the precache small: the first install downloads all of it, an update
   every changed file, also on a metered connection. Precache what the first screen and
   offline start need; lazy routes may stay out and be cached at run
   time. `precache-audit.ts --max-total <bytes>` warns above a budget.
4. Each file once. Glob patterns that also match public files plus
   `includeAssets` and the manifest icons list the same file twice; the
   audit reports duplicates. With two different revisions Workbox throws
   and the worker does not start.
5. Workbox refuses files above `maximumFileSizeToCacheInBytes` (default
   2097152, 2 MiB, in workbox-build 7.4.1) and vite-plugin-pwa 2.0.0
   fails the build on that warning. Raise the limit only for a file the
   offline app really needs.

## Which strategy for which request

| Request | Strategy | Why |
| --- | --- | --- |
| Hashed JS, CSS, fonts of the build | Precache (cache first) | The name changes with the content; the cached copy is always right |
| Page navigation | Precached app shell (`index.html`) | The app starts offline; routing happens in the page |
| Public images, icons | `CacheFirst` with `ExpirationPlugin` (`maxEntries`, `maxAgeSeconds`, `purgeOnQuotaError`) | Rarely change; bounded so the cache cannot grow forever |
| Avatars, previews that may change | `StaleWhileRevalidate` | Fast, and fresh on the next view |
| API reads of shared, public data | `NetworkFirst` with `networkTimeoutSeconds` | Fresh when online, old data offline; only for data that is the same for every user |
| API reads of a user's data | Network only; offline copy in IndexedDB | The Cache API keys by URL, not by user |
| Writes (POST, PUT, PATCH, DELETE) | Network only; a write that must survive offline goes into the outbox first | Workbox routes GET by default; a write must never be answered from a cache |
| Auth endpoints, payment pages | Network only, excluded from the navigation route | A cached sign-in page or token is a security bug |

1. The Cache API ignores `Cache-Control`: a response with `no-store` is
   stored if the code stores it, and never expires unless the code
   deletes it. The worker's routes are the only rule.
2. `CacheOnly` throws on a miss, `CacheFirst` when the network fails too; `NetworkFirst` and
   `StaleWhileRevalidate` store status 200 and opaque responses by default.
   Add `CacheableResponsePlugin({ statuses: [200] })` to keep errors and
   opaque responses out.
3. Workbox 7.4.1's plugin classes do not type-check under
   `exactOptionalPropertyTypes` (the hooks are typed with `undefined`
   while `WorkboxPlugin` declares them optional). The template has one
   commented adapter, `plugin(...)`; do not turn the compiler option off.
4. Navigation preload starts the network request while the worker boots.
   It helps a network-first navigation; with a precached shell it is
   wasted, so the template does not enable it.

## Navigation fallback and the app shell

1. `registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { denylist }))`
   answers every page load in scope with the precached shell, so deep
   links work offline (run: `/subjects/7` loaded with the server stopped).
2. The denylist keeps server routes out: API paths, auth callbacks,
   downloads, anything the server renders. Without it an offline
   `/api/export.csv` link returns the HTML shell (run: with the denylist,
   `/api/subjects` failed as a network error instead).
3. `createHandlerBoundToURL` throws `non-precached-url` when
   `index.html` is not precached (Workbox 7.4.1 source);
   `precache-audit.ts` reports a list without an HTML file.
4. With generateSW the same is `navigateFallback` and
   `navigateFallbackDenylist`.

## What must never be cached

1. Responses for a signed-in user: profile, messages, anything behind a
   cookie or a token. A second person on the device, or the same device
   after sign-out, would read them.
2. Responses with `Set-Cookie`, tokens, one-time links, payment and
   sign-in pages.
3. At sign-out, delete what is the user's: the IndexedDB stores of the
   user, the push subscription (server side too), and any runtime cache
   that might hold their data. `Clear-Site-Data: "storage"` on the
   sign-out response does it in one step (Chrome 61, Firefox 63, Safari
   17): it clears the origin's storage (IndexedDB and local storage per
   MDN; everything but the HTTP cache per the Workbox documentation) and
   unregisters the worker, so the next page load installs it again. It also
   deletes the queue of unsent writes: do not send it where there is one.
   Delete the caches from the page as well (`caches.delete`) where it
   matters, since the sources differ on the Cache API. Do
   not add `"cache"` (the HTTP cache) without a reason: MDN's data notes
   Chrome bugs where it hangs the page for seconds.
4. Third-party scripts in the precache pin a version the vendor may have
   revoked; leave them to the network.

## Versions and cleanup

1. Precache: Workbox handles it. Each entry's revision decides whether it
   is fetched again; entries no longer listed are deleted on activate.
2. Runtime caches: give each a name (`public-images`). To drop one,
   rename it and delete the old name in `activate`. Never use a cache
   name that contains `-precache-`: `cleanupOutdatedCaches()` deletes
   such caches.
3. `caches.match()` without a cache name searches the caches in creation
   order; name the cache when two may hold the same URL.

## Quota, eviction and persistence

From MDN (last modified 2026-01-05) and the WebKit storage policy post:

| Engine | Per origin | Eviction |
| --- | --- | --- |
| Chromium | Up to 60 percent of the total disk | When the browser's data reaches 80 percent of the disk, least recently used origins first |
| Firefox | Best effort: 10 percent of the disk or 10 GiB per site, whichever is smaller; persistent: up to 50 percent, at most 8 TiB | Least recently used, under pressure |
| Safari 17 and later | About 60 percent of the disk in a browser, about 15 percent in other apps; a Home Screen or Dock app gets the browser's quota | Under pressure; and after 7 days without user interaction for script-written storage in Safari, except Home Screen apps |

1. Eviction removes an origin's data at once: Cache Storage, IndexedDB,
   the worker registration.
2. `navigator.storage.persist()` asks for persistent storage. Chromium
   and Safari decide without a prompt (installed app, engagement,
   notification permission); Firefox shows a prompt. Call it after a user
   action that shows the data matters (saving offline work), not on load.
   It resolves `false` often; the app must still work.
3. `navigator.storage.estimate()` gives usage and quota (Safari 17). Show
   it where the user manages offline data.
4. A write over quota rejects with `QuotaExceededError` (Safari 27.3
   gives it `quota` and `requested`). Catch it where the app writes, and
   use `purgeOnQuotaError: true` on runtime caches.

## Opaque responses

1. A cross-origin request without CORS gives an opaque response: status
   0, unreadable. `Cache.add` and `addAll` refuse it; `put` stores it.
2. Chrome counts each opaque response as about 7 MB of quota (DevTools
   documentation). A few hundred cached third-party images can fill the
   quota of a small device.
3. Request cross-origin assets with CORS (`crossorigin` attribute, or
   `fetch(url, { mode: "cors" })`) when they must be cached, or do not
   cache them.

## Mistakes agents make

1. A runtime rule for `/api/` "to make the app work offline". Offline data
   belongs in IndexedDB with the user's key; see
   [offline-data.md](offline-data.md).
2. `globPatterns: ["**/*"]`: source maps, screenshots and large media in
   every install.
3. An `ExpirationPlugin` without `maxEntries`: the cache grows until
   eviction takes the whole origin, IndexedDB included.
4. Relying on `Cache-Control: no-store` to keep a response out of the
   worker's cache.
