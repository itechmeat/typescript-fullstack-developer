# Layouts, tabs and modals

Read this when pages share a frame, when a page has tabs, or when a modal
needs an address. Checked against TanStack Router 1.172.1 and React
19.3.1.

## Contents

- Three kinds of layout
- Tabs
- A modal is a search param
- A modal that is a route
- Masked addresses
- Mistakes agents make

## Three kinds of layout

| Need | File | In the address |
| --- | --- | --- |
| Around every page | `__root.tsx` | no |
| Around the pages of one section | `subjects/route.tsx` | `/subjects` |
| Around pages that share a rule or a frame, not an address | `_authenticated/route.tsx` | no |
| Only order in the folder | `(admin)/`, no layout | no |

1. A layout renders `<Outlet />` where the child goes. Without it the child
   loads and is never seen.
2. A layout stays mounted while its children change: a scroll position or
   an open menu in it survives. State that must not survive belongs to the
   child.
3. `subjects/route.tsx` is around `subjects/index.tsx` and
   `subjects/$subjectId.tsx`. When the record page should not stand inside
   the list, do not write a `route.tsx`; the folder alone adds no frame.
4. The frame has the landmarks: `<header>`, `<nav aria-label>`, one
   `<main id="main">`. Each page has one `<h1>`.

## Tabs

1. **Tabs that show another view of the same data:** a search param,
   `?tab=history`, with an enum in the schema. Add `resetScroll={false}`.
2. **Tabs with their own data or their own code:** child routes of a layout
   route. Each has its loader and its chunk.
3. A row of links between routes is a `<nav>` with `aria-current`, not a
   tab list. The roles `tablist` and `tab` promise arrow keys and panels on
   one page.

## A modal is a search param

Default for editing, confirming or looking closer without leaving the
page:

```tsx
<Link from={Route.fullPath} search={(previous) => ({ ...previous, edit: subject.id })} resetScroll={false}>
  Edit
</Link>
```

The page reads `edit`, and the dialog is open while it is set. Closing
navigates with `edit: undefined` and `replace: true`.

1. The list stays mounted below, with its filter and position.
2. Back closes the modal, a reload opens it again, a link to it can be
   shared.
3. The path does not change, so `usePageFocus` stays quiet and the dialog
   keeps the focus. After closing, the focus is back on the link that
   opened it (run, with `<dialog>` and `showModal()`).
4. `edit` is input from outside: an id the list does not have means no
   dialog, not a crash.

State in the component is enough for a modal nobody needs to link to, such
as "Delete this record?".

## A modal that is a route

When the modal has its own loader, guard or code: a child route of the
page, rendered in its `<Outlet />`, with the dialog as its component.
Closing navigates to the parent.

The path changes now, and `usePageFocus` would move the focus to the
heading behind the dialog. Let it pass when a dialog is open:

```ts
if (document.querySelector("dialog[open], [role=dialog]") !== null) return;
```

## Masked addresses

`mask` shows another address than the one that is open:

```tsx
<Link to="/photos/$photoId/modal" params={{ photoId }} mask={{ to: "/photos/$photoId", params: { photoId } }}>
```

The app is on the modal, the address bar shows `/photos/5`. Somebody who
opens the copied link gets the full page (run). That is the one use: a
small view inside the app and a full page outside.

1. The mask lives in the history state of the browser. In the same tab a
   reload keeps the modal; `unmaskOnReload` changes that (read in the
   documentation, not run).
2. Two addresses for one view are hard to follow. Do not use a mask to hide
   an id or a param: it hides nothing.

## Mistakes agents make

1. `const [open, setOpen] = useState(false)` for a modal that the task
   wants to link to.
2. The frame of the app copied into every page.
3. A modal route next to the page in place of below it: the page behind is
   gone.
4. Closing with `router.history.back()`: after opening a shared link, Back
   leaves the app.
