# Platform differences that decide designs

Read this when a design depends on a PWA feature, before promising it
for a platform. Facts read on 2026-12-21 in WebKit blog posts (Safari
16.4 to 27.3), the WebKit tracking-prevention page, Apple support pages,
MDN (storage quotas, Permissions-Policy, Firefox release notes 143 to
162), the Chrome blog and Microsoft Edge documentation; support numbers
from MDN browser-compat-data 8.1.14.

## Contents

- iOS and iPadOS
- Safari on macOS
- Firefox
- Chromium: Chrome, Edge, Samsung Internet
- Storage eviction per engine
- Permissions-Policy
- A design checklist

## iOS and iPadOS

Every browser on iOS uses WebKit, so these limits hold in Chrome and
Edge on an iPhone too. In the EU, Apple allows other engines on iOS
17.4 and later under an entitlement; MDN notes such browsers may apply
their own storage rules. Design for WebKit.

1. **Installation**: Share, "Add to Home Screen". Since iOS 26 every site
   added opens as a web app by default ("Open as Web App"), manifest or
   not, and no service worker is needed. No install event exists; show
   instructions (see [installation.md](installation.md)).
2. **Only in Home Screen apps**: push (16.4), `Notification`, badging
   (16.4, shown when notification permission is granted), Declarative Web
   Push (18.4). In a Safari tab `PushManager` is missing.
3. **Not available**: Background Sync, Periodic Background Sync,
   `beforeinstallprompt`, share target, file handling, protocol handlers,
   shortcuts, `launch_handler`, `display_override`, Window Controls
   Overlay, Contact Picker (flag only), Generic Sensor classes,
   Bluetooth, USB, NFC, serial, HID, vibration.
4. **Different**: device orientation and motion need
   `requestPermission()` from a gesture; Screen Wake Lock works in Home
   Screen apps only from 18.4; the File System Access pickers are absent
   (the origin private file system is there); `pushsubscriptionchange`
   never fires.
5. **Manifest**: Safari reads `name`, `short_name`, `start_url`, `scope`,
   `display` (`standalone`, `browser`), `id` (16.4), `icons` (15.4, only
   without an apple-touch-icon and only purpose `any`), `theme_color`.
   Keep `<link rel="apple-touch-icon">` and `<meta name="theme-color">`
   in the HTML.
6. **Storage**: a Home Screen app keeps its own storage, separate from
   Safari's, and is exempt from the 7-day deletion of script-written
   storage. A site used in a Safari tab loses IndexedDB, Cache Storage
   and its worker after 7 days without a visit. Tell iOS users who rely
   on offline data to add the app to the Home Screen.
7. **Viewport**: `viewport-fit=cover` in the viewport meta (Safari on
   iOS 11, Chrome Android 135) with padding from `env(safe-area-inset-*)`
   (all engines) keeps content clear of the notch and the home indicator
   in a standalone window.

## Safari on macOS

1. Install: File, "Add to Dock" (macOS Sonoma 14 and later). A Dock app
   is always a web app, with its own window and its own cookies and
   storage, separate from Safari.
2. Push since Safari 16 (macOS Ventura), in tabs too; badging for Dock
   apps (Safari 17); shortcuts in the Dock menu (17.4); Declarative Web
   Push (18.5).
3. Not available: Background Sync, the install event, share target, file
   and protocol handling, File System Access pickers, hardware APIs.

## Firefox

1. Firefox 143 and later on Windows can pin a site to the taskbar as a
   web app (not in Microsoft Store builds). No `beforeinstallprompt` and
   no manifest-driven install on other systems in the sources read.
2. Push since 44, with a gesture required for the prompt; Declarative
   Web Push and `window.pushManager` since 162; module service workers
   since 147; cross-document view transitions since 162; Web Serial on
   desktop since 151 behind a site-permission add-on.
3. Not available: Background Sync, Periodic Background Sync, badging,
   share target, File System Access pickers, Bluetooth, USB, NFC.
4. `persist()` shows a prompt in Firefox; the other engines decide
   silently.

## Chromium: Chrome, Edge, Samsung Internet

1. The widest support: install event, share target, file and protocol
   handlers, launch handler, Window Controls Overlay, Background Sync,
   Periodic Background Sync, badging (desktop), hardware APIs.
2. Many of these are marked experimental in MDN's data and exist only in
   Chromium: every one needs detection and a fallback.
3. Chrome on Android: notifications only from the worker registration;
   a non-blocking notification prompt since Chrome 155; badging not
   supported.
4. Edge adds Microsoft Store distribution and start-at-login for
   installed apps.

## Storage eviction per engine

1. Chromium: up to 60 percent of the disk per origin; eviction of least
   recently used origins when browser data reaches 80 percent.
2. Firefox: best effort up to 10 percent of the disk or 10 GiB per site;
   persistent up to 50 percent.
3. Safari 17 and later: about 60 percent of the disk in a browser, 15
   percent in apps that embed a web view; plus the 7-day rule above for
   Safari tabs.
4. Eviction removes everything of the origin at once. Call
   `navigator.storage.persist()` after the user saves offline work, and
   check `persisted()`; the app must still work when it is refused.
5. Details and the quota error in [caching.md](caching.md).

## Permissions-Policy

1. The `Permissions-Policy` header (Chromium 85; Firefox and Safari do
   not implement the header, but support the iframe `allow` attribute:
   Firefox 74, Safari 11.1) switches features off for the page and its
   frames:
   `Permissions-Policy: camera=(), microphone=(), geolocation=(self)`.
2. Send it from the server for every page, allowing only what the app
   uses. The failure it prevents: an injected or embedded script using
   the camera or location under the app's name.
3. An embedded frame needs both the header allowing it and its own
   `allow="geolocation"` attribute.
4. Directive names used in this topic: `camera`, `microphone`,
   `geolocation`, `clipboard-read`, `clipboard-write`, `web-share`,
   `screen-wake-lock`, `payment`, `publickey-credentials-create`,
   `publickey-credentials-get`, `accelerometer`, `gyroscope`,
   `magnetometer`, `bluetooth`, `usb`, `serial`, `hid`, `idle-detection`.
   Most default to `self`; MDN lists the default of each on its page.
5. A blocked feature makes `permissions.query` answer `denied` and the
   API fail without a prompt. Check the header first when a capability
   "suddenly" stops working.
6. On a Hono server: `secureHeaders({ permissionsPolicy: { camera: [],
   microphone: [], geolocation: ["self"] } })` sends exactly the header
   above (run with Hono 5.0.5). The topic `hono` covers the middleware.

## A design checklist

1. Which platforms must the feature work on? If iOS is one, check the
   lists above before promising push, background sending or any device
   API.
2. What does the user see where the API is missing? Write the fallback
   before the feature.
3. Does offline data on iOS depend on the Home Screen app? Then the app
   must explain installation where it matters.
4. Is the feature Chromium only? Then it is an enhancement, not a
   requirement.
