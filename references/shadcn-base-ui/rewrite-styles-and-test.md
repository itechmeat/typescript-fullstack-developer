# Walkthrough, second half: the CSS Module, the test, the checks

Read this after steps 1 to 3 in
[rewrite-walkthrough.md](rewrite-walkthrough.md), which list what the
reference does and write the parts.

## Contents

- Step 4: write the CSS Module
- Step 5: write the test
- Step 6: run the checks
- What changed, in one table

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
    overflow-y: auto;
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
"apple" (popups.md).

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
