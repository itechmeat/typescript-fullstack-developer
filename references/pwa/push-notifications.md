# Push, notifications and badging

Read this when the app sends push messages, shows notifications or sets
an app badge. Templates: `templates/pwa/push-subscription.ts` (client),
`templates/pwa/push-message.ts` (payload), `templates/pwa/push-server.ts`
(Hono on Bun) and the handlers in `templates/pwa/sw.ts`. web-push 4.0.0
was run under Bun 1.5.0 against a local fake push service that decrypts
each message; browser facts read on 2026-12-21 in MDN, web.dev, the
WebKit blog, the Chrome blog, RFC 8030, 8291 and 8292, and MDN
browser-compat-data 8.1.14.

## Contents

- When to use push
- Support
- The subscription flow
- The server: VAPID and web-push on Bun
- The worker: push and notificationclick
- Declarative Web Push
- Badging
- Permission rules that cost the site
- Mistakes agents make

## When to use push

Push is for something the user asked to hear about while the app is
closed: a reply, a reminder they set, a status they follow. Not for
marketing, not for "come back". Chrome revokes the notification
permission of sites flagged as abusive and, since an announcement in
October 2025, of sites the user has not visited recently; a site that
pushes noise loses the channel.

## Support

| Engine | Push | Notes |
| --- | --- | --- |
| Chrome, Edge | Chrome 42 | `userVisibleOnly: true` required; Chrome 155 on Android shows a non-blocking prompt that may resolve `default` on timeout |
| Firefox | 44 | The prompt needs a user gesture (since 72) |
| Safari on macOS | 16 (macOS Ventura and later) | Gesture required |
| Safari on iOS and iPadOS | 16.4, Home Screen apps only | In a Safari tab `PushManager` and `Notification` do not exist; the request must come from a user action |

`pushsubscriptionchange` fires in Chrome 138, Safari 16 on macOS, partly
in Firefox, and never on iOS. Treat subscriptions as able to vanish
silently.

## The subscription flow

`push-subscription.ts` does this:

1. Detect: `serviceWorker` in `navigator`, `PushManager` and
   `Notification` in `window`. Missing on Apple WebKit (iOS Safari tab):
   show "Add to Home Screen first" instead of a dead button.
2. A control that says what the notifications are for. On its click:
   `Notification.requestPermission()`; `granted` goes on, `denied` is
   final until the user changes it in settings, `default` means the
   prompt was closed.
3. `registration.pushManager.subscribe({ userVisibleOnly: true,
   applicationServerKey })`. The key is the VAPID public key decoded from
   base64url to bytes (65 bytes, starting with 4: an uncompressed P-256
   point); `urlBase64ToBytes` does it. Reuse an existing subscription
   from `getSubscription()`, unless it was made with another key: after a new
   key pair the push service refuses messages to the old one.
4. Send `subscription.toJSON()` (`endpoint`, `expirationTime`,
   `keys.p256dh`, `keys.auth`) to the server.
5. On every start, `syncPushSubscription` sends the current subscription
   again: subscriptions expire or change, and iOS never tells the worker.
6. Turning off: tell the server first, then `subscription.unsubscribe()`.

The endpoint is a capability URL: whoever has it can send to the device.
Store it per user, never log it, delete it at sign-out.

## The server: VAPID and web-push on Bun

1. Generate keys once: `bunx web-push generate-vapid-keys --json` (run:
   prints `publicKey` and `privateKey`). The private key goes to the
   server's environment, the public key to the client. The web-push 4.0.0
   CLI does not accept `--help`.
2. web-push 4.0.0 is ESM with named exports only:
   `import { generateRequestDetails, generateVAPIDKeys } from "web-push"`.
   There is no default export, so `import webpush from "web-push"` fails.
   It ships no types; `@types/web-push` 3.6.4 is written for 3.x and works
   for the named functions with two adjustments the template makes: pass
   `{ endpoint, keys }` (the optional `expirationTime` is refused under
   `exactOptionalPropertyTypes`), and copy the body into a `Uint8Array`
   for `fetch` (in a program with the `dom` lib TypeScript 7 refuses
   `Buffer<ArrayBufferLike>` as a body; with Bun types alone it does not).
3. `generateRequestDetails(subscription, payload, { vapidDetails, TTL,
   urgency, topic })` does the crypto and returns `{ method, headers,
   body, endpoint }`; the template sends it with `fetch`.
   `sendNotification` sends with `node:https` and cannot be pointed at a
   plain-HTTP fake service in a test. Run: the request carries
   `Content-Encoding: aes128gcm`, `Authorization: vapid t=<JWT>, k=<public
   key>`, `TTL`, `Urgency` and `Topic`, and the fake service decrypts the
   body to the sent JSON (RFC 8291).
4. Headers (RFC 8030): `TTL` is required (seconds the push service keeps
   an undelivered message; the template uses one day); `Urgency` is
   `very-low`, `low`, `normal` or `high`; a `Topic` of up to 32 base64url
   characters replaces an undelivered older message with the same topic. The
   template sends a digest of the tag: a shortened tag makes two tags one.
