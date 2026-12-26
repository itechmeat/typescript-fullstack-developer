# Transitions, Suspense, `use` and error boundaries

Read this when a screen loads data, when an update makes typing or
clicking lag, when placing loading and error states, or when an error
leaves a blank page. Checked against React 19.3.1 and TanStack Query
5.108.10. The full pattern is `templates/react/SubjectList.tsx`,
`templates/react/ErrorBoundary.tsx` and `templates/react/app-root.tsx`.

## Contents

- Urgent and non-urgent updates
- Transitions
- Deferred values
- Suspense boundaries
- Reading a promise with `use`
- Code splitting with `lazy`
- Error boundaries
- Root error callbacks
- Keeping hidden UI with `Activity`
- View transitions

## Urgent and non-urgent updates

A key press or a click must show at once. Rendering the result of it (a
filtered list, a new tab's content) may take longer and may be
interrupted by the next key press. React has two tools for the second
kind: a transition when you own the `set` call, a deferred value when you
only receive the value.

## Transitions

```tsx
const [isPending, startTransition] = useTransition();
function selectTab(next: Tab) {
  startTransition(() => setTab(next));
}
```

1. State updates inside `startTransition` are transitions: React renders
   them in the background, keeps the current screen, and drops the work
   if a newer update arrives. `isPending` is true meanwhile; dim the old
   content instead of replacing it with a spinner.
2. **A transition that suspends keeps the old screen** instead of showing
   the nearest Suspense fallback again. That is why tab switches and
   navigations go in transitions.
3. **Async actions:** the function may be async and await a request.
   After an `await`, React 19.3 still needs the following `set` calls
   wrapped in another `startTransition` to count as part of the
   transition; the docs call this a known limitation.
4. **Not for text inputs.** The state that controls an input is set
   urgently; transition updates cannot control text inputs.
5. Since 19.3 independent transitions render separately; a slow one no
   longer holds up unrelated ones.

## Deferred values

`const deferredQuery = useDeferredValue(query)` returns the previous value
during the urgent render and the new value in a background render.

1. Pass the deferred value to the slow or data-loading part, the urgent
   one to the input. `query !== deferredQuery` means the result is stale:
   dim it.
2. With a suspending child, the old list stays visible while the new one
   loads, instead of the fallback flashing on each key press.
3. It does not reduce the number of requests; the query cache and its
   keys do. It is not a debounce; it skips renders, not network calls.

## Suspense boundaries

`<Suspense fallback={...}>` shows the fallback while a child is waiting.

1. **What suspends in a client app:** a `lazy` component that is loading,
   `use(promise)` with a cached promise, and libraries built on it, such
   as `useSuspenseQuery`. Data fetched in an effect never suspends.
2. **Place boundaries by region, not per component.** One boundary per
   part of the screen that may appear on its own: the page body, a side
   panel, a chart. Everything inside appears together.
3. **A boundary wraps what was revealed together; a fallback is shaped
   like the content** (a skeleton of the same size), so the layout does
   not jump.
4. **Two suspending reads in one component run one after another:** the
   second starts when the first has its data. Start them together with
   `useSuspenseQueries`, or `usePrefetchQuery` in the parent. Siblings in one
   boundary do not wait for each other: React shows the fallback and then renders
   the rest, so their requests start within milliseconds (run with 19.3.1). See [data-fetching.md](data-fetching.md).
5. React does not keep state of a tree that suspended before it mounted;
   every retry renders it from scratch. Promises created in that render
   are created again (see `use` below).

## Reading a promise with `use`

1. `use(promise)` suspends until the promise settles, returns the value,
   and sends a rejection to the nearest error boundary.
2. **The promise must outlive the render.** A promise created in the
   component (`use(fetch(url))`, `use(load())`) is new on every render;
   the docs warn that the fallback then shows again and again. In a
   client app the promise comes from a cache: a query library, a module
   map keyed by input, or a parent that stores it in state.
3. `use` may be called in conditions and loops, not inside `try`/`catch`.
4. `use(Context)` reads a context like `useContext`, also conditionally.
5. Default for server data: `useSuspenseQuery`, not `use` with a
   hand-made cache.

## Code splitting with `lazy`

1. `const Settings = lazy(() => import("./Settings.tsx"))` at module
   level, never inside a component: inside, every render makes a new
   component type and loses state.
2. Split by route or by rarely opened heavy panel, not by small
   component. Each split is a request and a fallback.
3. Start the import early when the user is likely to need it (on hover
   of the link) so the fallback rarely shows.

## Error boundaries

An error boundary catches errors thrown while rendering its children, in
their effects, in form actions and the `startTransition` of
`useTransition`, and rejections read with `use` or a suspense query. It does
not catch errors in event handlers, in timers, in promise callbacks outside
React, in the `startTransition` imported from `react` (they go to the `error`
event of `window`), or in itself.

1. **React 19.3 has no hook for it.** The docs say there is no function
   equivalent of `componentDidCatch` yet. `templates/react/ErrorBoundary.tsx`
   is the one class in the app; do not add a dependency for it.
2. **One boundary per region**, next to the region's Suspense boundary
   and outside it, so a failed load shows an error in place of that
   region while the rest of the page works.
3. **A fallback offers a way out:** a retry button that calls `reset`,
   and the boundary resets on its own when a reset key (the region's id
   or filter) changes. A failed `lazy` import is kept, so `reset` shows the
   same error again: its way out is a reload of the page.
4. **With TanStack Query**, pass `reset` from
   `useQueryErrorResetBoundary` as `onReset`; otherwise the retry renders
   the cached error again.
5. **Errors in event handlers** are handled where they happen: show a
   message in state, or let the mutation's error state show it. To send
   one to the boundary, set state to the error and throw it during
   render; do not do this for expected failures.
6. Errors thrown in render are no longer re-thrown in React 19: report
   them with the root callbacks below, not with `window.onerror`.

## Root error callbacks

`createRoot(container, { onCaughtError, onUncaughtError,
onRecoverableError })` receives every error React sees, with the
component stack. `templates/react/app-root.tsx` sends all three to one
`reportError`. Caught means a boundary showed a fallback; uncaught means
the whole tree was removed; recoverable means React retried and
succeeded. Report all three; uncaught ones are a missing boundary.

## Keeping hidden UI with `Activity`

`<Activity mode={visible ? "visible" : "hidden"}>` hides its children
with `display: none`, keeps their state and DOM, and destroys their
effects while hidden; showing them again restores state and re-creates
effects. Stable since 19.2.

1. Use it for tabs and panels whose state (scroll, a draft, an expanded
   tree) must survive switching away, and to render a likely next screen
   in the background.
2. A hidden tree still renders on updates at low priority. Do not hide
   hundreds of heavy screens.
3. A hidden Activity whose child renders only text renders nothing.

## View transitions

`<ViewTransition>` (stable since 19.3, DOM only) animates its children when
they enter, exit or change in a transition. Never use one to cover a slow
render. Placement, shared elements, the router and the cost for the user:
[view-transitions.md](view-transitions.md).
