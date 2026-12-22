# Capabilities: sharing, files, clipboard, wake lock and the window

Read this before using one of these APIs. Each section gives when to use
it, the detection, the permission flow and the fallback. Support is from
MDN browser-compat-data 8.1.14 against Chrome 159, Firefox 162 and
Safari 27.3 (2026-12-21); behaviour from MDN, developer.chrome.com and
web.dev, read the same day. None of these was run: they need a user
gesture, an installed app or an operating system dialog. Device hardware
(location, camera, sensors, Bluetooth and the rest) is in
[device-apis.md](device-apis.md); badging in
[push-notifications.md](push-notifications.md).

## Contents

- Rules for every capability
- Support at a glance
- Web Share
- Share target
- File handling
- File System Access and the origin private file system
- Clipboard
- Screen Wake Lock
- Periodic Background Sync
- Window Controls Overlay
- View transitions
- Protocol handlers and launch handling

## Rules for every capability

1. Detect the API, never the browser: `"share" in navigator`,
   `"wakeLock" in navigator`, `"launchQueue" in window`.
2. Call it from a user gesture where the API asks for one (share,
   clipboard write, file pickers); the call fails otherwise.
3. Every capability has a fallback that keeps the task possible: a copy
   link button for share, a download for save, an `<input type="file">`
   for open.
4. Several APIs are missing from TypeScript 7.1.2's `dom` lib
   (`launchQueue`, `windowControlsOverlay`, `showOpenFilePicker`,
   `BeforeInstallPromptEvent`, Background Sync). Declare only what the
   code uses, in a `.d.ts` like `templates/pwa/pwa-dom.d.ts`; do not
   cast to `any`. Present in the lib: `navigator.share`, `wakeLock`,
   `clipboard`, `setAppBadge`, `storage.getDirectory`,
   `document.startViewTransition`, `serial`.
5. In a cross-origin iframe the page that embeds it must allow the
   feature (`allow="web-share"` and so on); see
   [platforms.md](platforms.md) for Permissions-Policy.

## Support at a glance

| Capability | Chrome / Edge | Chrome Android | Firefox | Safari macOS | Safari iOS |
| --- | --- | --- | --- | --- | --- |
| `navigator.share` | 128 (Windows, ChromeOS; Edge on Windows) | 61 | Android 79; desktop behind a flag | 12.1 | 12.2 |
| Share target (manifest) | 89 | 76 | no | no | no |
| File handling (`launchQueue`) | 102, installed, desktop | no | no | no | no |
| `showOpenFilePicker` and the other pickers | 86 | 132 | no | no | no |
| Origin private file system | 86 | 109 | 111 | 15.2 | 15.2 |
| Async clipboard text | 66 | 66 | 63 | 13.1 | 13.4 |
| Screen Wake Lock | 84 | 84 | 126 | 16.4 | 16.4 in Safari; in Home Screen apps from 18.4 |
| Periodic Background Sync | 80, installed | 80, installed | no | no | no |
| Window Controls Overlay | 105, desktop | no | no | no | no |
| `document.startViewTransition` | 111 | 111 | 144 | 18 | 18 |
| `@view-transition` (between pages) | 126 | 126 | 162 | 18.2 | 18.2 |

## Web Share

1. Use it to hand a link, text or files to the system share sheet.
2. `navigator.share({ title, text, url, files })` from a click; at least
   one member. For files, check `navigator.canShare({ files })` first;
   audio, image, PDF, video and text files are allowed.
3. Rejects with `AbortError` when the user closes the sheet (not an
   error to report) and `NotAllowedError` without a gesture or when
   Permissions-Policy `web-share` (default `self`) blocks it.
4. Fallback: a "Copy link" button with the clipboard, or a `mailto:` link.
   Desktop Chrome on Linux and macOS has no `navigator.share`.

## Share target

1. The installed app receives shares; manifest side in
   [manifest.md](manifest.md). Only installed apps, Chromium only.
2. GET: read `title`, `text`, `url` from the query on load. Android often
   puts the link in `text`.
3. POST with files: the worker handles the request:
   `if (request.method === "POST" && url.pathname === "/share")`, read
   `await request.formData()`, store the files in IndexedDB, answer
   `Response.redirect("/share?received=1", 303)`; the page then reads them.
   Exclude the share path from the navigation route.

## File handling

1. The installed desktop app opens files from the operating system
   ("Open with"). Manifest `file_handlers` with `action` and `accept`.
2. Page code: `if ("launchQueue" in window) launchQueue.setConsumer((params) => { for (const handle of params.files) ... })`.
   The consumer runs once per launch, also for launches before it was set.
   Empty `files` means a normal start.
