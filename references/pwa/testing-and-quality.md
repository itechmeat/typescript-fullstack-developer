# Testing and quality

Read this when deciding how to prove that a PWA works, when reviewing one,
or before a release. Run on 2026-12-21: the template tests of the front
end under Vitest 5.1.2 (Node 26.15.1, and Chromium through Playwright 1.66.1
for the components), those of the push server under Bun 1.5.0, the build
audits, and registration, offline start and the update prompt in headless
Chromium against `vite preview`. Lighthouse 13.9.1 read from
its installed package; DevTools, Playwright and Vitest facts read in their
documentation the same day.

## Contents

- What proves what
- Unit and component tests
- The build checks
- What needs a real browser
- Lighthouse and the installability checks
- Security
- Accessibility of the prompts
- Release checklist

## What proves what

| Statement | Evidence | Where |
| --- | --- | --- |
| A request gets the right caching rule | Example pairs per rule | `bun run test` (Vitest) on `sw-routes.ts` |
| The outbox keeps order, keys, owners and data under every kind of answer | Tests against fake-indexeddb with a fake `send` | `bun run test` |
| The update flow asks before it switches | Tests of the store with a fake `registerSW` | `bun run test` |
| The prompts are announced and their buttons work | Component tests in Chromium | `bun run test` on `prompts.browser.test.tsx` |
| A push message is encrypted so a browser can read it | Decrypting it in the test (RFC 8291) | `bun test` in `server/` on `push-server.ts` |
| The worker, the page, the tests and the server type-check | Four programs and the server package | `bun run typecheck` at the root and in `server/` |
| Every precached file exists, none twice, no maps | The injected list against `dist` | `precache-audit.ts` |
| The manifest is installable and its images have the stated sizes | The built manifest and the file headers | `manifest-audit.ts` |
| The app starts offline, a deep link works offline, the update prompt appears and switches versions | A real browser | Manual run or Playwright, see below |
| Installation, push delivery, iOS behaviour | Real devices | Manual, per release |

Laws (fast-check) fit here where a statement says "for every": the
outbox order for any sequence of answers, the route classifier for any
path. The topic `formal-verification` covers them.

## Unit and component tests

The front end tests with Vitest and the push server with `bun test`, each
in its own package (vite-setup.md, "The push server, a package on Bun").

1. Keep worker logic out of the worker file: pure modules for routes and
   payloads, the outbox over IndexedDB, stores that take their
   environment as a parameter. All the templates do; the 49 tests of the
   front end run in about 0.7 s, the 5 of the server in about 50 ms.
2. `import "fake-indexeddb/auto"` puts an in-memory IndexedDB on the
   global; one database name per test, deleted afterwards.
3. Fake the browser at the edge of a module, not inside it: a
   `registerSW` that records its options, an environment with `isOnline`
   and `onChange`, a `send` that returns `new Response(null, { status })`.
4. React components run in Vitest browser mode in Chromium
   (`prompts.browser.test.tsx`): found by role and name, clicked like a
   user (`references/vitest/browser-mode.md`). How a screen reader speaks
   the change is checked by hand.
5. A test that needs a held lock sets a fake with
   `Object.defineProperty(navigator, "locks", ...)` and removes it after.
   Node 26.15.1 has Web Locks, so the other outbox tests take the real lock
   path.

## The build checks

```bash
bun run build
bun <skill>/scripts/pwa/manifest-audit.ts --dist dist
bun <skill>/scripts/pwa/precache-audit.ts --dist dist
```

Both audits exit 1 on an error. They found two real defects while the
templates were written: four files precached twice, and (in the audit
itself) a manifest link inside an HTML comment taken for the real one.

## What needs a real browser

A service worker, Cache Storage, the update lifecycle, push and
installation exist only in a browser.

1. **Vitest browser mode** (topic `vitest`) runs component tests in real
   Chromium, Firefox and WebKit through Playwright. Its documentation does
   not cover registering a service worker; keep worker behaviour out of
   component tests.
