# View transitions in React

Read this when a change of the view should move: an item that opens into a
page, a list that reorders, content that replaces its placeholder. The CSS
side is in `references/css/motion.md`. Every line was run on React 19.3.1,
TanStack Router 1.172.1 and Chromium 161.

## Contents

- When
- What starts an animation
- Placement
- One element in two views
- Direction
- With TanStack Router
- What it costs the user
- Checks

## When

An animation says something: "this is the same thing, larger", "these are the
same rows in another order", "you went deeper". When you cannot finish the
sentence, leave it out. A refresh in the background never moves.

## What starts an animation

| Event | Happens |
| --- | --- |
| `setState` outside of a transition | Nothing moves |
| The same in `startTransition`, `useDeferredValue`, or a Suspense boundary that shows its content | Moves |
| A browser without the API | The view changes at once, no error |

**A `<ViewTransition>` also reacts when its content did not change but was
pushed aside**: its `update` ran. So the default is quiet, and
each boundary names what it is for:

```tsx
<ViewTransition default="none" enter="fade-in" exit="fade-out">
  <Panel />
</ViewTransition>
```

React calls `document.startViewTransition` itself. Do not call it as well.

## Placement

1. **`enter` and `exit` fire only when `<ViewTransition>` is the outermost
   part of what appears.** With a `<div>` around it nothing fired.
2. **Items of a list:** one boundary around each item, with the `key` on the
   boundary. Reordering ran `update` for each, removing ran `exit`.
3. **A placeholder and its content:** one boundary inside `fallback`, one
   around the content. The first ran `exit`, the second `enter`.

## One element in two views

The same `name` on both sides makes one element move into the other (`share`).

1. The name is unique on the page at each moment: `photo-${id}`. Two at once
   log an error, and from then on **all** animations of the page stopped in
   the run.
2. Two branches of one condition at the same place are the same component for
   React: `share` did not run, `update` did. Different keys repaired it.
3. Both sides must be in the same transition. When the new page still loads,
   its placeholder carries the name.

## Direction

```tsx
startTransition(() => {
  addTransitionType("forward");
  showDetail(id);
});
```

```tsx
<ViewTransition
  default="none"
  enter={{ forward: "from-right", back: "from-left", default: "none" }}
  exit={{ forward: "to-left", back: "to-right", default: "none" }}
>
```

Without the type nothing moved. The back button of the browser brings no type,
so an animation that depends on one does not run there.

## With TanStack Router

**A navigation of the router did not start any `<ViewTransition>`**, neither a
link nor the back button. For pages use the option of the router:
`defaultViewTransition: true`, or `viewTransition` on a link. It animates with
the CSS of `references/css/motion.md`, and `view-transition-name` in the CSS
joins two elements. Keep `<ViewTransition>` for changes inside a page.

## What it costs the user

1. **Clicks on what moves are lost while it runs.** A click on a button inside
   a moving `<ViewTransition>` did not arrive. Keep it at 200 ms or less.
2. The next transition waits for the end of the running one. An urgent update
   is shown at once.
3. **Reduced motion is not respected by itself:** 18 animations ran with the
   setting on. The duration tokens of the topic `css` set them to zero; without
   the tokens write the media query.

## Checks

In a browser test wait for the content, not for a time. Assert that the change
works with the API removed: `delete Document.prototype.startViewTransition` in
a script that runs before the page.
