# Installation

Read this when an app must be installable, when adding an install button,
or when code must know whether it runs installed. The template is
`templates/pwa/install-prompt.ts`. Facts read on 2026-12-21 (web.dev
install criteria, the Chrome blog on the install criteria, MDN, WebKit
blog posts for Safari 17, 26 and 27.3, Apple support, Firefox 143 release
notes, Microsoft Edge documentation) unless marked as run.

## Contents

- What each platform needs
- The install prompt in Chromium
- Offering installation without nagging
- Platforms without an install event
- Detecting the installed app
- Mistakes agents make

## What each platform needs

| Platform | How the user installs | What the site needs |
| --- | --- | --- |
| Chrome, Edge desktop | Install icon in the address bar, or the menu | HTTPS (or localhost), a manifest with `name` or `short_name`, 192 and 512 pixel icons, `start_url`, `display` of `fullscreen`, `standalone` or `minimal-ui`, no `prefer_related_applications: true`; for the install prompt also a worker with a real `fetch` handler, and some user engagement |
| Chrome Android | Mini-infobar or the menu, "Install app" | Same as desktop |
| Safari on iOS and iPadOS 26 and later | Share, "Add to Home Screen"; "Open as Web App" is on by default | Nothing: every site added opens as a web app |
| Safari on macOS Sonoma and later | File, "Add to Dock", or the Share button | Nothing: a Dock app is always a web app |
| Firefox on Windows, 143 and later | Pin the site to the taskbar as a web app | Not documented beyond that; not on Microsoft Store builds |
| Firefox on macOS, Linux, Android | Not covered by the sources read | Treat as not installable |

Notes on the table:

1. Chrome's engagement rule: the user clicked or tapped the page once and
   viewed it for 30 seconds, at any time. The prompt never fires on a
   first glance; do not test installation by opening the page and
   waiting for it.
2. The service worker rule is in flux. Chrome dropped the worker
   requirement for installing from the menu (Chrome 108 on Android, 112
   on desktop) and ignores an empty `fetch` handler, but the
   automatic install prompt still needs a `fetch` handler. The template's
   worker has real routes, which settles it.
3. HTTPS: `localhost`, `127.0.0.1` and `*.localhost` count as secure, so
   `vite preview` on localhost is enough for testing.
4. Chrome and Edge on iOS and iPadOS do not offer installation, so
   `beforeinstallprompt` never fires there.
5. Edge on Windows adds Start menu, taskbar and "Pin to Start", lists the
   app under `edge://apps`, and can start it at login.

## The install prompt in Chromium

Run in order:

1. `beforeinstallprompt` fires on `window` when the page meets the
   criteria. It does not fire when the app is installed already.
2. Call `event.preventDefault()` to hold back the mini-infobar on Android,
   and keep the event.
3. Show the app's own install control.
4. On a click, call `event.prompt()`, then await `event.userChoice`
   (`{ outcome: "accepted" | "dismissed", platform }`). `prompt()` works
   once per event; drop the event afterwards.
5. `appinstalled` fires on `window` after any install, also one made from
   the browser menu. Hide the control then.

`BeforeInstallPromptEvent` is not in TypeScript 7.1.2's `dom` lib, nor in
any standard: it lives in a WICG incubation. `templates/pwa/pwa-dom.d.ts`
declares it and adds it to `WindowEventMap`.

Chrome 158 also has `navigator.install()` and an `<install>` element
(Web Install API, MDN data marks them experimental; Chromium only). Do
not build on them yet; detect them if used.

## Offering installation without nagging

1. Never prompt on the first visit or over content. Offer installation
   where it helps: after a task the user finished, in a settings page, or
   in the account menu.
2. Show the control only when the browser can install
   (`beforeinstallprompt` arrived) or when manual steps exist
   (no install event, not running installed).
3. Remember a dismissal and keep the offer away for weeks (the template
   uses 30 days and `localStorage`). A dismissed browser prompt also
   comes back only when the event fires again.
4. The control is a real button with a visible label ("Install app"),
   reachable by keyboard; instructions for Safari are text, not an image.
5. Do not ask for notifications in the same moment. One request at a time.

## Platforms without an install event

1. Safari and Firefox never fire `beforeinstallprompt`. Show short
   instructions instead: "Share, then Add to Home Screen" on iPhone and
   iPad, "File, Add to Dock" in Safari on Mac.
2. Detect the case by the missing interface
   (`"BeforeInstallPromptEvent" in window` is false) and not running
   installed. Do not parse the user agent.
3. On iOS and iPadOS, push, badging and some other APIs exist only in the
   Home Screen app. The install instructions are also how a user gets
   them: link them from the place that needs the capability.

## Detecting the installed app

1. `matchMedia("(display-mode: standalone)").matches`, also
   `window-controls-overlay`, `fullscreen` and `minimal-ui` when the
   manifest asks for them. Listen for `change` on the media query list:
   the mode can change while the page runs.
2. `navigator.standalone === true` on WebKit (enabled on all Apple
   platforms in WebKit's source) for a Home Screen app.
3. `@media (display-mode: browser)` in CSS shows install instructions only
   in a browser tab.
4. Do not use `getInstalledRelatedApps()`: Chromium only, and on desktop
   it resolves to an empty list for web apps.

## Mistakes agents make

1. Calling `prompt()` on page load or from a timer: it needs a user
   gesture and the browser refuses.
2. Keeping the deferred event after `prompt()` and calling it again.
3. Hiding the install control forever after one dismissal of the
   browser dialog, or the opposite: showing it on every visit.
4. Changing `start_url` or adding `id` with another value after launch
   and creating a second app (see [manifest.md](manifest.md)).
5. Testing installability in the dev server. Build and use `vite preview`.
