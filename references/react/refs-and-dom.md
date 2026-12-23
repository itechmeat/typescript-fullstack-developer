# Refs and the DOM

Read this when a component needs a DOM node (focus, scroll, measure, a
non-React widget), a value that survives renders without causing one, or
when exposing a ref from a component. Checked against React 19.3.1 and
`@types/react` 19.3.4.

## Contents

- What a ref is for
- Typing refs
- Ref callbacks and their cleanup
- Passing and exposing refs
- Focus and scrolling
- Portals and `flushSync`

## What a ref is for

A ref holds a value that React does not track: changing it does not
render, and reading it during render gives a value the output will not
follow.

1. **Use a ref for:** a DOM node to focus, scroll or measure; a timer or
   interval id; an instance of a non-React object (a map, a chart, an
   editor); an `AbortController` of a running request.
2. **Do not use a ref for:** anything shown on screen (that is state),
   a value that could be computed (compute it), or a way around the
   dependency list of an effect (that is an effect event).
3. **Read and write refs in event handlers and effects only.** A read in
   render is refused by Oxlint's `react/refs` and makes the compiler skip
   the component (checked).
4. **Do not change the DOM that React renders** through a ref: no
   `appendChild`, no `innerHTML`, no removing nodes. React will later
   update nodes that no longer match. Changing focus, scroll, selection
   and calling media methods is fine.

## Typing refs

1. `useRef<HTMLInputElement>(null)` for a DOM ref. In `@types/react` 19
   `useRef` requires an argument, and every ref is mutable: there is one
   `RefObject<T>` type, and `MutableRefObject` is deprecated.
2. `useRef<number | undefined>(undefined)` for a value such as a timer id.
3. A DOM ref is `null` before mount and after unmount. Check it:
   `inputRef.current?.focus()`.

## Ref callbacks and their cleanup

A function as `ref` runs with the node when it is attached. Since React
19 it may return a cleanup, which runs when the node is detached.

```tsx
<div
  ref={(node) => {
    if (node === null) return;
    const observer = new ResizeObserver(() => measure(node));
    observer.observe(node);
    return () => observer.disconnect();
  }}
/>
```

1. Use a ref callback when the node needs setup and teardown (an
   observer, a third-party widget, a list of nodes keyed by id). It
   replaces the pattern of a ref plus an effect.
2. An implicit return is refused by the types since 19:
   `ref={(node) => (saved = node)}` does not compile because the returned
   node could be a cleanup. Use a block body (checked).
3. An inline callback is a new function each render, so React calls the
   old cleanup and the new callback on every render. With the compiler on
   it is memoized; otherwise keep the work cheap or define the callback
   outside the render path.
4. StrictMode calls ref callbacks an extra time on mount in development,
   to show a missing cleanup.
5. For a list of nodes, keep a `Map` in a ref and add and remove entries
   in the callback and its cleanup, keyed by item id.

## Passing and exposing refs

1. `ref` is a regular prop of function components in React 19. Wrap
   nothing in `forwardRef`; destructure `ref` and put it on the element.
2. Expose a ref from a component that wraps one element a caller may need
   to focus or measure (an input, a button). A composite widget exposes
   behaviour through props instead.
3. `useImperativeHandle(ref, () => ({ focus, scrollToEnd }))` limits what
   the caller can do to named methods. Use it only for imperative
   behaviour that props cannot express (focus, scroll, play, select).
   Never expose methods such as `open()` or `setValue()`: that is state,
   and belongs in props.
4. Fragment refs are stable since 19.3: a `ref` on a `<Fragment>` gives a
   `FragmentInstance` with `addEventListener`, `focus`, `focusLast`,
   `blur`, `observeUsing` (an `IntersectionObserver` or
   `ResizeObserver`) and `getClientRects` over the fragment's children.
   Use it for a component that renders siblings with no common parent;
   prefer a ref on a real element when there is one.

## Focus and scrolling

1. Move focus in the event handler when the element is already there, and
   in an effect when it is new: in the handler its ref is still `null`.
   Moving focus during render is a side effect.
2. When new content replaces the current one (a dialog opens, a step of
   a wizard changes, a route changes), focus its heading or first field.
   See [accessibility.md](accessibility.md).
3. `scrollIntoView` on a node from a ref after a state change needs the
   DOM to be updated first: do it in an effect that depends on the
   change, or in a ref callback of the new node.

## Portals and `flushSync`

1. `createPortal(children, container)` renders into another DOM node
   (a layer at the end of `body`) while staying in the React tree:
   context, events and state flow as if it were in place. Dialogs,
   popovers and toasts use it. Base UI popups have their own `Portal`
   part (`Dialog.Portal` in 1.10.0); use it instead of another portal.
2. React events bubble through the React tree, not the DOM tree. A click
   inside a portal reaches `onClick` handlers of its React parents, even
   though its DOM parent is `body`.
3. `flushSync(() => setState(...))` commits an update at once so the next
   line sees the new DOM. It is slow and defeats batching. Use it only for
   a browser API that must read the DOM in the same task (for example
   scrolling to a newly added item before printing). Never use it to read
   new state; state is computed, not read back.
