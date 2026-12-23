# Links and navigation

Read this when writing a link, a menu, a button that changes the page, a
component that takes a destination, or a warning about unsaved changes.
Checked against TanStack Router 1.172.1 and TypeScript 7.1.2.

## Contents

- Link or navigate
- Typed destinations
- Search params on a link
- The open page in a menu
- Links in components of the project
- Leaving with unsaved changes
- Reading the router state
- Mistakes agents make

## Link or navigate

1. **What the user clicks to go somewhere is a `<Link>`.** It renders an
   `<a href>`: a new tab, copying the address, preloading and the role
   "link" work. A `<button onClick={navigate}>` has none of these.
2. **`navigate()` is for a page change that follows an action**: a form was
   saved, a record was deleted. Call it in the event handler or the action.
3. **A decision made before the page shows is a `redirect` in
   `beforeLoad`** (see [guards-and-context.md](guards-and-context.md)),
   never `navigate()` in an Effect and never `<Navigate>`.
4. `replace: true` when Back should not return to the state before: a
   sign-in page, a corrected address, a filter that changes while typing.
5. `await navigate(...)` resolves after the loaders of the new page have
   run (run), so a pending button stays pending until the page is there.

## Typed destinations

```tsx
<Link to="/subjects/$subjectId" params={{ subjectId: subject.id }}>{subject.name}</Link>
```

`to` is the pattern, `params` has the values. The router encodes them:
`a/b c` becomes `a%2Fb%20c`, and `useParams` gives `a/b c` back (run).

1. **Never build the path:** `to={"/subjects/" + id}`, or a variable of type
   `string`, is not checked and not encoded; an id with a slash is another
   address. Only a template literal in place is refused by the compiler.
2. **Never cast.** `to={path as any}` hides exactly the error the types are
   for. A destination that is chosen at run time is an object made by
   `linkOptions()`, which checks it where it is written:

```tsx
const TABS = [
  linkOptions({ to: "/subjects" }),
  linkOptions({ to: "/", hash: "news" }),
];
TABS.map((tab) => <Link {...tab} key={tab.to}>...</Link>);
```

3. **`from` types the relative forms.** `search={(previous) => ...}` and
   `to=".."` need to know where the link stands: `from={Route.fullPath}`,
   or `Route.useNavigate()` for calls.
4. An address that is only known as text (a checked redirect target) goes
   into `href`: `redirect({ href })`, `navigate({ href })`. The router adds
   the base path to it. `router.history.push(text)` does not: under `/app/`
   it leaves the app (run).

`templates/routing/src/routes.test-d.ts` holds the links that must not
compile. It fails when the router loses its types.

## Search params on a link

| Written | Result on `/list?a=1&b=2` (run) |
| --- | --- |
| no `search` | `/list`: all search params are gone |
| `search={{ a: 3 }}` | `/list?a=3`: the others are gone |
| `search={(previous) => ({ ...previous, a: 3 })}` | `/list?a=3&b=2` |
| `search={(previous) => ({ ...previous, a: undefined })}` | `/list?b=2` |
| `search={true}` | `/list?a=1&b=2` |

The function form is the default inside a page that has filters. The
object form is for a link from elsewhere, which starts fresh on purpose.

## The open page in a menu

`Link` sets `aria-current="page"`, `data-status="active"` and the class
`active` when its page is open. Style `a[aria-current="page"]`, then the
visual state and the announced state cannot differ.

1. `/subjects` is also active on `/subjects/s1`. For the start page, and
   for a tab that must match exactly, set `activeOptions={{ exact: true }}`.
2. A link with `search`, and every link with `exact`, is active only when the
   search params match: an `exact` link to `/` is not active on `/?page=2`. Set
   `includeSearch: false` when a filter should not matter (run).

## Links in components of the project

`createLink` gives a component of the project all props and types of
`Link`:

```tsx
import { createLink } from "@tanstack/react-router";
import { ButtonLink } from "#app/ui/button/index.ts";

export const RouterButtonLink = createLink(ButtonLink);
```

The component must render an `<a>`, spread the props it receives and pass
`ref` on. A link that looks like a button stays a link: do not render it
through a button part (the topic `shadcn-base-ui`).

## Leaving with unsaved changes

```tsx
const blocker = useBlocker({
  shouldBlockFn: () => dirty,
  enableBeforeUnload: () => dirty,
  withResolver: true,
});
// blocker.status === "blocked": show a dialog with blocker.proceed and blocker.reset
```

`enableBeforeUnload` is on by default, also when nothing changed, so pass
the condition: otherwise closing any tab asks the user. The hook is marked
experimental in 1.172.1. Saving a draft is the better answer when it is
possible.

## Reading the router state

1. `Route.useSearch()`, `Route.useParams()`, `Route.useRouteContext()` in
   the route file; `getRouteApi("/path")` with the same hooks in any other
   file. Importing `Route` from the route file into a component of that
   page is an import cycle.
2. Pass `select` and take the one value that is used.
   `useRouterState()` without it renders on every step of a navigation.
3. `{ strict: false }` is for a component that stands on many pages. Its
   values may all be undefined, and the types say so.

## Mistakes agents make

1. `<a href="/subjects">` inside the app: the page loads again, and the
   query cache is lost.
2. `window.location.href = ...` after a save.
3. `onClick={() => navigate(...)}` on a `<div>` or a table row. Place a
   `Link` in the row.
4. `useLocation().pathname.split("/")` to find an id. It is a path param.
5. Names of another router: `useHistory`, `NavLink`, `navigate("/path")`,
   `navigate(-1)`. Here: `Link`, `navigate({ to })`,
   `router.history.back()`.
