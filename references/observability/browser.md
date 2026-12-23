# The browser

Read this when errors of visitors must become visible, when measuring how
fast pages are for them, or when a stack points into minified code. Checked
with Chromium (Playwright 1.66.1), web-vitals 6.2.3, Vite 8.4.5, React
19.3.1 and Hono 5.0.5.

## Contents

- The way of a report
- The reporter
- Wiring it
- What is not sent
- The route on the API
- Web vitals
- Releases and source maps
- Reports the browser sends itself
- Privacy
- Errors and fixes

## The way of a report

```text
window, promise, React -> browser-reporter.ts -> sendBeacon
  -> POST /api/client-reports -> schema, limits -> log line "browser.error"
     -> symbolicate.ts with the maps of the release
```

The whole way was run with a build of Vite: the errors of a click handler, a
rejection and a render arrived, and their stacks became lines of the source.

The errors go to the own API and into the same log as everything else. No
second system, no foreign script, and an ad blocker has no list with your own
route on it.

## The reporter

1. **Three sources.** `error` and `unhandledrejection` of the window, and the
   callbacks of the React root. An error that a boundary catches never
   reaches the window.
2. **`listen()` runs before the app renders.** The first render is where a
   broken release fails.
3. **One defect once per page load, at most 50 items per load.** A component
   that throws in a loop would otherwise send thousands.
4. **Items wait five seconds or until the page is hidden.** `visibilitychange`
   to `hidden` is the last event that a page gets for sure. `unload` and
   `beforeunload` often do not come on a phone, and a listener for `unload`
   keeps the page out of the cache for going back (read).
5. **`sendBeacon`, not `fetch`.** It survives the end of the page. All waiting
   beacons together may have 64 KiB: a larger one is refused, and only the
   return value says so (checked). So stacks are cut, and a report goes out
   before it has 60,000 bytes.
6. **It never throws, waits or repeats.** An error in the reporter would
   report itself.
7. **An error is read by its fields, not with `instanceof Error`.** An error
   from a frame has another `Error` class and was reported as `object`
   (checked).

## Wiring it

```ts
const reporter = createBrowserReporter({
  release: env.VITE_RELEASE,
  page: () => router.state.matches.at(-1)?.fullPath ?? "/",
});
listen(reporter, window);
void reportVitals(reporter);
```

`fullPath` of the last match in TanStack Router is the pattern:
`/notes/$noteId` for `/notes/5?token=1` (checked with 1.172.1). It is what
groups errors by page, and it holds no id.

In the entry of the topic `react`, the body of `reportError` becomes
`reporter.error("react", error)`. React hands an error there and does not
throw it at the window as well, and the reporter would send it once anyway.

## What is not sent

| Left out | Why |
| --- | --- |
| `Script error.` | A script of another origin. The browser hides the rest |
| An error thrown in a browser extension (its top frame) | Not our code |
| `ResizeObserver loop ...` | The browser moved work to the next frame |
| `AbortError` | A request that the page cancelled |
| The query and the fragment of every address, up to the next space | They hold tokens |

Add to this list only after a look at real reports, with the reason. A list
of "known noise" is where real defects hide.

## The route on the API

It is public, because a page breaks before sign-in too. So everything that
arrives was written by a stranger:

1. **A strict schema.** Lengths for texts, ranges for numbers, no unknown
   field. The type of the reporter comes from it, and a law sends generated
   errors through both.
2. **Three limits.** 64 KiB per body, 30 reports per client and minute, 600
   for everybody. The last one holds when the addresses change. When it is
   reached, one line `browser.reports_limited` says so. Each refusal still
   leaves its `http.request`: stop a flood in front of the app.
3. **`Sec-Fetch-Site` must be `same-origin`** when it is there. Other sites
   then cannot make their visitors fill your log. A program can leave it
   out; the limits are for that.
4. **`clientOf` needs the real address.** Behind a proxy the connection is
   the proxy, and all visitors share one limit. The topic `auth` says how to
   read the address.
