# Loading speed: chains, weight, order

Read this when a page is slow to appear, when a panel waits for its code and
then for its data, or when a large library is used in one place. A page that is
slow while it is used is in [performance.md](performance.md). Checked on React
19.3.1 and Chromium 161.

## Contents

- Measure the chain first
- Requests that wait for each other
- Code on demand
- What the browser should fetch first
- Work that can wait
- What is not worth it

## Measure the chain first

Open the network panel of a production build with "Slow 4G" and reload. Look
at the **stairs**: each request that begins only when another has ended adds a
whole round trip. Two requests side by side cost one. Removing one step is
worth more than any change of code inside a component.

## Requests that wait for each other

1. **Independent requests start together:** `Promise.all`, or the forms in
   [data-fetching.md](data-fetching.md), "Reading data". Two `await` in a row
   are a chain, also in a route of the API.
2. **Start early, await late.** Begin the request, do the cheap checks, and
   await it where the value is needed. A promise that may never be awaited
   needs its rejection handled.
3. **The cheap condition first.** `if (!enabled) return` stands before the
   `await`, not after it.
4. **A chain across components:** the parent waits, then renders a child that
   starts its own request. The loader of the route starts both
   (`references/routing/loaders-and-query.md`).
5. A chain that the API forces (an id from the first answer) is solved in the
   API: one endpoint that returns both.

## Code on demand

Pages are split by the router (`references/routing/code-splitting.md`). Inside
a page, split what is heavy **and** not in the first view: an editor, a chart,
a map, a PDF reader.

```tsx
const loadEditor = () => import("./Editor.tsx");
const Editor = lazy(loadEditor);
// A hint that fails is no error yet; `Editor` reports it when it is opened.
const hintEditor = () => void loadEditor().catch(() => {});

<button onPointerEnter={hintEditor} onFocus={hintEditor} onClick={open}>
  Edit
</button>
```

1. **The hint and the click share one request.** Calling `loadEditor` twice
   and then rendering `Editor` fetched the file once (run).
2. `lazy` stands at the top of the module. Inside a component every render
   makes a new type, and the state is lost.
3. The place has its size before the part arrives, so nothing jumps.
4. **The code starts, then its data:** begin the query in the same handler as
   the import, or the panel makes a chain of two.
5. Import a function from the file of a library that has it when the bundle
   report shows the whole library (topic `vite`).

## What the browser should fetch first

1. **The large picture of the first view:** `fetchPriority="high"`, never
   `loading="lazy"`. All pictures below the first view: `loading="lazy"`. All
   of them: `width` and `height`, or `aspect-ratio`.
2. **Functions of `react-dom`** write into the head and may be called in
   render: `preconnect(origin)` for an origin that is needed soon,
   `preload(url, { as: "image", fetchPriority: "high" })` for a file that the
   browser would find late. The same call twice gave one element (run).
3. **At most three or four.** Each hint takes bandwidth from something else;
   if everything is first, nothing is.
4. Fonts: `references/css/color-and-type.md`. Files of the build get their
   `modulepreload` from Vite.

## Work that can wait

1. Analytics, a chat window and other foreign scripts load after the page can
   be used, and a failure of theirs changes nothing.
2. `requestIdleCallback` is not Baseline on 2026-12-23. Test for it and fall
   back to `setTimeout`. Work that must happen does not belong there: a tab
   that is closed never becomes idle.
3. **React listens to `wheel` passively.** `preventDefault()` in `onWheel` did
   nothing and logged an error (run). Where a component must stop scrolling,
   use `overscroll-behavior`, or add the listener in a ref with
   `{ passive: false }`.
4. **Do not follow a number when you need a yes or no.** A component that reads
   the width of the window renders at every pixel; `matchMedia` through
   `useSyncExternalStore` renders when the answer changes.

## What is not worth it

Changes that save microseconds and cost reading time: one loop in place of
`filter` and `map`, a cached `array.length`, a static element moved out of the
component (the compiler does it). Do them only where a profile names the line.
