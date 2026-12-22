# Progressive web apps: overview and workflow

Read this file first for any work that makes a web app installable, makes
it work offline, sends it push messages or uses a device capability. It
gives the rules that always hold and says which other file a task needs.

Versions checked on 2026-12-21: vite-plugin-pwa 2.0.0, Workbox 7.4.1,
web-push 4.0.0, idb 8.0.4, fake-indexeddb 6.2.9, Vite 8.4.5, Vitest
5.1.2, Playwright 1.66.1, React 19.3.1, Hono 5.0.5 (on 2026-12-22), Zod 4.6.7, TypeScript
7.1.2, Bun 1.5.0, Node 26.15.1, Lighthouse 13.9.1. Browser support comes from MDN browser-compat-data 8.1.14 (built
2026-12-17), read by a program, against the releases current that day:
Chrome and Edge 159, Firefox 162, Safari and Safari on iOS 27.3, Samsung
Internet 31. Support changes every month: a version number below is a
fact of that date, not a promise.

## Contents

- When this topic applies
- Rules that always apply
- The workflow
- Vocabulary
- Which file to read
- Tools of this topic
- Limits to state honestly

## When this topic applies

1. The project has a web app manifest, a service worker, `vite-plugin-pwa`
   or `workbox-*` in its dependencies, or code that calls
   `navigator.serviceWorker`, `PushManager`, `Notification`, `caches` or
   `indexedDB`.
2. The task asks for installation, offline use, background sending of
   data, push notifications, an app badge, sharing, file handling or any
   device API: camera, location, sensors, Bluetooth, USB, NFC, serial,
   passkeys, payments.

The build tool is the topic `vite`, components the topics `react` and
`shadcn-base-ui`, the push server the topic `hono`, schemas the topic
`zod`, the tests of the front end the topic `vitest` (unit tests in Node,
components in Chromium), and the tests of the push server, a package of
its own in `server/`, the topic `bun`. This folder covers the web platform
side and the PWA tooling.

## Rules that always apply

1. **Feature-detect every capability and ship a fallback.** No API in
   this folder works in every engine: Background Sync and the install
   event are Chromium only, push on iOS needs a Home Screen app, Web
   Bluetooth, USB and NFC never reached Safari or Firefox. Test
   `"sync" in registration`, never the user agent string. The failure is
   a button that does nothing on half the devices.
2. **A new version never takes over an open tab by itself.** The new
   service worker waits; the page shows an update prompt; the switch
   happens when the user accepts. `skipWaiting()` on install mixes old
   pages with new files and breaks lazy chunks. See
   [service-worker.md](service-worker.md).
3. **Never put per-user responses in Cache Storage.** The Cache API keys
   by URL; the next person on the device gets the previous person's data.
   API calls go to the network; offline data lives in IndexedDB, cleared
   at sign-out. See [caching.md](caching.md). Writes that wait carry their
   owner and are sent under no other session
   ([offline-data.md](offline-data.md), "Whose write it is").
4. **A write is stored before it is sent, and the user sees what is not
   sent.** Queue writes in an outbox with an idempotency key, send them in
   order, and say "saved on this device, not sent yet" when that is the
   truth. See [offline-data.md](offline-data.md).
5. **Ask for a permission in context, from a user gesture.** Never on
   page load. Firefox and Safari refuse the notification prompt without a
   gesture; a refused prompt is usually final. See
   [push-notifications.md](push-notifications.md) and
   [capabilities.md](capabilities.md).
6. **The service worker is TypeScript in its own program.** One tsconfig
   for the page (`dom`), one for the worker (`webworker`); the two libs
   cannot share a program. See [vite-setup.md](vite-setup.md).
7. **The manifest `id` and the service worker URL never change.** A new
   `id` is a second app on every device; a new worker URL leaves the old
   worker running. See [manifest.md](manifest.md).
8. **Check offline behaviour in a production build, in a real browser.**
   The dev server does not run the worker by default, and unit tests do
   not have one. See [testing-and-quality.md](testing-and-quality.md).

## The workflow

Copy this list into the working notes.

