# The anatomy of a component: parts, styles, index

Read this when creating a component folder, wrapping Base UI parts in the
shadcn API, adding variants, or merging class names. Checked against
`@base-ui/react` 1.10.0 and React 19.3.1. The templates
`templates/shadcn-base-ui/button/` and `templates/shadcn-base-ui/dialog/`
are the complete examples.

## Contents

- The folder
- One wrapper per part
- Flat names and composite parts
- `data-slot`
- Variants are data attributes
- Joining class names
- A component that is not a Base UI part
- What not to put in a component

## The folder

```
dialog/
  Dialog.tsx              the parts, one exported function each
  dialog.module.css       the styles of those parts, nothing else
  index.ts                the exports callers may use
  Dialog.browser.test.tsx the behaviour, by role
```

1. **The CSS Module belongs to the folder.** Only `Dialog.tsx` imports
   `dialog.module.css`. Another component that needs the same look gets its
   own class reading the same tokens, or renders the Dialog parts.
2. **`index.ts` is the contract.** It re-exports the parts and their prop
   types. Renaming a file inside the folder changes no import elsewhere.
3. **The test sits in the folder** and imports from `./index.ts`, so it
   tests what callers get.

## One wrapper per part

Each Base UI part gets one wrapper with the shadcn name. The wrapper
types its props as the part's props, sets `data-slot`, joins its class, and
spreads the rest:

```tsx
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { withClass } from "../class-name.ts";
import styles from "./dialog.module.css";

export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={withClass(styles.title, className)} {...props} />;
}
```

1. **Import the namespace under an alias** (`Dialog as DialogPrimitive`),
   because the wrapper takes the plain name.
2. **Spread `props` last.** A caller's `data-slot`, `id` or handler then
   reaches the part. The class is the exception: it is joined, not
   replaced.
3. **No `forwardRef`.** In React 19 `ref` is a prop; spreading `props`
   passes it to the part, and Base UI puts it on the element.
4. **Defaults of shadcn stay defaults.** `showCloseButton = true`,
   `sideOffset = 4`, `variant = "default"`: code written against the
   shadcn docs keeps working.

## Flat names and composite parts

shadcn exports flat names (`DialogContent`, not `Dialog.Content`), and
some of them assemble several Base UI parts:

| shadcn part | Base UI parts inside |
| --- | --- |
| `DialogContent` | `Dialog.Portal`, `Dialog.Backdrop`, `Dialog.Popup`, a `Dialog.Close` |
| `PopoverContent`, `TooltipContent` | `Portal`, `Positioner`, `Popup` |
| `SelectContent` | `Select.Portal`, `Select.Positioner`, `Select.Popup`, `Select.List` |
| `DialogHeader`, `DialogFooter` | plain `div`s for layout |

1. **Position props move to the composite.** `PopoverContent` takes
   `side`, `align`, `sideOffset`, `alignOffset` and passes them to the
   `Positioner`; the rest go to the `Popup`. Type it as
   `Popover.Popup.Props & Pick<Popover.Positioner.Props, "side" | "align" | "sideOffset" | "alignOffset">`
   (typing.md).
2. **Export the inner parts too** (`DialogPortal`, `DialogOverlay`) for the
   rare caller that needs another layout.
3. **A root without an element** (`Select.Root`) may be exported as it is,
   `export const Select = SelectPrimitive.Root;`, which keeps its
   generic value type. Wrapping it in a function loses the generic unless
   the function is generic too.

## `data-slot`

Every part sets `data-slot="<component>-<part>"`, as shadcn does
(`dialog-content`, `select-item`).

1. **It is the stable hook between components.** A field selects a nested
   button as `[data-slot="button"]`; a test finds the backdrop the same
   way. A Button rendered through another part carries that part's slot
   (`dialog-trigger`, `dialog-close`), so list those slots too. A generated CSS Module class name changes between builds and tools.
2. **It is not a style hook inside the component.** The module styles its
   own parts by their classes.
3. **Roots get none.** `Dialog.Root`, `Popover.Root` and `Select.Root`
   render no element (their props have no `className` and no `render`), so
   a `data-slot` there goes nowhere. TypeScript does not refuse it, because
   attributes with a hyphen are not checked on components.

## Variants are data attributes

shadcn builds a class string per variant. Here the variant is an attribute
and the module has one block per value:

```tsx
<ButtonPrimitive data-slot="button" data-variant={variant} data-size={size} className={withClass(styles.root, className)} {...props} />
```

```css
.root:where([data-variant="outline"]) {   /* as light as one class: a caller's token wins */
  --button-bg: var(--background);
  --button-border: var(--border);
}
```

1. **A variant changes component tokens, not rules.** The root rule reads
   `--button-bg`; each variant block sets it. Adding a variant is one block.
2. **The variant list is a `const` tuple** (`buttonVariants`) and the type
   is derived from it, so a story or a test can loop over every value. It
   lives in its own module (`templates/shadcn-base-ui/button/button-variants.ts`):
   a component file that also exports an array loses fast refresh, and the
   React rules of the linter report it (`react/only-export-components`).
3. **The attribute is visible in the DOM**, so a test asserts
   `data-variant="outline"` without knowing a class name.

## Joining class names

A Base UI part accepts `className` as a string or as a function of the
part's state: `className={(state) => state.open ? "on" : undefined}`.
A wrapper that writes `` `${styles.root} ${className}` `` turns the
function into the text of its source and the caller's class is lost with
no error.

Copy `templates/shadcn-base-ui/class-name.ts` and use `withClass(own,
theirs)`:

1. A string or nothing from the caller gives a string.
2. A function gives a function that joins the wrapper's class with the
   function's result for the current state.
3. On a plain element (`div`) both sides are strings and so is the
   result, which the overloads of `withClass` keep in the type.

`mergeClassNames` from `@base-ui/react/merge-props` takes strings only, so
it does not cover the function form. `style` has the same two forms; a
wrapper that sets its own `style` must handle both the same way.

## A component that is not a Base UI part

A component with no Base UI part behind it (a card, a badge, a heading)
that should still accept `render` is built with `useRender`
(composition.md). Its `state` becomes data attributes:

```tsx
useRender({ defaultTagName: "span", render, props: mergeProps<"span">({ className: styles.root }, props), state: { tone } });
// renders <span data-tone="muted" class="...">
```

That gives the same variant mechanism as the Base UI parts.

## What not to put in a component

1. **No data loading, no routing.** A component receives values and
   reports changes; the screen that uses it loads data (topic `react`).
2. **No global CSS.** No `:root`, no `.dark`, no element selectors in a
   module. Tokens and base rules live in the global stylesheet.
3. **No `"use client"`.** It does nothing in a Vite app (topic `react`);
   generated code carries it for other frameworks.
4. **No icon library inside the parts.** An inline `svg` with
   `aria-hidden="true"` or an icon passed in as a child keeps the
   component free of a dependency the product may not use.
