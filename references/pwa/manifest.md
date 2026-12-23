# The web app manifest

Read this when writing or changing the manifest. The template is
`templates/pwa/manifest.ts`; check the build with
`scripts/pwa/manifest-audit.ts`. Facts read on 2026-12-21 in the MDN
manifest reference, the W3C Working Draft of 4 December 2026, web.dev and
MDN browser-compat-data 8.1.14.

## Contents

- How the manifest reaches the browser
- Identity: id, start_url, scope
- Display and display_override
- Icons
- Screenshots and description
- Shortcuts
- Share target
- File handlers, protocol handlers, launch handler
- Members to leave out
- Support table

## How the manifest reaches the browser

1. One `<link rel="manifest" href="...">` in the HTML of every page of the
   app, not only the start page. vite-plugin-pwa 2.0.0 writes the file
   (`manifest.webmanifest` by default) and adds the link to the HTML it
   builds; do not also write the link by hand.
2. Serve it as `application/manifest+json`. `vite preview` 8.4.5 does.
3. Keep the manifest in `manifest.ts` as a typed object
   (`satisfies Partial<ManifestOptions>` from `vite-plugin-pwa`): a typo
   in a member name is a compile error, and the tests can read it.
4. Safari fetches the manifest on page load, not when the user adds the
   app (WebKit, Safari 15.4). A change to the manifest reaches an
   installed app only when the browser fetches it again.

## Identity: id, start_url, scope

These three decide what an installed app is. Get them right before the
first release; changing them later is expensive.

1. **`id`** is the identity of the installed app. When it is missing the
   browser uses `start_url`. A changed `id` is a different app: users get
   a second icon, and the first keeps the old settings. Set it once, to a
   path such as `"/"`, and never change it. It must be on the origin of
   `start_url`, a fragment is dropped, and it need not lie in scope.
   Chrome 96 and later read it; DevTools, Application, Manifest shows the
   computed id when none is set: copy that value when adding `id` to an
   app already installed, or the installed copies become orphans.
2. **`start_url`** is where the app opens. It must lie inside `scope`;
   when it does not, the scope is ignored. Chrome's install criteria need
   it. Do not put tracking parameters in it: a parameter there is part of
   the default identity when `id` is missing.
3. **`scope`** is the set of URLs that belong to the app. A navigation
   outside it still opens, inside the app window, with browser UI around
   it. Matching is a plain prefix match: `/app` also matches
   `/app-other/`, so end it with `/`. When missing it defaults to the
   folder of `start_url`; set it explicitly.
4. Keep `scope` equal to Vite's `base` and to the scope of the service
   worker. The template derives all three from one constant, `APP_BASE`.

## Display and display_override

1. `display`: `fullscreen`, `standalone`, `minimal-ui` or `browser`
   (the default). Use `standalone` for an app. `browser` does not make an
   app installable in Chromium.
2. `display_override` is a list tried in order before `display`. It adds
   `window-controls-overlay` (Chromium 105, desktop: the app draws into
   the title bar) and `tabbed` (Chromium 126). Use it only when the app
   designs for that mode; see [capabilities.md](capabilities.md). Firefox
   and Safari ignore it.
3. The media feature `display-mode` reports the mode in use, which can
   differ from the one asked for. Style and detect with it, not with the
   manifest value.
4. `orientation` locks the orientation of the installed app. Leave it out
   unless the app cannot work in the other one; Safari ignores it.

## Icons

1. Give PNGs of 192 and 512 pixels with `purpose: "any"` (the default).
   Chromium 161 installs with one square icon of 144 or more, or an SVG
   with `sizes: "any"`; a maskable icon alone does not count.
2. Give a separate maskable icon (`purpose: "maskable"`), opaque, with
   the artwork inside the central circle of radius 40 percent of the
   width: platforms crop up to the outer 10 percent. Without one, Android
   puts the icon on a white plate.
3. Never write `"any maskable"` in one entry: the padded maskable image
   is then also used where no mask applies and looks small.
4. `monochrome` icons are used as an alpha mask over a single colour.
5. Every value of `sizes` must be the real pixel size of the file. A wrong value is
   silent in the browser; `manifest-audit.ts` reads the file header and
   reports it.
6. On iOS and iPadOS, `<link rel="apple-touch-icon">` wins over the
   manifest icons; manifest icons are used only when it is missing, and
   only with purpose `any`. Keep a 180 pixel apple-touch-icon in
   `public/icons/apple-touch-icon-180.png`: the template has the link, but no
   script makes the file or checks it.