3. The user sees a permission prompt the first time; three ignored
   prompts block it. Changing `file_handlers` resets the permission.
4. Fallback: an open button with `<input type="file">` and drag and drop.

## File System Access and the origin private file system

1. Pickers (`showOpenFilePicker`, `showSaveFilePicker`,
   `showDirectoryPicker`): Chromium only (desktop 86, Android 132). A
   secure context and a user gesture are required; get the handle first,
   then do slow work, or the gesture expires (`SecurityError`).
2. Write: `const w = await handle.createWritable(); await w.write(data);
   await w.close();` The file changes only on `close()`.
3. Handles can be stored in IndexedDB. Permission may not survive the
   session: check `handle.queryPermission({ mode: "readwrite" })` and ask
   with `requestPermission` from a gesture.
4. Fallback for open: `<input type="file">`; for save: a download link
   with an object URL.
5. The origin private file system (`navigator.storage.getDirectory()`) is
   in every engine. It is app storage the user does not see, counted in
   the origin's quota and evicted with it. `createSyncAccessHandle()` gives
   fast synchronous access in a dedicated worker; use it for large binary
   data (a SQLite file), not for documents the user expects to find.

## Clipboard

1. `navigator.clipboard.writeText(text)` from a click works everywhere.
   Chrome 107 and later, Firefox and Safari need the user gesture (or, in
   Chromium, a granted `clipboard-write` permission).
2. `readText()` and `read()`: Chromium asks for the `clipboard-read`
   permission; Firefox and Safari show a "Paste" menu next to the
   pointer. Prefer the `paste` event of a field for pasting into the app.
3. Rich content: `write([new ClipboardItem({ "text/html": blob,
   "text/plain": blob })])`; one item per call in Chromium and Firefox;
   `ClipboardItem.supports(type)` (Chrome 121, Firefox 127, Safari 18.4)
   checks a type.
4. Fallback: select the text in a read-only field and let the user copy.

## Screen Wake Lock

1. Use it while the screen must stay on for the task (a recipe, a
   boarding pass, a presentation), not for the whole app.
2. `const lock = await navigator.wakeLock.request("screen")`; it may
   reject (low battery, page hidden). The lock is released when the page
   is hidden: request it again on `visibilitychange` when visible.
   Release it when the task ends.
3. Permissions-Policy `screen-wake-lock` (default `self`).
4. On iOS before 18.4 it did not work in Home Screen apps. Fallback: tell
   the user the screen may turn off.

## Periodic Background Sync

1. Refreshes content in the background for an installed app, so it is
   fresh when opened. Chromium only, and only after the user installed
   the app and launched it as an app; the browser decides the timing from
   site engagement and fires only on networks the device used before.
2. `registration.periodicSync.register(tag, { minInterval })` after
   checking `navigator.permissions.query({ name: "periodic-background-sync" })`
   is `granted`; handle the `periodicsync` event in the worker.
3. Never use it for writes or for anything that must happen. Fallback:
   refresh on start and on `visibilitychange`.

## Window Controls Overlay

1. Desktop Chromium installed apps with `display_override:
   ["window-controls-overlay"]` draw into the title bar area.
2. Lay out with `env(titlebar-area-x)`, `-y`, `-width`, `-height` (with
   fallbacks), mark drag areas with `app-region: drag` and interactive
   parts `no-drag` (not standardised; Chromium also reads the prefixed
   form). `navigator.windowControlsOverlay.visible`, `getTitlebarAreaRect()`
   and the `geometrychange` event (debounce it).
3. The user can switch it off; the layout must work with a normal title
   bar. Use it only when the app has a real title bar design.

## View transitions

1. Same page: `document.startViewTransition(update)` animates a DOM
   change; fall back with `document.startViewTransition?.(update) ?? update()`.
2. Between pages of a multi-page app: `@view-transition { navigation: auto; }`
   in the CSS of both pages (Chrome 126, Safari 18.2, Firefox 162).
3. Respect `prefers-reduced-motion`: disable or shorten the animation in
   a media query. The animation is decoration; the change must not
   depend on it.

## Protocol handlers and launch handling

1. `protocol_handlers` in the manifest (`web+name` schemes, desktop
   Chromium 96) or `navigator.registerProtocolHandler`. Treat the
   incoming URL as untrusted input: parse and validate it.
2. `launch_handler` with `client_mode: ["navigate-existing", "auto"]`
   reuses an open window for shortcuts, shares and files (Chromium 110).
   With `focus-existing` the page must read `launchQueue` to act on the
   launch.