5. VAPID (RFC 8292): the JWT is ES256, its `aud` is the origin of the
   push service, `exp` at most 24 hours ahead, `sub` a `mailto:` or
   `https:` contact. Apple's service may refuse a `localhost` subject
   (web-push README).
6. Answers: 201 accepted; 404 and 410, the subscription is gone, delete
   it; 413 payload too large; 429 rate limited (`Retry-After`); 5xx try
   later. Chrome limits Push API sends since January 2026 (at least 1000
   per minute; above it 429, with growing blocks for repeat offenders).
7. Payload: at most 4096 bytes on the wire, about 3993 of plaintext. Send
   a title, a short text and an id; the app fetches the rest.
8. **The endpoint is an address from the client that the server will call.**
   Without a limit anybody with an account makes the server send requests into
   its own network. Three parts, and the third is not in the code:
   - `PUSH_SERVICES` lists the hosts of the push services of the browsers. The
     template accepts nothing else, with `https` and the default port, when the
     subscription is stored and again when a message is sent. A list of
     forbidden addresses does not do: `https://push.somebody.example` looks
     public and can resolve to an address inside.
   - `redirect: "error"`: an allowed host must not send the request on (run:
     Bun 1.5.0 rejects, and the second address gets no request).
   - **A requirement of the deployment:** the network lets this server open
     connections to the hosts of the list only, and to nothing inside that it does not
     need. The code cannot see what a name resolves to.

   The hosts are `fcm.googleapis.com` (Chrome and other Chromium browsers),
   `updates.push.services.mozilla.com` (Firefox), `*.push.apple.com` (Safari)
   and `*.notify.windows.com` (Edge). They are read from lists of others, not
   confirmed by a delivery here: log the host, never the path, of a refused
   subscription, and look at it before you add one.
9. Validate the keys with Zod: `p256dh` 87 and `auth` 22 base64url characters, and
   `p256dh` a point on P-256: encrypting for any other key throws. In Zod 4.6.7 a `.refine()` runs
   even after `z.url()` failed unless the check has `{ abort: true }`;
   without it the template answered 500 instead of 400.

## The worker: push and notificationclick

1. Every `push` shows a notification, inside `event.waitUntil`. Chrome
   and Edge reject a subscription without `userVisibleOnly: true`, and
   WebKit requires a visible notification for every push.
   `readPushMessage` never throws: an unreadable payload still shows a
   generic notification.
2. `showNotification(title, { body, tag, icon, badge, data })`. The same
   `tag` replaces an older notification. `badge` is a small monochrome
   image on Android (about 96 pixels). Actions (`actions`) are buttons;
   support varies, so the body click must do the main thing.
3. `notificationclick`: close the notification, find an open window of
   the app with `clients.matchAll({ type: "window" })`, focus and navigate
   it, or `clients.openWindow(url)`. Without `includeUncontrolled`: `navigate`
   rejects for a window this worker does not control (run). Only open paths of the app: `readPushMessage` drops any other URL.
4. A notification shown with the `Notification` constructor in the page
   does not reach the worker's `notificationclick`. Show notifications
   from the worker registration; Chrome on Android allows only that.

## Declarative Web Push

1. A push whose JSON has `"web_push": 8030` and a `notification` object
   (`title` and `navigate` required, `body`, `app_badge` optional) is
   shown by the browser without running a worker. Subscribing works from
   `window.pushManager`, also without a worker.
2. Support: Safari 18.4 on iOS and iPadOS (Home Screen apps), Safari 18.5
   on macOS, Firefox 162; not Chromium.
3. A worker, where present, may still change the message before it is
   shown (WebKit's description). For one code path across engines, send the
   declarative format and keep the worker's `push` handler, which reads
   `title`, `body` and the URL from it. The template's payload is the
   simpler classic form; switch when most users are on these engines.

## Badging

1. `navigator.setAppBadge(count)` and `clearAppBadge()`, also in the
   worker (`self.navigator`). No argument shows a dot; 0 clears.
2. Support: Chrome and Edge 81 on Windows and macOS (ChromeOS 91; not
   Linux, not Android), Safari 17 on macOS Sonoma for Dock apps, Safari
   16.4 on iOS for Home Screen apps (shown only once notification
   permission is granted). Detect `"setAppBadge" in navigator`.
3. Set the badge when a push arrives (in the worker) and clear it when the
   user has seen the items, not on every page load.

## Permission rules that cost the site

1. Never ask on load; ask when the user does something the notification
   serves. Chrome's telemetry on permission prompts (web.dev): allowed
   about 30 percent of the time after a user interaction, about 12
   percent without one.
2. Chrome shows a quieter prompt to sites with low acceptance (since
   Chrome 80), and Firefox and Chrome refuse prompts from cross-origin
   iframes.
3. `denied` is final for the site. Explain how to change it in settings;
   do not ask again.

## Mistakes agents make

1. `import webpush from "web-push"` with web-push 4.
2. Calling `sendNotification` against a test server on `http://`.
3. No `TTL`, or keeping subscriptions after 404 and 410.
4. A `push` handler that may finish without a notification.
5. A subscribe button in an iOS Safari tab.
6. One subscription per device stored without the user, so a signed-out
   device keeps getting a user's messages.
7. Accepting any `https` endpoint that is not an IP literal.
