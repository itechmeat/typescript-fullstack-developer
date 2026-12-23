# Focus, scroll position and title

Read this when adding the frame of an app or a new page, or when a
navigation "does nothing" for a keyboard or screen reader user. Checked
against TanStack Router 1.172.1, React 19.3.1 and Chromium of Playwright
1.66.1.

## What a browser does and a router does not

On a page load the browser moves focus to the top, reads the new title and
restores the scroll position. A client-side navigation changes a part of
the document. The router handles the scroll position when asked; focus and
title are the work of the app.

## Focus

`templates/routing/src/page-focus.ts`, called once in the root route:

1. **Focus goes to the `<h1>` of the new page.** A screen reader reads it,
   and Tab continues from there. The heading has `tabIndex={-1}`: it can
   receive focus from code and is not a tab stop.
2. **On the event `onRendered`.** The new page is in the document then. On
   `onResolved`, or right after `navigate()`, the old heading may still be
   there.
3. **Only when the path changed.** A filter, a page number or a tab keeps
   the focus on the control the user is working with. The event says
   `pathChanged`. A `Link` that turns `disabled` loses its `href` and with it
   the focus: give it a `tabIndex` of -1 (run).
4. **Not on the first page.** `fromLocation` is undefined there, and the
   browser has done its part.
5. **With `preventScroll: true`.** The scroll position belongs to the
   router.
6. **No live region next to it.** "Navigated to Subjects" plus the heading
   says everything twice.
7. The heading matches `:focus-visible` after a link opened with Enter and
   not after a click (run in Chromium), so only keyboard users see the ring.
   Do not remove it with `outline: none`.

The error and "not found" pages have a focusable heading as well.

A skip link, "Skip to the content", is the first element of the frame. It
is a plain `<a href="#main">` to `<main id="main" tabIndex={-1}>`.

## Scroll

`scrollRestoration: true` on the router. As run:

| Navigation | Position |
| --- | --- |
| New page | Top |
| Back | Where the user was |
| Only the search params change | Top |
| The same with `resetScroll: false` | Unchanged |

1. Top is right for the next page of a list. It is wrong for a tab, a
   selection, an order or a modal: `resetScroll={false}` on those links.
2. When a box inside the page scrolls, and not the window, name it in
   `scrollToTopSelectors`, and give the box a `data-scroll-restoration-id`
   (names read in the installed source). Prefer to let the window scroll.
3. The height must be there when the position is set. The loader has filled
   the cache by then; a page that fetches in an Effect jumps.
4. `<ScrollRestoration />` as a component is deprecated.

## Title

```ts
head: ({ loaderData }) => ({ meta: [{ title: `${loaderData?.title ?? "Subject"} - Subjects app` }] }),
```

1. **`<HeadContent />` once, in the root component.** Without it `head` does
   nothing, and nothing warns.
2. **Remove `<title>` from `index.html`.** A static title stays in the
   document as a second one (run). The root route has the default.
3. The most specific part comes first: tabs and screen readers cut the end.
4. The deepest route wins. A route without `head` shows the title of its
   parent.
5. `loaderData` is undefined when the loader failed or threw `notFound()`.
   Have a fallback, or the title says "undefined". The router keeps the data
   of a page for 5 minutes, also after a sign-out: a private title needs
   `gcTime: 0` and `preloadGcTime: 0` on the route, or the next user sees it
   (run).
6. Do not set `document.title` in an Effect: two writers, and the later one
   wins by chance.
7. `head` runs with the loader. When the open record changes, the loader has
   to run again: [loaders-and-query.md](loaders-and-query.md), "The loader".

Tags for search engines and link previews need HTML from the server. A
client-rendered page cannot provide them reliably.

## Mistakes agents make

1. `window.scrollTo(0, 0)` in an Effect of every page. It breaks Back.
2. Focus on `<main>` or `<body>`: nothing useful is read.
3. `autoFocus` on the first field of every page: the heading is skipped.
4. A focus Effect in each page component. It also runs when the page
   renders again after a loading state.
