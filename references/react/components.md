# Components: props, children and composition

Read this when writing the signature of a component, passing a ref,
deciding between a prop and a child, or reviewing a component that has
grown a long list of options. Checked against React 19.3.1 and
`@types/react` 19.3.4 under the strict TypeScript configuration of the
topic `typescript`.

## Contents

- Typing props
- Children and slots
- Refs are props
- Composition over configuration
- Render props
- Compound components
- Legacy forms to replace

## Typing props

1. **A plain function with a typed parameter.** Write
   `function Card({ title }: CardProps)`, not `const Card: FC<CardProps>`.
   A generic component cannot be written as an `FC` constant, and `FC`
   adds nothing the return type inference does not give.
2. **Props are read-only.** Mark fields `readonly` in shared components.
   A component that changes a prop object changes its parent's data
   during render, which breaks purity and the compiler's memoization.
3. **Optional props have defaults in the destructuring.**
   `function Badge({ tone = "plain" }: BadgeProps)`. `defaultProps` on a
   function component was removed in React 19: the defaults are no longer
   applied, and the type checker does not say so.
4. **Extend native props, do not retype them.** A wrapper of a native
   element takes `ComponentProps<"button">` plus its own fields, and
   spreads the rest onto the element. In `@types/react` 19.3,
   `ComponentProps<"button">` already contains `ref` (checked).

   ```tsx
   type ButtonProps = ComponentProps<"button"> & { readonly tone?: "plain" | "danger" };

   export function Button({ tone = "plain", type = "button", ...rest }: ButtonProps) {
     return <button type={type} data-tone={tone} {...rest} />;
   }
   ```

   The default `type = "button"` matters: a button inside a form submits
   by default, so a button meant for anything else submits the form.
5. **A closed set of variants is a union, not booleans.**
   `tone: "plain" | "danger" | "quiet"` instead of `danger?: boolean`
   and `quiet?: boolean`, which allow the meaningless pair.
6. **Events are named `on` plus what happened.** `onSelect(id)`, not
   `setSelected` or `handleClick`. The parent decides what it means.
7. **`ReactNode` for anything renderable**, `ReactElement` only when the
   component must read the element (rare, see "Legacy forms"). In
   `@types/react` 19 the global `JSX` namespace is gone: write
   `React.JSX.Element` or import `type JSX` from `react` (checked: a bare
   `JSX.Element` does not compile).
8. **Generic components** are plain generic functions:

   ```tsx
   interface ListProps<Item> {
     readonly items: readonly Item[];
     readonly getKey: (item: Item) => string;
     readonly children: (item: Item) => ReactNode;
   }
   export function List<Item>({ items, getKey, children }: ListProps<Item>) {
     return <ul>{items.map((item) => <li key={getKey(item)}>{children(item)}</li>)}</ul>;
   }
   ```

## Children and slots

1. `children: ReactNode` is the default slot. A layout, a card, a panel
   takes its content as children; it does not take `title`, `body`,
   `footerText` strings.
2. A second region is a named slot prop of type `ReactNode`:
   `<Panel actions={<Button>Save</Button>}>...</Panel>`. The caller
   decides what goes there, including a component the author never
   imagined.
3. Children passed from above do not re-render when the wrapper's own
   state changes: they were created by the parent. Moving a stateful
   wrapper around already-built children is the first fix for a subtree
   that renders too often.
4. Do not inspect or rewrite children (`Children.map`, `cloneElement`).
   The docs call `Children` uncommon and fragile: it sees elements, not
   what they render, so a wrapper component breaks it. Use slots, render
   props or context instead.

## Refs are props

1. In React 19 a function component receives `ref` as an ordinary prop.
   `forwardRef` is no longer needed and the docs say it will be
   deprecated. Destructure `ref` and pass it to the element.
2. Expose a ref only on a component that wraps one focusable or
   measurable element. A ref to a composite widget is a sign that state
   should be lifted instead. See [refs-and-dom.md](refs-and-dom.md).

## Composition over configuration

