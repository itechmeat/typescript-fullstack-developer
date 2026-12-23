# Typing component props

Read this when typing a wrapper, a composite part, a value, an event
handler or a `render` function. Checked against `@base-ui/react` 1.10.0
and TypeScript 7.1.2 under `strict`, `exactOptionalPropertyTypes`,
`noUncheckedIndexedAccess` and `verbatimModuleSyntax`. Compiler options
themselves are the topic `typescript`.

## Contents

- Namespaces: `Props`, `State`, events
- Wrapper props
- Composite parts
- Own props under `exactOptionalPropertyTypes`
- Generic values
- Change handlers and reasons
- `render` functions
- Components with `useRender`
- Things TypeScript does not check

## Namespaces: `Props`, `State`, events

Every part is a namespace with its types:

| Type | Example | Use |
| --- | --- | --- |
| `Part.Props` | `Dialog.Popup.Props` | The props of a wrapper |
| `Part.State` | `Popover.Positioner.State` | The argument of `className`, `style` and `render` functions |
| `Root.ChangeEventDetails` | `Dialog.Root.ChangeEventDetails` | The second argument of change handlers |
| `Root.ChangeEventReason` | `Dialog.Root.ChangeEventReason` | The union of reasons |
| `Root.Actions` | `Dialog.Root.Actions` | The shape behind `actionsRef` |
| Others | `Toast.Root.ToastObject`, `Form.Values` | Documented on each page |

Import the namespace as a value-and-type name:
`import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"`, then
`DialogPrimitive.Popup.Props`. It is a real export, so it works under
`verbatimModuleSyntax` without `import type`.

## Wrapper props

```tsx
export function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) { ... }
```

1. **Type the wrapper with the part's `Props`, not with
   `ComponentProps<"h2">`.** The part's props include `render`, the
   function forms of `className` and `style`, and Base UI's handler
   signature with `preventBaseUIHandler`.
2. **`className` is a union**: `string | ((state: State) => string |
   undefined) | undefined`. Joining it needs `withClass`
   (component-anatomy.md); a template string compiles and is wrong.
3. **Export the props type** from the folder (`ButtonProps`,
   `DialogContentProps`) so callers extend it instead of rebuilding it.
4. **Plain layout parts** (`DialogHeader`) are typed `ComponentProps<"div">`;
   their `className` is a plain string.

## Composite parts

A shadcn content part takes the popup's props plus the positioner's
placement props:

```tsx
type PositionProps = Pick<
  SelectPrimitive.Positioner.Props,
  "align" | "alignOffset" | "side" | "sideOffset" | "alignItemWithTrigger"
>;

export function SelectContent({ side = "bottom", sideOffset = 4, align = "center", alignOffset = 0,
  alignItemWithTrigger = true, className, children, ...props }: SelectPrimitive.Popup.Props & PositionProps) { ... }
```

`Pick` keeps the exact types and documentation of the positioner's props.
Destructure the picked props so they do not reach the popup.

## Own props under `exactOptionalPropertyTypes`

```ts
export type ButtonProps = ButtonPrimitive.Props & {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
};
```

1. **Write `?: T | undefined`.** Under `exactOptionalPropertyTypes` a
   caller that forwards its own optional prop (`variant={props.variant}`)
   passes `undefined`, which `?: T` refuses. Base UI's own props are
   declared this way in 1.10.0, which is why spreading them works.
2. **Derive unions from a `const` tuple** (`buttonVariants`) so the values
   exist at run time for tests and stories.
3. Optional callbacks a wrapper passes on conditionally are spread:
   `{...(onOpenChange === undefined ? {} : { onOpenChange })}`.

## Generic values

`Select.Root`, `Combobox.Root`, `RadioGroup` and others are generic in
their value:

```tsx
type Plan = "free" | "pro";
const [plan, setPlan] = useState<Plan | null>("free");

<Select.Root<Plan> value={plan} onValueChange={(next) => setPlan(next)}>...</Select.Root>
// <Select.Root<Plan> defaultValue="team" />  is a type error (checked with @ts-expect-error)
```

1. **Give the type argument** when the value is a union of literals;
   inference from `defaultValue` alone widens to `string`.
2. **A single select's handler receives `Value | null`.** Keep `null` in
   the state type, not `undefined`.
3. **Export a root as it is** (`export const Select = SelectPrimitive.Root`)
   to keep the generic. A function wrapper must be generic itself to keep
   it.

## Change handlers and reasons

```ts
export type DialogOpenChangeHandler = NonNullable<DialogPrimitive.Root.Props["onOpenChange"]>;

const onOpenChange: DialogOpenChangeHandler = (open, details) => {
  if (details.reason === "outside-press") details.cancel();
};
```

1. **The reason is a closed union**, so `details.reason === "outside-click"`
   is an error. The details object is a union per reason, and narrowing on
   `reason` also narrows `details.event` (`KeyboardEvent` for
   `"escape-key"`).
2. **Read handler types from the props** (`Props["onOpenChange"]`), so a
   test's `vi.fn<DialogOpenChangeHandler>()` is checked too.

## `render` functions

```tsx
<Popover.Positioner render={(props, state) => <div {...props} data-where={state.side} />} />
```

**Let the parameters be inferred.** The first parameter is HTML props, not
the part's props: the handbook's example annotates it as
`Popover.Positioner.Props`, and that annotation does not compile in 1.10.0
(the part's `className` union is not an HTML `className`). The state is
`Part.State`.

## Components with `useRender`

```ts
interface TextProps extends useRender.ComponentProps<"p"> {
  readonly tone?: "muted" | "default" | undefined;
}
```

`useRender.ComponentProps<Tag>` is the public props type with `render`;
`useRender.ElementProps<Tag>` is the element's own props without it.
`mergeProps<"p">(...)` types the merge by tag.

## Things TypeScript does not check

1. **Attributes with a hyphen on components.** `data-slot` on `Dialog.Root`
   compiles and goes nowhere (roots render no element). `aria-*` typos on
   components compile too.
2. **CSS Module class names.** `styles.titel` has the type of a correct name
   (`string | undefined` under `noUncheckedIndexedAccess`) and is `undefined`
   at run time (topic `vite`).
3. **Data attributes and CSS variables in CSS.** A wrong
   `[data-higlighted]` is found only by
   `scripts/shadcn-base-ui/style-hooks-check.ts`.
4. **Required parts of a popup.** A missing `Portal` or `Positioner`
   compiles and throws at run time (overlays.md); the audit script reports it.