```
- [ ] 1. Decide what must work offline and what must not (API writes, auth, payments)
- [ ] 2. Copy templates/pwa/ (manifest, worker, tsconfigs, update flow, outbox) where they are missing
- [ ] 3. Fill manifest.ts; until the real art exists: bun <skill>/scripts/pwa/placeholder-images.ts --manifest src/pwa/manifest.ts --out public --write
- [ ] 4. bun run typecheck (four programs), bun run test (Vitest); in server/: bun run typecheck, bun run test (bun test)
- [ ] 5. vite build; bun <skill>/scripts/pwa/manifest-audit.ts --dist dist
- [ ] 6. bun <skill>/scripts/pwa/precache-audit.ts --dist dist
- [ ] 7. vite preview in a real browser: install, reload offline, deep link offline, ship a second build and see the update prompt
- [ ] 8. Each capability: detection, permission in context, fallback, checked on the engines that matter
- [ ] 9. Report versions, commands and results, and what was checked only by reading
```

## Vocabulary

- **Service worker**, **worker**: the script registered with
  `navigator.serviceWorker.register`, controlling pages in its scope.
- **Scope**: the URL prefix whose pages a worker controls; also the
  manifest member that says which URLs belong to the installed app.
- **Controlled page**: a page whose requests go through a worker.
- **Waiting worker**: a new version installed while the old one still
  controls pages.
- **Precache**: the files listed at build time and stored on install.
- **Runtime cache**: responses stored while the app runs.
- **App shell**: the precached `index.html` and its assets that start the
  app without a network.
- **Outbox**: the IndexedDB store of writes not yet confirmed by the server.
- **Installed app**: an app started from the Home Screen, dock, start menu
  or app list, running in its own window (`display-mode` not `browser`).
- **Push subscription**: the endpoint and keys a browser gives for push.

## Which file to read

| Read | When |
| --- | --- |
| [manifest.md](manifest.md) | Writing or changing the manifest: id, scope, start_url, display, icons, screenshots, shortcuts, share target, file and protocol handlers, launch handler |
| [installation.md](installation.md) | What makes an app installable on each platform, the install prompt, an install button that does not nag, detecting the installed app |
| [service-worker.md](service-worker.md) | Lifecycle, registration, scope, updates and the waiting worker, removing a broken worker, debugging |
| [caching.md](caching.md) | Precache against runtime cache, strategies per request type, navigation fallback, versions and cleanup, quota and persistence, what must never be cached |
| [offline-data.md](offline-data.md) | IndexedDB with `idb`, the outbox, Background Sync and its fallback, conflicts, telling the user what is saved |
| [push-notifications.md](push-notifications.md) | Push subscriptions, VAPID, web-push on Bun with Hono, notifications, badging, Declarative Web Push |
| [capabilities.md](capabilities.md) | Share and share target, file handling and file system access, clipboard, wake lock, periodic sync, window controls overlay, view transitions, protocol handlers |
| [device-apis.md](device-apis.md) | Geolocation, camera and microphone, sensors, vibration, contacts, payments, WebAuthn and passkeys, Bluetooth, USB, NFC, serial |
| [platforms.md](platforms.md) | What iOS, Safari, Firefox and Chromium each do differently, storage eviction, Permissions-Policy |
| [vite-setup.md](vite-setup.md) | vite-plugin-pwa 2.0 with a TypeScript worker, the four tsconfig programs, dev mode, the React prompts, the push server package |
| [testing-and-quality.md](testing-and-quality.md) | What unit and component tests can prove and what needs a real browser, DevTools, Lighthouse 13, security, accessibility of the prompts |

## Tools of this topic

Templates (copy, then edit the block marked `SUBJECT`). Together they are
one app of two packages: the front end at the root and the push server in
`server/`. With the packages of [vite-setup.md](vite-setup.md), the
tsconfig of the tests from `templates/vite/tsconfig.test.json`, the
Vitest files of the topic `vitest` (`templates/vitest/vitest.config.ts`,
`templates/vitest/package-scripts.json`) and the scripts of
`templates/vite/package-scripts.json`, the front end passes
`bun run typecheck`, `bun run test` (49 tests, 3 of them in Chromium) and
`bun run build` as copied, and `scripts/pwa/manifest-audit.ts` once
step 3 of the workflow has made the images the manifest names (no
template ships them); the
server passes `bun run typecheck` and `bun test` (5 tests). The header of
each file names the path it goes to (`src/pwa/` unless it says otherwise).