A component that grows a flag for every caller ends with props such as
`showHeader`, `headerVariant`, `hideCloseButton`, `renderFooterAsLink`.
Each flag doubles the states to test and none of them is ever removed.

| Need | Use | Not |
| --- | --- | --- |
| Arbitrary content in one region | `children` | `text`, `html`, `content` string props |
| Content in a second or third region | A `ReactNode` slot prop | A flag that switches built-in content |
| The caller must render with data the component owns | A render prop | A `variant` prop per caller |
| Several parts that share state and are arranged by the caller | Compound components with context | One component with a config object |
| A different element or component for the root | A `render` prop of the primitive (Base UI) | `as` strings and conditional tags |

Ask before adding a prop: could the caller pass the element instead? If
yes, take a slot.

## Render props

A render prop is a function prop that returns what to render, given
values the component owns. Use it when the caller needs data that only
the component has, such as the item of a list or the state of an error
boundary (`fallback={({ error, reset }) => ...}` in
`templates/react/ErrorBoundary.tsx`). A render prop that only returns
static content is a slot; pass the element instead.

## Compound components

Several components that form one widget and share state through a
context: `Tabs.Root`, `Tabs.List`, `Tabs.Tab`, `Tabs.Panel`. The caller
arranges the parts and adds its own elements between them; the root
owns the state. The Base UI primitives of the topic `shadcn-base-ui` are
built this way (`Dialog.Root`, `Dialog.Trigger`, `Dialog.Popup` and
more in `@base-ui/react` 1.10.0), so wrap their parts instead of hiding
them behind one configurable component.

```tsx
const TabsContext = createContext<{ readonly selected: string; readonly select: (id: string) => void } | null>(null);

function useTabs() {
  const value = use(TabsContext);
  if (value === null) throw new Error("Tabs parts must be inside <Tabs>");
  return value;
}

export function Tabs({ initial, children }: { readonly initial: string; readonly children: ReactNode }) {
  const [selected, select] = useState(initial);
  return <TabsContext value={{ selected, select }}>{children}</TabsContext>;
}

export function Tab({ id, children }: { readonly id: string; readonly children: ReactNode }) {
  const { selected, select } = useTabs();
  return (
    <button type="button" role="tab" aria-selected={selected === id} onClick={() => select(id)}>
      {children}
    </button>
  );
}
```

1. The context default is `null` and the hook throws a message that names
   the missing parent. A default object would hide the mistake.
2. Render the context itself as the provider: `<TabsContext value>`.
   `<TabsContext.Provider>` is the form before React 19.
3. The context value object is new on every render of the root. With the
   compiler on it is memoized; without it, only the parts re-render, which
   is the intended audience anyway.
4. For a real tab widget use the primitive: arrow-key movement, ids and
   ARIA wiring are already done there. The example shows the shape only.

## Legacy forms to replace

`scripts/react/react-scan.ts` reports each of these.

| Written from memory | In React 19.3 | Status |
| --- | --- | --- |
| `forwardRef((props, ref) => ...)` | `ref` as a prop | No longer needed; to be deprecated |
| `<Ctx.Provider value>` | `<Ctx value>` | Legacy form |
| `Component.defaultProps = ...` on a function | Default values in the destructuring | Removed for functions in 19 |
| `propTypes` | TypeScript types | Removed in 19 |
| `useFormState` from `react-dom` | `useActionState` from `react` | Renamed; warns in development |
| `ReactDOM.render`, `hydrate`, `unmountComponentAtNode`, `findDOMNode` | `createRoot`, `hydrateRoot`, `root.unmount()`, a ref | Removed in 19 |
| `act` from `react-dom/test-utils` | `act` from `react`, or the test library | Deprecated, warns; the rest of that module was removed in 19 |
| String refs `ref="input"` | `useRef` or a ref callback | Removed in 19 |
| `cloneElement` to inject props | A slot, a render prop or context | Legacy API |
| `const X: FC<Props>` | `function X(props: Props)` | Works; not the default here |
