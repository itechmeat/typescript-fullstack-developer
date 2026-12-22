# Overlays: dialog, popover, menu, select, combobox, tooltip, toast

Read this when building or reviewing anything that opens above the page.
It covers the anatomy every popup shares, portals and stacking, focus,
positioning, and what is particular to each component. Checked against
`@base-ui/react` 1.10.0 in Chromium; roles and attributes below were read
from the rendered DOM.

## Contents

- The shared anatomy
- Portals and stacking
- Focus
- Positioning
- Dialog and alert dialog
- Popover
- Menu
- Select
- Combobox and autocomplete
- Tooltip
- Toast
- Choosing the component

## The shared anatomy

```
Root            state, no element
  Trigger       the button that opens it
  Portal        moves the popup to <body>
    Backdrop    optional, under the popup
    Positioner  anchored popups only: places the popup next to the trigger
      Popup     the box the user sees
        Arrow   optional, points at the trigger
```

1. **The parts are required, not optional decoration.** A popup outside
   its `Portal` throws "Base UI error #45: <Popover.Portal> is missing"
   and an anchored popup outside its `Positioner` throws error #46, both
   when the popup first opens. A test that never opens the popup does not
   see it; `scripts/shadcn-base-ui/component-audit.ts` does.
2. **Dialogs have no positioner**: they are placed by their own CSS.
3. **shadcn's `XContent` assembles Portal, Positioner (or Backdrop) and
   Popup**, and takes the positioning props (component-anatomy.md).

## Portals and stacking

1. **The portal goes to `<body>` by default.** `container` moves it, for
   a shadow root or a full-screen element.
2. **`isolation: isolate` on the app root** keeps every popup above the
   page (setup.md). Popups opened later sit above earlier ones by DOM
   order. A `z-index` on a popup is not needed; a large one starts a race
   with every other layer.
3. **`keepMounted` on the portal** keeps a closed popup in the DOM
   (hidden), for content that must stay mounted or for animation libraries
   (animation.md). By default a closed popup is removed.
4. **Events from a portaled popup still bubble through the React tree**
   to the root's ancestors, not through the DOM ancestors.

## Focus

Base UI moves focus; the component styles it (styling.md).

| Component | Focus on open | Focus on close |
| --- | --- | --- |
| Dialog, alert dialog | First tabbable element in the popup; the popup itself when opened by touch | The trigger (or the element focused before) |
| Popover | First tabbable element; the popup itself when there is none (checked) | The trigger |
| Menu | The first item when opened by keyboard (checked with ArrowDown) | The trigger |
| Select | The selected item (checked) | The trigger |
| Tooltip | Does not move focus | Does not move focus |

1. **`initialFocus` and `finalFocus`** on the popup override the defaults:
   a ref, `false` for no move, or a function of the interaction type
   (`"mouse"`, `"touch"`, `"pen"`, `"keyboard"`). Use them for a dialog
   whose first tabbable element is a destructive button: focus the safe one.
2. **Modal popups trap Tab.** A dialog keeps focus inside while open
   (checked by the template test); the page behind is inert to screen
   readers and the body scroll is locked (`overflow: hidden` on `<body>`,
   checked).
3. **Escape closes the topmost popup only**, and the event stops there
   unless `allowPropagation()` is called (state-and-events.md).

## Positioning

Props of every `Positioner`, defaults from the 1.10.0 types:

| Prop | Default | Use |
| --- | --- | --- |
| `side` | `"bottom"` | Preferred side; `"top"`, `"left"`, `"right"`, `"inline-start"`, `"inline-end"` |
| `align` | `"center"` | `"start"`, `"end"` |
| `sideOffset`, `alignOffset` | `0` | Gap in pixels, or a function of the measured sizes |
| `collisionPadding` | `5` | Distance kept from the edge |
| `collisionBoundary` | `"clipping-ancestors"` | What counts as the edge |
| `collisionAvoidance` | see the component page | `{ side: "flip" \| "shift" \| "none", align: "flip" \| "shift" \| "none", fallbackAxisSide }`; `flip` tries the opposite side, `shift` keeps the side and moves the popup into view |
| `sticky` | `false` | Keep the popup in view when the anchor scrolls away |
| `positionMethod` | `"absolute"` | `"fixed"` inside a fixed container |
| `arrowPadding` | `5` | Arrow distance from the popup's corners |
| `anchor` | the trigger | Another element, a ref, or a virtual element |