5. **Level `warn`, never `error`.** The alarm is on the number per release.
6. **No reflection.** The answer is 204 and empty. What was sent is shown to
   nobody in HTML: a dashboard of your own must escape it like any input.

## Web vitals

| Metric | What it measures | Good | Poor |
| --- | --- | --- | --- |
| LCP | When the main content is there | up to 2.5 s | above 4 s |
| INP | How long the page needs to react | up to 200 ms | above 500 ms |
| CLS | How much the layout jumps | up to 0.1 | above 0.25 |

1. **Judge by the 75th percentile,** phones and desktops apart. The average
   hides the slow quarter.
2. **The library is a chunk of its own,** loaded after the start (8 KB in the
   build that was checked). It reads what the browser has buffered, so
   nothing is missed.
3. **Call `reportVitals` once per page load.** Each call adds observers.
4. **A value can arrive again** with a better number, for example after the
   tab was hidden and shown. Take the last one per `load` and `name`.
5. **They arrive when the page is hidden.** The reporter sends at once then;
   a timer would not run any more. A test that never hides the page sees no
   vitals.
6. **They need real visitors.** In a laboratory INP does not exist. With a
   hundred visits a week a percentile says little.
7. A change of the route inside the application counts as one page by
   default. `reportSoftNavs` splits them and works in Chromium 151 and newer
   only (read), so numbers of browsers stop being comparable.

## Releases and source maps

1. **The release is set by the build:** a commit or a version in
   `VITE_RELEASE`, the same value as `RELEASE` of the API: letters, digits and
   `_ . + - @ / :`, at most 64 characters. Without it no map
   can be chosen and nobody sees which release brought a defect.
2. **`build.sourcemap: "hidden"`** writes the maps without a comment in the
   bundle. That alone does not hide them. They lie in `dist/assets`, and a
   server that serves the folder serves them too.
3. **After the build move the maps away,** to a folder or an artifact with the
   name of the release. Then deploy `dist`. The scan for leaks of the topic
   `vite` finds a map that stayed.
4. **To read a stack:**

   ```bash
   bun scripts/observability/symbolicate.ts --maps maps/1.4.0 line.json
   ```

   It takes the log line itself or a stack as text, and prints
   `src/main.tsx:17:42` for each frame.
5. **The map must be of the same release.** A wrong one gives a wrong line
   without a warning.
6. Keep maps as long as the log keeps lines, and as long as open tabs with old
   releases report.

Uploading maps to a vendor is right when a vendor for errors is there. It
gives them the source. Decide it once, on purpose.

## Reports the browser sends itself

The header `Reporting-Endpoints` lets the browser report violations of the
content security policy, crashes and use of deprecated functions, as
`application/reports+json` (read, not run here). It sees what no script can:
a tab that crashed.

Leave it until the errors above are quiet. It needs a route of its own,
because the format is another one and the address of the page is inside, with
its query.

## Privacy

1. `load` is random and lives as long as the page. Nothing is stored in the
   browser, so it cannot follow a person.
2. No user id in the contract. When support needs it, take it from the session
   on the server, not from the body.
3. No recording of clicks, inputs or the screen. It collects what people type,
   and it is another decision with other duties.
4. A message can hold what a user typed (`"Ann" is not a number`). The server
   redacts by shape and cannot know names. Do not put input into messages.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Only `Script error.` | The script comes from another origin | Serve it from your own, or `crossorigin` with CORS headers |
| Errors of components are missing | A boundary caught them | The callbacks of the root |
| 400 for every report | The two copies of the contract differ | One file; the law in the test |
| 429 for everybody | `clientOf` returns the proxy | Read the address as the topic `auth` says |
| `crypto.randomUUID is not a function` | A page without HTTPS | `getRandomValues`, as in the template |
| A frame has no position | The map is missing or of another release | Compare `clientRelease` with the folder |
| No vitals in a test | The page painted nothing, or was never hidden | Paint, then hide |
