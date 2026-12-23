# Composition: the `render` prop, `mergeProps` and `useRender`

Read this when a Base UI part must render the project's own component, a
different element, or several Base UI behaviours on one element, and when
a component of the project should accept `render` itself. Checked against
`@base-ui/react` 1.10.0 and React 19.3.1.

## Contents

- `render` with an element
- How props merge
- Nesting behaviours on one element
- Changing the element
- Links
- `render` with a function
- `mergeProps`
- `useRender` for the project's components
- From Radix `asChild`

## `render` with an element

```tsx
<DialogTrigger render={<Button variant="outline" />}>Rename</DialogTrigger>
```

The trigger's behaviour (`aria-haspopup`, `aria-expanded`, click to open,
`data-popup-open`) lands on the element the `Button` renders. One element,
one tab stop.

1. **The rendered component must spread the props it receives onto its
   element and pass `ref` to it.** A wrapper of this topic does both (it
   spreads `props` last, and `ref` is a prop in React 19). A component
   that picks some props and drops the rest breaks the trigger silently.
2. **Children go on the part, not on the element**: `<DialogTrigger
   render={<Button />}>Rename</DialogTrigger>`.

## How props merge

When `render` gets an element, the part's props and the element's props
end up on one element:

| Prop | Result |
| --- | --- |
| `className` | Both, the render element's first |
| `style` | Merged; the render element's values win |
| Event handlers | Both run, the render element's first |
| `ref` | Both refs point to the element |
| Other attributes (`id`, `title`) | The render element's value wins |
| Component props (`disabled`) | Each part reads its own; the element's does not override the part's |

Calling `event.preventBaseUIHandler()` in a handler skips the handlers
that would run after it, including Base UI's own.

## Nesting behaviours on one element

A button that has a tooltip, opens a dialog and looks like the project's
Button is one element with three behaviours:

```tsx
<Dialog>
  <Tooltip.Root>
    <Tooltip.Trigger render={<DialogTrigger render={<Button size="icon" aria-label="Rename" />} />} />
    <Tooltip.Portal>...</Tooltip.Portal>
  </Tooltip.Root>
  <DialogContent>...</DialogContent>
</Dialog>
```

Nest `render` as deep as needed. Never wrap one trigger in another as
children: that makes a button inside a button, which is invalid HTML and
two tab stops.

## Changing the element

`render={<h2 />}` on `Accordion.Header` makes the heading fit the page's
outline. Change the element only for such a reason: each part renders the
element its behaviour needs.

When a button-like part (`Button`, a trigger, `Dialog.Close`) renders an
element that is not a native `<button>`, pass `nativeButton={false}`. Base
UI then adds `role="button"`, `tabIndex` and keyboard activation itself.
Checked with a `<span>` in 1.10.0: without the prop it got `type="button"`
and no role, Enter and Space did nothing, and development builds log
"A component that acts as a button expected a native <button>".

## Links

**Never render a link through a button part.** `Button`, `Close` parts and
triggers that open on press set `role="button"` with `nativeButton={false}`, and
without it log an error. `Tooltip.Trigger` and `PreviewCard.Trigger` do not: a
link rendered through these two stays a link. Checked in 1.10.0:

```tsx
<Button nativeButton={false} render={<a href="/docs" />}>Docs</Button>
// renders <a href="/docs" role="button" ...>: announced as a button
```

A link that looks like a button is a plain `<a>` (or the router's link
component) with the button's class and data attributes, as `ButtonLink` in
`templates/shadcn-base-ui/button/Button.tsx`. Menu entries that navigate
use `Menu.LinkItem`; navigation menus use `NavigationMenu.Link`, which
accept `render` for the router's link.

## `render` with a function

```tsx
<Switch.Thumb render={(props, state) => <span {...props}>{state.checked ? <OnIcon /> : <OffIcon />}</span>} />
```

1. **The function receives the props to spread and the part's state.**
   Props are not merged for you: spread `props`, and merge your own with
   `mergeProps` (below).
2. **Use it for output that depends on state** (another icon, another
   label). For styles, a data attribute selector does the same without a
   function.
3. **Let TypeScript infer the parameters.** The props are HTML props, not
   `Part.Props`; annotating them as `Popover.Positioner.Props` does not
   compile (typing.md).

## `mergeProps`

```ts
import { mergeProps } from "@base-ui/react/merge-props";
```

1. Rightmost wins for plain props; `className` strings join, rightmost
   first; `style` objects merge; handlers all run, rightmost first.
2. **Only the rightmost `ref` is kept.** The `render` prop keeps all refs,
   `mergeProps` does not: merge refs yourself or through `useRender`.
3. `mergeClassNames(ours, theirs)` joins two strings. Neither handles a
   `className` function: that is what `withClass` in
   `templates/shadcn-base-ui/class-name.ts` is for.

## `useRender` for the project's components

A component of the project that is not a Base UI part (a heading, a badge,
a card) gets the same `render` prop through `useRender`:

```tsx
import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import styles from "./text.module.css";

interface TextProps extends useRender.ComponentProps<"p"> {
  readonly tone?: "muted" | "default" | undefined;
}

export function Text({ render, tone = "default", ...props }: TextProps) {
  return useRender({
    defaultTagName: "p",
    render,
    props: mergeProps<"p">({ className: styles.root }, props),
    state: { tone },
  });
}

<Text render={<h2 />} tone="muted">Billing</Text>
// renders <h2 data-tone="muted" class="...">Billing</h2>
```

1. **`state` becomes data attributes** (`data-tone="muted"`), which the
   module selects, the same way Base UI's own parts expose state.
2. **`ref` needs no `forwardRef`** in React 19: it is in `props`. Pass an
   internal ref in the `ref` option to merge it with the caller's.

## From Radix `asChild`

| Radix | Base UI |
| --- | --- |
| `<Trigger asChild><Button /></Trigger>` | `<Trigger render={<Button />} />` |
| `<Slot>` in a component | `useRender` |
| `asChild` on a link | a plain link with the styles (see Links) |

`asChild` on a Base UI part is not an error in TypeScript when it comes
through a spread, and at run time it was checked to render the child
button inside the trigger's button. The audit script reports every
`asChild`.
