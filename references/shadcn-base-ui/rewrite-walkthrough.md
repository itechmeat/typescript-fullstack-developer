# Walkthrough: rewriting a shadcn component onto Base UI with a CSS Module

Read this before porting any component from shadcn reference code (or
from a Radix-based codebase). It walks one real case, the shadcn Select of
the base style printed by CLI 4.24.1, to a component of this topic. The
result below was compiled under the strict configuration and tested in
Chromium against `@base-ui/react` 1.10.0: label, value label, keyboard
choice and the submitted form value.

Steps 4 to 6 (the CSS Module, the test, the checks) and the table of what
changed are in [rewrite-styles-and-test.md](rewrite-styles-and-test.md).

## Contents

- Step 1: read the reference, list what it does
- Step 2: sort every line into keep, replace, drop
- Step 3: write the parts

## Step 1: read the reference, list what it does

In the scratch reference project (setup.md):

```bash
bunx shadcn@4.24.1 view select
```

Write down the anatomy and the API it exposes, not its classes:

1. Exports: `Select` (the root), `SelectTrigger` (with a `size` of `"sm"
   | "default"` and a chevron icon), `SelectValue`, `SelectContent`,
   `SelectGroup`, `SelectLabel`, `SelectItem` (text plus a check
   indicator), `SelectSeparator`, two scroll buttons.
2. `SelectContent` assembles `Portal`, `Positioner`, `Popup` and `List`,
   and takes `side = "bottom"`, `sideOffset = 4`, `align = "center"`,
   `alignOffset = 0`, `alignItemWithTrigger = true`.
3. `SelectLabel` wraps `Select.GroupLabel`: it is a group heading, not the
   select's name.
4. Every part sets `data-slot`.

## Step 2: sort every line into keep, replace, drop

| In the reference | Decision |
| --- | --- |
| Part names, props, defaults, `data-slot` | Keep |
| `import { Select as SelectPrimitive } from "@base-ui/react/select"` | Keep |
| `cn(...)` with utility strings in every `className` | Replace with `withClass(styles.<part>, className)` |
| `data-size={size}` on the trigger | Keep; the module selects `[data-size="sm"]` |
| `className="isolate z-50"` on the positioner | Drop; the app root is isolated (setup.md) |
| Animation utility classes on the popup | Replace with a transition on the transition attributes |
| Icon placeholder component with five icon-library names | Replace with an inline `svg` with `aria-hidden="true"` |
| `"use client"` | Drop |
| Registry import paths (`@/registry/...`) | Drop |
| A hook that Base UI does not set (none here; the Tooltip has `data-[state=delayed-open]`) | Replace with the Base UI hook |

## Step 3: write the parts

```tsx
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { withClass } from "../class-name.ts";
import styles from "./select.module.css";

export const Select = SelectPrimitive.Root; // keeps the generic value type

export function SelectTrigger({
  className,
  size = "default",
  children,
  ...props
}: SelectPrimitive.Trigger.Props & { readonly size?: "sm" | "default" | undefined }) {
  return (
    <SelectPrimitive.Trigger data-slot="select-trigger" data-size={size} className={withClass(styles.trigger, className)} {...props}>
      {children}
      <SelectPrimitive.Icon className={styles.icon}>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="m4 6 4 4 4-4" />
        </svg>
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

type PositionProps = Pick<SelectPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger">;

export function SelectContent({ className, children, side = "bottom", sideOffset = 4, align = "center",
  alignOffset = 0, alignItemWithTrigger = true, ...props }: SelectPrimitive.Popup.Props & PositionProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner className={styles.positioner} side={side} sideOffset={sideOffset}
        align={align} alignOffset={alignOffset} alignItemWithTrigger={alignItemWithTrigger}>
        <SelectPrimitive.Popup data-slot="select-content" className={withClass(styles.popup, className)} {...props}>
          <SelectPrimitive.List className={styles.list}>{children}</SelectPrimitive.List>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

/** The heading of a group inside the popup, as in shadcn. The select's own name comes from FieldLabel. */
export function SelectLabel({ className, ...props }: SelectPrimitive.GroupLabel.Props) {
  return <SelectPrimitive.GroupLabel data-slot="select-label" className={withClass(styles.groupLabel, className)} {...props} />;
}

export function SelectItem({ className, children, ...props }: SelectPrimitive.Item.Props) {
  return (
    <SelectPrimitive.Item data-slot="select-item" className={withClass(styles.item, className)} {...props}>
      <SelectPrimitive.ItemText className={styles.itemText}>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className={styles.indicator}>
        <svg aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
          <path d="m3.5 8.5 3 3 6-7" />
        </svg>
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}
```

`SelectValue`, `SelectGroup` and `SelectSeparator` follow the pattern of
`SelectLabel`: one part, one class, `data-slot`. The scroll buttons are
`Select.ScrollUpArrow` and `Select.ScrollDownArrow` the same way, when a
long list needs them.
