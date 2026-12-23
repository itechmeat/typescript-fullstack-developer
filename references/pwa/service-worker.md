# The service worker: lifecycle, registration, updates

Read this when registering a worker, shipping a new version, or a worker
misbehaves in the field. The worker template is `templates/pwa/sw.ts`, the
update flow `templates/pwa/sw-update.ts`. Facts read on 2026-12-21 in
web.dev, MDN, the Workbox documentation and the Service Workers Editor's
Draft of 11 December 2026; the update flow was run in headless Chromium
with vite-plugin-pwa 2.0.0 and Workbox 7.4.1.

## Contents

- Lifecycle
- Registration and scope
- How the browser finds an update
- Shipping an update without breaking open tabs
- Which update mode to choose
- Removing a broken worker from the field
- Debugging
- Mistakes agents make

## Lifecycle

1. States: `installing`, `installed` (waiting), `activating`, `activated`,
   `redundant`. Events: `install` and `activate` once per version; `fetch`,
   `push`, `sync`, `notificationclick`, `message` while it runs.
2. `install` with `event.waitUntil(promise)`: if the promise rejects, the
   new version is thrown away and the old one stays. Workbox's precache
   runs here; one missing file fails it when the server answers 404
   (`bad-precaching-response`). With an SPA fallback the answer is 200 and
   the HTML is stored under the name of the file (both run). That is why
   `precache-audit.ts` checks that every listed file exists.
3. A newly installed version waits while any page still uses the old one.
   A reload does not end the wait: the old page and the new page overlap.
   It ends when every controlled tab is closed or navigated away, or when
   the worker calls `skipWaiting()`.
4. `activate` is where old caches are deleted. In Workbox 7.4.1 (read in
   its source) the precache deletes, on activate, every entry that is not
   in the new list; `cleanupOutdatedCaches()` deletes the other caches of
   this scope whose name contains `-precache-` (left by older Workbox
   versions). Caches the app names itself (`public-images`) stay until
   the app deletes them: rename one to drop it, and delete the old name
   in `activate`.
5. The first registration does not control the page that registered it.
   The next navigation is controlled (run: the first load reported
   `controller: false`, the next `true`). `clients.claim()` takes control
   at once; the template does not call it, because a page that loaded
   from the network gains nothing from switching mid-session.
6. The browser stops an idle worker at any time and starts it for the
   next event. Never keep state in worker globals; keep it in IndexedDB
   or Cache Storage. DevTools can stop and start it to find such bugs.

## Registration and scope

1. Register only in a secure context (HTTPS, or `localhost`).
2. The default and largest scope is the folder of the worker script.
   Serve the worker from the root of the app (`/sw.js` for base `/`). A
   wider scope needs the response header `Service-Worker-Allowed`.
3. The worker URL never changes between releases: no hash in its name. A
   new URL registers a second worker while the old one keeps running.
   `precache-audit.ts` reports a hashed worker name.
4. `type: "module"` is supported in every engine (Chrome 91, Safari 15,
   Firefox 147). vite-plugin-pwa 2.0.0 bundles the worker into one file
   and registers it as `classic` in production, so the template needs no
   module worker.
5. `register()` is safe to call on every load; with the same URL and scope
   it only checks for an update.
6. The template registers through the plugin's `registerSW` from
   `virtual:pwa-register` (`injectRegister: false`), wrapped in a store
   so React and a unit test can use it. See [vite-setup.md](vite-setup.md).

## How the browser finds an update

1. On a navigation to a page in scope, on a functional event (`push`,
   `sync`) when the last check is more than 24 hours old, and on
   `registration.update()`.
2. The new script is compared byte for byte, imported scripts included.
   Any change means a new version; no change means nothing happens.
3. `updateViaCache` defaults to `"imports"`: the main script is always
   fetched from the network, imports may come from the HTTP cache. Since
   Chrome 68 the HTTP cache is ignored for the main script anyway. Still
   send `Cache-Control: no-cache` for the worker; `vite preview` 8.4.5
   does.
4. A tab that stays open for days sees no navigation. The template calls
   `registration.update()` every hour and when the tab becomes visible,
   but not offline and not while a version installs.

## Shipping an update without breaking open tabs

The default is "prompt", run end to end in Chromium: version 2 installed
and waited; the page kept version 1 and showed "A new version is ready";
after the click on Reload, version 2 controlled the reloaded page.

