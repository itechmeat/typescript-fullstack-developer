# Walkthrough: rewriting a shadcn component onto Base UI with a CSS Module

Read this before porting any component from shadcn reference code (or
from a Radix-based codebase). It walks one real case, the shadcn Select of
the base style printed by CLI 4.24.1, to a component of this topic. The
result below was compiled under the strict configuration and tested in
Chromium against `@base-ui/react` 1.10.0: label, value label, keyboard
choice and the submitted form value.

## Contents

- Step 1: read the reference, list what it does
- Step 2: sort every line into keep, replace, drop
- Step 3: write the parts
- Step 4: write the CSS Module
- Step 5: write the test
- Step 6: run the checks
- What changed, in one table

## Step 1: read the reference, list what it does

In the scratch reference project (setup.md):

```bash
bunx shadcn@latest view select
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

## Step 4: write the CSS Module

Only tokens, only Base UI hooks and the component's own attributes. The
module starts with the order statement of the layers
([styling.md](styling.md)):

```css
@layer reset, tokens, base, components, utilities;

@layer components {
  .trigger {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    min-block-size: 2.25rem;
    padding-inline: 0.75rem;
    border: 1px solid var(--input);
    border-radius: var(--radius-md);
    color: var(--foreground);
    font: inherit;
    font-size: var(--step--1);

    &[data-size="sm"] { min-block-size: 2rem; }
    &[data-placeholder] { color: var(--muted-foreground); }
    &[data-disabled] { opacity: 0.5; }
  }

  .popup {
    min-inline-size: var(--anchor-width);
    max-block-size: var(--available-height);
    padding: 0.25rem;
    border: 1px solid var(--border);
    border-radius: var(--radius-md);
    background-color: var(--popover);
    color: var(--popover-foreground);
    box-shadow: var(--shadow-popup);
    transform-origin: var(--transform-origin);
    transition: opacity var(--duration-fast) var(--ease-out), scale var(--duration-fast) var(--ease-out);

    &[data-starting-style], &[data-ending-style] { opacity: 0; scale: 0.96; }
    /* Overlapping the trigger: fade only. */
    &[data-side="none"][data-starting-style], &[data-side="none"][data-ending-style] { scale: 1; }
  }

  .item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--radius-sm);

    /* The highlight shows the active item; the ring of the base layer stays
       as a transparent line that forced colours paint. */
    &:focus-visible { outline-color: transparent; }
    &[data-highlighted] { background-color: var(--accent); color: var(--accent-foreground); }
    &[data-disabled] { opacity: 0.5; }
  }
}
```

## Step 5: write the test

Label it through the field and choose by keyboard, as a user would:

```tsx
const fruits = [{ value: "apple", label: "Apple" }, { value: "pear", label: "Pear" }];

const screen = await render(
  <Form onFormSubmit={onFormSubmit}>
    <Field name="fruit">
      <FieldLabel>Fruit</FieldLabel>
      <Select items={fruits} defaultValue="apple">
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          {fruits.map((fruit) => <SelectItem key={fruit.value} value={fruit.value}>{fruit.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </Field>
    <button type="submit">Save</button>
  </Form>,
);
const trigger = screen.getByRole("combobox", { name: "Fruit" });
await expect.element(trigger).toHaveTextContent("Apple");
await trigger.click();
await expect.element(screen.getByRole("option", { name: "Apple" })).toHaveFocus();
await userEvent.keyboard("{ArrowDown}{Enter}");
await expect.element(trigger).toHaveTextContent("Pear");
await expect.element(trigger).toHaveFocus();
await screen.getByRole("button", { name: "Save" }).click();
await vi.waitFor(() => expect(onFormSubmit).toHaveBeenCalledWith({ fruit: "pear" }, expect.anything()));
```

`items` on the root is what makes the trigger show "Apple" instead of
"apple" (overlays.md).

## Step 6: run the checks

```bash
bun run typecheck
bun run test
bun <skill>/scripts/shadcn-base-ui/component-audit.ts src/components
bun <skill>/scripts/shadcn-base-ui/style-hooks-check.ts src/components
```

Then open it in the browser: keyboard only, light and dark, reduced
motion, and a narrow window where the popup must flip or shrink.

## What changed, in one table

| Aspect | shadcn reference | Rewrite |
| --- | --- | --- |
| Behaviour | Base UI Select | Base UI Select, unchanged |
| API | Part names, props, defaults | The same |
| Styles | Utility strings through `cn` | One CSS Module over tokens |
| Variants | Utility strings per size | `data-size` and one block per value |
| Stacking | `isolate z-50` on the positioner | Isolated app root, no `z-index` |
| Motion | Animation utility classes | Transition on the transition attributes |
| Icons | Placeholder for five icon libraries | Inline `svg`, `aria-hidden` |
| The select's name | Left to the caller | `FieldLabel` in a field, tested |

The same steps port a Radix component, with two more rows in step 2:
`asChild` becomes `render`, and every `data-state` selector becomes the
Base UI attribute of the part (styling.md).