1. **The side actually used is `data-side`** on positioner and popup,
   after flipping. Slide animations and arrows read it.
2. **Size with the variables**: `max-block-size: var(--available-height)`
   and `min-inline-size: var(--anchor-width)` on the popup.
3. **shadcn's defaults** are `sideOffset = 4` and `align = "center"` on the
   content parts; keep them in the wrappers.

## Dialog and alert dialog

1. **Name**: `Dialog.Title` labels the popup (`aria-labelledby`) and
   `Dialog.Description` describes it. A dialog without a title has no
   name; hide the title visually if the design has none
   (`srOnly` in `templates/shadcn-base-ui/dialog/Dialog.tsx`).
2. **Closing**: Escape, an outside press, `Dialog.Close`, or the
   controlled `open`. `disablePointerDismissal` on the root stops the
   outside press; to stop it for one reason only, `cancel()` it.
3. **`modal`**: `true` by default (focus trap, scroll lock, no pointer
   interaction outside); `"trap-focus"` traps focus but leaves scroll and
   outside pointers alone; `false` is a non-modal panel. With `true` or
   `"trap-focus"`, render a `Dialog.Close` inside the popup: the 1.10.0
   types say touch screen readers have no other way out. The template's
   `DialogContent` renders one by default.
4. **Alert dialog** has `role="alertdialog"`, has no `modal` or
   `disablePointerDismissal` prop, and an outside press does not close it
   (checked); Escape and its `Close` do. Use it only for a decision the
   user must make, such as confirming a deletion.
5. **Nested dialogs** work by nesting roots. The parent gets
   `[data-nested-dialog-open]` and `--nested-dialogs`; a child's backdrop is
   not rendered, so the parent is not dimmed twice.
6. **A panel that slides in from an edge** is a positioned Dialog; a panel
   that must follow a swipe is `Drawer`.

## Popover

1. The popup has `role="dialog"`, the trigger `aria-haspopup="dialog"`
   and `aria-expanded` (checked). Title and description name and describe
   it like a dialog.
2. It is not modal by default (`modal` is `false`): Tab can leave it, and
   an outside press closes it. With `modal`, focus is trapped only when a
   `Popover.Close` is rendered inside the popup.
3. **`openOnHover`** on `Popover.Trigger` (with `delay`) opens it on hover
   as well as on press. This is the default for an info icon, instead of a
   tooltip: touch and screen reader users can still open it.

## Menu

1. Popup `role="menu"`, items `role="menuitem"`; the trigger has
   `aria-haspopup="menu"` (checked).
2. **Activate items with `onClick`.** The menu closes after a click by
   default (`closeOnClick` on the item); Enter on the highlighted item
   clicks it and focus returns to the trigger (checked).
3. Arrow keys move the highlight (`[data-highlighted]`, which also follows
   the pointer); `loopFocus` (on by default) wraps from the last item to
   the first.
4. `Menu.CheckboxItem`, `Menu.RadioGroup` with `Menu.RadioItem` keep
   their state like checkboxes and radios; `Menu.SubmenuRoot` and
   `Menu.SubmenuTrigger` nest menus; `Menu.LinkItem` navigates.
5. A menu is modal by default (`modal` on the root): the page behind does
   not scroll or react while it is open. Menus opened by hover are never
   modal.
6. `ContextMenu` opens the same parts at the pointer on right click or long
   press; `Menubar` holds several menus in a bar.

## Select

1. **Pass `items` to the root.** Without it, `Select.Value` shows the raw
   value: `defaultValue="pear"` rendered "pear"; with
   `items={[{ value: "pear", label: "Pear" }]}` it rendered "Pear"
   (checked). `items` is an array of `{ value, label }` objects or a record
   from value to label.
2. **Placeholder**: `<Select.Value placeholder="Pick a fruit" />`; the
   trigger and the value get `[data-placeholder]` while nothing is chosen.