2. **Playwright** sees workers in Chromium only:
   `context.serviceWorkers()`, `context.waitForEvent("serviceworker")`
   (fires before the worker controls the page; wait for control before
   asserting), `request.serviceWorker()` for the worker's own requests.
   `context.setOffline(true)` emulates offline. `context.route()` does not
   see requests the worker answers, and routing disables the HTTP cache;
   use `serviceWorkers: "block"` in tests that mock the network, and
   leave workers on in the offline tests.
3. The offline test, as run for the templates: build, start
   `vite preview`, load `/`, load it again (now controlled), stop the
   server or go offline, load a deep link: the page renders from the
   shell; load an `/api/` URL: it fails instead of returning the shell.
4. The update test: build version 1, load and reload; build version 2
   with a visible change, restart preview, load: the prompt appears and
   the page still shows version 1; click Reload: version 2 controls the
   page.
5. iOS and Safari: test on a device or the simulator, installed to the
   Home Screen, for push, badging, storage and the install instructions.
   Safari 26: Develop, Inspect Apps and Devices reaches the Home Screen
   app's worker.

## Lighthouse and the installability checks

1. Lighthouse 13.9.1 (the newest release) has the categories
   performance, accessibility, best-practices, seo and agentic-browsing.
   The PWA category is gone and no installability or manifest audit is
   left; its documentation calls PWA testing in Lighthouse deprecated.
   Use Lighthouse for performance and accessibility of the shell, not
   for PWA checks.
2. Installability: Chrome DevTools, Application, Manifest shows an
   "Installability" section with the reasons an app cannot be installed,
   the computed app id, and the icons with a safe-area preview for
   maskable icons. Keep the Console open while triggering an install.
3. DevTools cannot simulate a mobile install; use remote debugging on a
   device.
4. `manifest-audit.ts` covers what can be read from the build, in CI.

## Security

1. HTTPS everywhere, HSTS on the server; workers, push, and most
   capabilities require a secure context (`localhost` counts).
2. Scope: serve the worker from the app's base path; do not widen it
   with `Service-Worker-Allowed` to cover paths of other apps on the
   same origin. A worker controls every request of pages in its scope,
   cross-origin ones included.
3. Never cache per-user responses in Cache Storage; clear the user's
   IndexedDB, caches and push subscription at sign-out (see
   [caching.md](caching.md)).
4. The worker treats push payloads, shared data, launched files and
   protocol URLs as untrusted input: parse them, and open only the app's
   own paths.
5. A Content Security Policy must allow the worker script (`worker-src
   'self'`) and the manifest (`manifest-src 'self'`).
6. Permissions in context, from gestures; a Permissions-Policy header
   that allows only what the app uses (see [platforms.md](platforms.md)).
7. Push endpoints are capability URLs: never log them; validate them
   before the server calls them (`push-server.ts` refuses non-https,
   IP literals and `localhost`).

## Accessibility of the prompts

1. Update and offline messages are polite live regions (`<output>`, role `status`)
   that exist before they change, so screen readers announce the change.
   The template renders the empty region on start.
2. No focus theft: a prompt that appears while the user types must not
   move focus. Not a modal, no timer that hides it.
3. Buttons say what happens: "Reload", "Later", "Install app",
   "Turn on notifications for replies". Each is a real `<button>`,
   keyboard reachable, with a visible focus ring and at least 44 pixels
   high (the template uses 2.75rem).
4. Status in words, never only colour or an icon; motion only under
   `prefers-reduced-motion: no-preference`.
5. Install instructions for Safari are text with the menu names, not an
   image.

## Release checklist

```
- [ ] bun run typecheck, bun run test, bun run build green; bun run typecheck and bun run test in server/
- [ ] manifest-audit and precache-audit: 0 errors
- [ ] Offline start and a deep link offline, in a browser, from the production build
- [ ] Update from the previous release shows the prompt and switches on Reload
- [ ] The worker file name and the manifest id are unchanged from the last release
- [ ] Kill switch ready: the worker URL is known and a no-op worker can be deployed alone
- [ ] Push sent to a test device on each engine that matters
- [ ] iOS Home Screen app checked by hand
```
