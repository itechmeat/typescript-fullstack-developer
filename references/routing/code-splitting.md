# Code splitting per route

Read this when the main bundle grows, when a page does not get its own
chunk, or when users see a failed import after a deploy. Checked against
`@tanstack/router-plugin` 1.170.3 and Vite 8.4.5.

## The default

`autoCodeSplitting: true` in the plugin, and nothing in the route files.
The plugin moves `component`, `errorComponent` and `notFoundComponent` of
each route into chunks. The build of the templates gave one chunk per page
and one for the "not found" part of the record page.

`loader`, `beforeLoad`, `validateSearch` and `head` stay in the main
bundle, on purpose: they must run at once, while the chunk of the
component is still loading. So the data and the code load side by side.

## What stops it

1. **An exported component.** Another file could import it, so it stays in
   the main bundle. In the check the chunk of the page disappeared, and the
   build printed nothing about it. A name in `export { Page }` breaks the build
   (run). A route file exports only `Route`.
2. **An import of the page from outside.** Shared parts belong in their own
   files, not in a route file.
3. **The root route** is never split. It is needed on every page, so keep
   heavy things out of it.
4. **Heavy imports used by a loader.** They are in the main bundle with the
   loader. Import them in the component, or with `import()` inside the
   function.

`route-audit.ts` reports exported components. Read the list of chunks in
the output of `vite build` after adding a page.

## Components need the data of their route

A component in its own file cannot import `Route` from the route file: the
two files would import each other. It uses the route's id:

```tsx
import { getRouteApi } from "@tanstack/react-router";

const route = getRouteApi("/_authenticated/subjects/");

export function SubjectTable() {
  const { sort } = route.useSearch();
```

The id has the pathless parts and the slash of an index file. The compiler
checks it. A component that is used on several pages takes props instead.

## More control

1. A heavy panel inside a page (an editor, a chart) is split with
   `React.lazy`, as in the topic `react`.
2. `.lazy.tsx` files and `createLazyFileRoute` are the manual way from
   before the plugin. Do not mix them with `autoCodeSplitting`.
3. Leave the groups of the split as they are. Splitting the loader too
   makes the data wait for its code.

## After a deploy

A tab that is open since yesterday asks for a chunk that the deploy has
removed. The entry script of the topic `vite` listens for
`vite:preloadError` and loads the page again once. Keep that code when
combining it with the entry script of this topic, and let the server answer
404 for a missing asset (see [deployment.md](deployment.md)): with the HTML
page in its place the browser reports a wrong MIME type.

## Mistakes agents make

1. `lazy(() => import("./pages/Subjects"))` around every page, on top of
   the plugin.
2. `export default function Page()` in a route file, out of habit.
3. A second Suspense fallback for the code of a page. The router waits for
   the chunk, and `pendingComponent` is the fallback.