| Template | For |
| --- | --- |
| `templates/pwa/vite.config.ts` | Vite with vite-plugin-pwa: `injectManifest`, a TypeScript worker, prompt updates, precache globs without duplicates |
| `templates/pwa/tsconfig.json`, `templates/pwa/tsconfig.app.json`, `templates/pwa/tsconfig.sw.json`, `templates/pwa/tsconfig.node.json` | The programs of the front end: page, worker, configs; the tests use `templates/vite/tsconfig.test.json` |
| `templates/pwa/pwa-dom.d.ts`, `templates/pwa/sw-env.d.ts` | Types the TypeScript 7.1.2 libs lack: `beforeinstallprompt`, Background Sync |
| `templates/pwa/index.html`, `templates/pwa/main.tsx` | The HTML entry with the head tags iOS reads, and the entry script that wires the stores |
| `templates/pwa/manifest.ts`, `templates/pwa/manifest.test.ts` | The manifest as a typed object, and its scope and icon rules as tests |
| `templates/pwa/sw.ts` | The service worker: precache, app shell, bounded image cache, update on request, push, notification click, sync |
| `templates/pwa/sw-routes.ts`, `templates/pwa/sw-routes.test.ts` | Which request gets which caching rule, as a pure function |
| `templates/pwa/sw-update.ts`, `templates/pwa/sw-update.test.ts` | Registration and the update flow as a store, with periodic checks |
| `templates/pwa/outbox.ts`, `templates/pwa/outbox.test.ts` | The IndexedDB outbox: owners, order, idempotency keys, retry and conflict rules, Web Lock |
| `templates/pwa/outbox-session.ts` | Who is signed in, asked by the page and the worker before they send; the line to change in an application without sign-in |
| `templates/pwa/connectivity.ts`, `templates/pwa/connectivity.test.ts` | Saving through the outbox, Background Sync with its fallback, the state the indicator shows |
| `templates/pwa/UpdatePrompt.tsx`, `templates/pwa/OfflineIndicator.tsx`, `templates/pwa/prompts.browser.test.tsx`, `templates/pwa/pwa-prompts.module.css` | The update prompt and the offline indicator in React with a CSS Module, tested in Chromium |
| `templates/pwa/connectivity-text.ts` | The words of the offline indicator, apart from the component file so that it exports components only |
| `templates/pwa/pwa-fakes.ts` | Typed fakes of the browser objects the templates take (install event, push manager, registration, sync), for the unit tests; place it at `src/test/pwa-fakes.ts` |
| `templates/pwa/install-prompt.ts`, `templates/pwa/install-prompt.test.ts` | Offering installation once, remembering a dismissal |
| `templates/pwa/push-message.ts`, `templates/pwa/push-message.test.ts` | The push payload shared by server and worker; never throws |
| `templates/pwa/push-subscription.ts`, `templates/pwa/push-subscription.test.ts` | Subscribing from a gesture, re-sending the subscription on every start |
| `templates/pwa/push-server.ts`, `templates/pwa/push-server.test.ts` | Hono routes and sending with web-push on Bun, in the package `server/`; the test (`bun test`) decrypts the message as a browser would |

Scripts (run with `bun <skill>/scripts/pwa/<name>.ts`; each prints its
usage with `--help`; none changes anything without a flag that says so):

| Script | Does | Exit codes |
| --- | --- | --- |
| `scripts/pwa/manifest-audit.ts` | Finds the manifest through `index.html` like a browser, checks the install members, `id`, `scope` and `start_url`, that every URL the manifest opens is in scope, and reads the real pixel size of every icon and screenshot from its file header | 0 no error, 1 errors (or any finding with `--strict`), 2 input error |
| `scripts/pwa/placeholder-images.ts` | Lists the PNG icons and screenshots the manifest names that do not exist under `public/`; with `--write` creates them as one-colour placeholders of the stated sizes, never over an existing file. Replace them with the real art before a release | 0 nothing missing, 1 missing files (without `--write`), 2 input error |
| `scripts/pwa/precache-audit.ts` | Reads the precache list injected into the built worker and checks it against the build: missing files, duplicates, source maps, unhashed files without a revision, no HTML shell, a hashed worker name, total size | 0 no error, 1 errors (or any finding with `--strict`), 2 input error |

Asset: `assets/pwa/manifest-rules.json` holds the display modes, icon
purposes, required icon sizes and the screenshot limits that
`manifest-audit.ts` reads.

## Limits to state honestly

1. Browser behaviour was run in headless Chromium only (registration,
   offline start, the update prompt). Safari, Firefox and installation
   itself were not run; those facts come from the vendors' documents and
   MDN's compatibility data, read on 2026-12-21.
2. Push was run up to a local fake push service that decrypts the
   message. No message went through a real push service.
3. The device APIs in [device-apis.md](device-apis.md) and
   [capabilities.md](capabilities.md) were read, not run: they need
   hardware or a user's permission.
4. The audits read files. They cannot see headers a server sends, nor a
   manifest built at run time.