7. SVG icons: Safari 26 reads SVG for the Home Screen and dock icon. Keep
   the PNGs for Chromium's criteria.

## Screenshots and description

1. Chrome shows a larger install dialog when the manifest has at least
   one screenshot for the form factor and a `description`.
2. Rules Chrome states: JPEG or PNG; each side 320 to 3840 pixels; the
   long side at most 2.3 times the short side; screenshots of one
   `form_factor` have the same aspect ratio; at most 8 are shown.
   `form_factor: "wide"` is for desktop, `"narrow"` for mobile. Give
   `sizes`, `type` and a `label` (read by screen readers).
3. The description is cut after about 7 lines (about 324 characters).
4. Screenshots are not needed offline: keep them out of the precache
   (the template's glob takes only build output).

## Shortcuts

1. `shortcuts`: `name` and `url` required; `short_name`, `description`,
   `icons` optional. The platform decides how many it shows, in order.
2. Every `url` lies in scope. Shortcuts open the app at that URL like a
   navigation: the route must work on a cold start, offline included.
3. Support: Chromium (desktop 96, Android 84), Safari 17.4 on macOS;
   not Safari on iOS, not Firefox.

## Share target

1. `share_target` makes the installed app a target in the system share
   sheet. Only an installed app can be a target; Chromium only (Android
   76, desktop 89).
2. Text and links: `method: "GET"` with `params` naming the query fields
   (`title`, `text`, `url`). The browser opens `action?title=...`; the
   page reads the query. No worker code needed. On Android `url` is often
   empty and the link arrives in `text`: parse both.
3. Files: `method: "POST"`, `enctype: "multipart/form-data"`, and
   `params.files` with `name` and `accept`. The page cannot read a POST;
   the worker's `fetch` handler reads `request.formData()`, stores the
   files (IndexedDB or Cache) and answers `Response.redirect(url, 303)`.
4. `action` lies in scope. Only one `share_target` per manifest.

## File handlers, protocol handlers, launch handler

1. `file_handlers`: `action` (in scope) and `accept` (MIME type to a list
   of extensions). The page reads the files through
   `launchQueue.setConsumer`. Desktop Chromium 102 only, installed apps
   only, with a permission prompt on first use. Details in
   [capabilities.md](capabilities.md).
2. `protocol_handlers`: `protocol` (such as `web+subject`) and `url` with
   `%s`, in scope. Desktop Chromium 96 only.
3. `launch_handler.client_mode`: `auto`, `focus-existing`,
   `navigate-existing`, `navigate-new`, or a list (the first known value
   wins). Use `["navigate-existing", "auto"]` so a shortcut or a shared
   item reuses the open window. Chromium 110 only; with
   `focus-existing` the page must read `launchQueue` to learn the target.
4. `scope_extensions` (Chromium 138) lets other origins belong to the
   app; each must serve `/.well-known/web-app-origin-association`. Leave
   it out unless the app really spans origins.

## Members to leave out

1. `prefer_related_applications: true` makes Chromium offer the native
   app instead; leave it out.
2. `related_applications`, `categories`, `iarc_rating_id`: store
   metadata, no effect in browsers.
3. `serviceworker`: non-standard, Chromium only.
4. A member with a placeholder value: remove it. A wrong `share_target`
   or shortcut is worse than none.

## Support table

From MDN browser-compat-data 8.1.14, read 2026-12-21 (version where
support starts; "no" means not supported).

| Member | Chrome | Chrome Android | Firefox Android | Safari macOS | Safari iOS |
| --- | --- | --- | --- | --- | --- |
| `name`, `start_url`, `scope`, `display` | 39 to 53 | 39 to 53 | 79 | 17 | 11.3 |
| `id` | 96 | 96 | no | 17 | 16.4 |
| `icons` | 39 | 39 | 79 | 17 | 15.4 |
| `display_override` | 89 | 89 | no | no | no |
| `shortcuts` | 96 | 84 | no | 17.4 | no |
| `share_target` | 89 | 76 | no | no | no |
| `file_handlers`, `protocol_handlers` | 102, 96 | no | no | no | no |
| `launch_handler` | 110 | 110 | no | no | no |

Firefox on desktop reads no manifest member in this data. Firefox 143 on
Windows can pin a site to the taskbar as a web app (release notes); what
it reads from the manifest there is not documented in what was read.
