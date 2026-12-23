# Popover, menu, select, combobox, tooltip

Read this when building or reviewing one of these five. The anatomy they
share, portals, focus and positioning are in [overlays.md](overlays.md): read
it first. Checked against `@base-ui/react` 1.10.0 in Chromium.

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
   not scroll or react while it is open. Opened by touch, the page still
   scrolls unless the popup nearly fills the width of the screen. Menus opened
   by hover are never modal.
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
   groups with `Select.GroupLabel` and separators are optional parts. shadcn's `SelectLabel` is the group label.
6. `multiple` on the root selects several values.

## Combobox and autocomplete

1. **Combobox** is an input that filters a list of `items` and picks one
   of them (or several with `multiple`): the input has `role="combobox"`,
   the list `role="listbox"`. Typing "an" over Apple, Banana, Cherry left
   Banana (checked).
2. It does not accept free text. For a search box whose text is the value,
   use **Autocomplete**. For a button that opens a list with a search field
   inside, use a filterable **Select**: the root inside
   `Select.FilterProvider`, without which `Select.Input` throws. It is a
   preview in 1.10.0 ([releases.md](releases.md)).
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