3. **The popup overlaps the trigger by default** (`alignItemWithTrigger`
   on the positioner), so the chosen item sits over the trigger's text.
   Then `data-side="none"`, and `side` and `align` are ignored. It falls
   back to normal placement when opened by touch or when the viewport is
   too short. Set `alignItemWithTrigger={false}` for a dropdown below.
4. The trigger has `role="combobox"` and `aria-haspopup="listbox"`; the
   popup `role="listbox"`; items `role="option"` with `aria-selected`.
5. The list part is `Select.List` inside `Select.Popup`; scroll arrows,
   groups with `Select.GroupLabel`, separators and a filter input are
   optional parts. shadcn's `SelectLabel` is the group label.
6. `multiple` on the root selects several values.

## Combobox and autocomplete

1. **Combobox** is an input that filters a list of `items` and picks one
   of them (or several with `multiple`): the input has `role="combobox"`,
   the list `role="listbox"`. Typing "an" over Apple, Banana, Cherry left
   Banana (checked).
2. It does not accept free text. For a search box whose text is the value,
   use **Autocomplete**. For a button that opens a list with a search field
   inside, use a filterable **Select**.
3. `Combobox.List` takes a function child that renders each item;
   `Combobox.Empty` shows when nothing matches.
4. The item `value` is the item itself by default, so `value` and
   `onValueChange` see whole objects; the page shows how to store ids
   instead.

## Tooltip

1. **A tooltip is a visual hint only.** Its popup has no role and the
   trigger gets no `aria-describedby` (checked), and tooltips do not open
   on touch. The trigger needs its own name: an icon button with a tooltip
   "Bold" also has `aria-label="Bold"`.
2. **Delays**: `delay` on `Tooltip.Trigger` defaults to 600 ms,
   `closeDelay` to 0. `Tooltip.Provider` around a toolbar sets `delay` and
   `closeDelay` for all its tooltips, and `timeout` (400 ms) lets the next
   tooltip open at once after one closes.
3. Do not put anything interactive in a tooltip, and nothing the user must
   read: use a Popover.

## Toast

```tsx
<Toast.Provider>
  <App />
  <Toast.Portal>
    <Toast.Viewport>
      <ToastList />
    </Toast.Viewport>
  </Toast.Portal>
</Toast.Provider>

function ToastList() {
  const { toasts } = Toast.useToastManager();
  return toasts.map((toast) => (
    <Toast.Root key={toast.id} toast={toast}>
      <Toast.Content>
        <Toast.Title />
        <Toast.Description />
        <Toast.Close aria-label="Close">×</Toast.Close>
      </Toast.Content>
    </Toast.Root>
  ));
}

// anywhere below the provider:
const toastManager = Toast.useToastManager();
toastManager.add({ title: "Saved", description: "The project was renamed." });
```

1. **The viewport is a live region**: `role="region"`, `aria-live="polite"`,
   `aria-label="Notifications"` (checked). `priority: "high"` on a toast
   announces it urgently. F6 moves focus into the viewport and back.
2. **Defaults on the provider**: `timeout` 5000 ms (0 keeps a toast until
   closed), `limit` 3 visible toasts.
3. **Manager methods**: `add` (returns the id), `close(id)`, `update(id,
   options)`, `promise(promise, { loading, success, error })`.
4. **Outside React** (an API client), create one manager with
   `Toast.createToastManager()`, pass it to the provider's `toastManager`,
   and call its `add` from anywhere.
5. Stacking styles read `--toast-index`, `--toast-offset-y` and
   `--toast-height`, and `[data-expanded]` while the viewport is hovered or
   focused.
6. shadcn's toast is a third-party toast package, not Base UI. The rewrite
   uses `Toast` from Base UI: one primitive library, the same tokens, and a
   live region that is part of it.

## Choosing the component

| Need | Component |
| --- | --- |
| A task in a box that blocks the page | Dialog |
| A decision that must be made | Alert dialog |
| Content next to a trigger, page still usable | Popover |
| A list of actions | Menu |
| One value from a fixed list, button trigger | Select |
| One value from a long list, typed filter | Combobox |
| Free text with suggestions | Autocomplete |
| A short visual hint on hover or focus | Tooltip |
| A message that comes and goes | Toast |
| A panel that follows a swipe | Drawer |
