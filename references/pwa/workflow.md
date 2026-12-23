# PWA: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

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

## The workflow

Copy this list into the working notes.

```
- [ ] 1. Decide what must work offline and what must not (API writes, auth, payments)
- [ ] 2. Copy templates/pwa/ (manifest, worker, tsconfigs, update flow, outbox) where they are missing
- [ ] 3. Fill manifest.ts; until the real art exists: mkdir -p public && bun <skill>/scripts/pwa/placeholder-images.ts --manifest src/pwa/manifest.ts --out public --write
- [ ] 4. bun run typecheck (four programs), bun run test (Vitest); in server/: bun run typecheck, bun run test (bun test)
- [ ] 5. bun run build; bun <skill>/scripts/pwa/manifest-audit.ts --dist dist
- [ ] 6. bun <skill>/scripts/pwa/precache-audit.ts --dist dist
- [ ] 7. bun run preview in a real browser: install, reload offline, deep link offline, ship a second build and see the update prompt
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