1. The new worker waits. The plugin calls `onNeedRefresh`; the store sets
   `needRefresh`; `UpdatePrompt` shows a polite status with Reload and
   Later.
2. On Reload, `updateServiceWorker()` posts `{ type: "SKIP_WAITING" }` to
   the waiting worker. The worker's `message` handler calls
   `self.skipWaiting()`.
3. The new worker takes control of every open tab at once, and by default
   the plugin then reloads them all, also one with a half-typed form. The
   template passes `onNeedReload`: only the tab where the user accepted
   reloads, the others keep their page and show the prompt again (run). The
   argument of `updateServiceWorker(reloadPage)` is ignored since 0.13.2.
4. Later: nothing happens until all tabs close; the next start runs the
   new version.
5. Lazy chunks: a page of version 1 may request a chunk that version 2's
   build no longer has. With the prompt mode the old worker still serves
   the old precache, so the old chunk is there until the switch. For a tab
   that stays open after the switch, and after a deploy without a worker
   (first visit), the topic `vite` covers the failed chunk load.

## Which update mode to choose

| Mode | Use when | Cost |
| --- | --- | --- |
| Prompt (default) | The app has forms, unsent writes or long sessions | One click for the user |
| `registerType: "autoUpdate"` | A content site with no state in the page | Every open tab reloads when the new version activates: a half-typed form is lost. The plugin sets `skipWaiting` and `clientsClaim` for `generateSW` only (`injectRegister` `"auto"` or `null`). With `injectManifest`, as in the template, the worker must call `self.skipWaiting()` and `clientsClaim()` itself; otherwise the new version waits and nobody is asked |

**The first release with the prompt has a gap.** The pages that are open now
run the old code, which has no prompt, so nobody asks the waiting worker to
take over: users get the new version only after all tabs were closed. Say this in
the report, with the way out: close every tab once.

**When the owner asks for updates without a click**, deliver that and keep the
input safe: apply the update when no form is dirty and no write is unsent
(on start, or when the tab becomes hidden), and show the prompt otherwise. Do not
answer such a request with the prompt alone.

Never call `skipWaiting()` in `install` with the prompt mode: the update
then bypasses the user.

## Removing a broken worker from the field

1. Deploy a no-op worker at the same URL. Its `install` calls
   `self.skipWaiting()`; it has no `fetch` handler, so requests go to the
   network; its `activate` may delete the caches and navigate open
   windows (`clients.matchAll({ type: "window" })`, `client.navigate`).
   vite-plugin-pwa does this with `selfDestroying: true`: it builds such a
   worker under the same name and deletes the caches. Keep the other
   options unchanged.
2. A different URL does not work: the broken worker stays active.
3. If the old URL is unknown, the server can answer every request that
   carries the `Service-Worker` request header (sent when a browser fetches
   a worker script) with the no-op script.
4. `Clear-Site-Data: "storage"` on a response unregisters the workers and
   deletes storage of the origin (Chrome 61, Firefox 63, Safari 17). Use
   it as a supplement, for example on sign-out, not as the only fix; it
   also deletes IndexedDB, so unsent writes are lost.
5. Keep the kill switch ready before it is needed: know the worker URL,
   and be able to deploy one file without the rest of the app.

## Debugging

1. Chrome DevTools, Application, Service workers: Offline, Update on
   reload, Bypass for network, Update, Push (sends a test push), Sync,
   Unregister, and stop/start. With DevTools open, Chrome does not stop
   idle workers, so a global-state bug may hide.
2. "Update on reload" installs and activates the worker on every reload,
   skipping the wait. Turn it off to test the prompt.
3. Shift and reload loads the page without the worker.
4. Application, Cache storage lists caches; a new cache may need a reload
   to appear. Application, Storage can simulate a smaller quota.
5. `chrome://serviceworker-internals` lists all registrations.
6. Safari 26 and later: Develop, Inspect Apps and Devices inspects the
   workers of Home Screen apps. Firefox: `about:debugging`.

## Mistakes agents make

1. Turning on `devOptions.enabled` and then debugging stale code in the
   dev server. Test the worker in `vite build` plus `vite preview`.
2. A `fetch` handler that calls `respondWith` for every request, API
   writes included. Route only what has a rule; let the rest pass.
3. Caching `sw.js` itself in the precache or behind a CDN rule with a
   long `max-age` and `immutable`.
4. Changing the worker's file name to force an update.
5. `self.skipWaiting()` plus `clients.claim()` "to make updates fast" in
   an app with forms.
