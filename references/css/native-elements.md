# Components the platform gives for free

Read this when building a modal, a menu or a tooltip without a component
library, an FAQ or disclosure, a select, a form control, or anything that
must sit next to its trigger. The accordion template is
`templates/css/accordion/`. Behaviour was run in Chromium 161 and Firefox
162 on 2026-12-21, menu width and tooltips on 2026-12-26; attribute values are from MDN; support is from
web-features 3.51.0. In a project with Base UI, its parts are the default
for menus, selects and dialogs (topic `shadcn-base-ui`); this file covers
the native elements and how to style them.

## Contents

- Dialog
- Popover
- Opening without a script: invoker commands
- Anchor positioning
- Disclosure and accordion: details
- Select
- Form controls
- Focus on native elements

## Dialog

```html
<dialog id="confirm" aria-labelledby="confirm-title" closedby="any">
  <h2 id="confirm-title">Delete the file?</h2>
  <form method="dialog"><button value="cancel">Cancel</button><button value="ok">Delete</button></form>
</dialog>
```

What `showModal()` gave in both engines, with no code of the page:

1. **Focus moves into the dialog** and **returns to the opener** on close.
2. **Escape closes it.**
3. **The page behind is inert**, and the dialog sits in the top layer: no
   `z-index`, no portal.
4. **`closedby="any"`** also closes it on a click outside. MDN: `none` (only
   the page's own controls), `closerequest` (also Escape and the back
   gesture), `any` (also a click outside). Baseline newly available since
   2026-12-14; without it a modal dialog behaves as `closerequest`.
5. **`<form method="dialog">`** closes the dialog and sets `returnValue` to
   the button's value (checked), without sending a request.

Style it:

```css
.dialog {
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--popover);
  color: var(--popover-foreground);
  max-inline-size: min(32rem, 100% - 2 * var(--space-m));
  &::backdrop { background: var(--overlay); }
}
html { scrollbar-gutter: stable; } /* always, or the page moves when the dialog opens */
html:has(dialog:modal) { overflow: hidden; }
```

Every dialog has a visible title wired with `aria-labelledby`.

## Popover

`<div popover>` with `<button popovertarget="id">` gives a menu or a panel
in the top layer, light dismiss (a click outside or Escape) and focus
handling, without a script. MDN:

| Value | Light dismiss | Closes other popovers |
| --- | --- | --- |
| `auto` (default) | Yes | Other `auto` popovers that are not its ancestors |
| `hint` | Yes | Other `hint` popovers; never `auto` ones |
| `manual` | No | No |

1. A click outside closed an `auto` popover in both engines.
2. `popover` is Baseline newly available (2025-01-27); `popover="hint"`
   newly available since 2026-12-14. A tooltip that must work everywhere
   uses a library, or `manual` with its own Escape: an `auto` one closes an
   open menu.
3. **A tooltip never holds the only name of a control.** Hover and focus
   tooltips are not reachable on touch.
4. **Set `display` only under `:popover-open`.** A plain `display: grid` on
   the popover shows it while it is closed (Chromium 161).
5. **A choice in the menu does not close it.** Close it in the handler with
   `hidePopover()`, or with `popovertargetaction="hide"` on the item.

## Opening without a script: invoker commands

```html
<button commandfor="confirm" command="show-modal">Delete</button>
```

Commands: `show-modal`, `close`, `request-close`, `show-popover`,
`hide-popover`, `toggle-popover`, and custom ones that start with `--` and
fire a `command` event on the target. Clicking such a button opened the
dialog as modal in both engines. Baseline newly available (2025-12-12):
until it is widely available, keep a click handler as the fallback for a
dialog, or use `popovertarget` for popovers, which is older.

The React types (`@types/react` 19.3.4) have neither attribute;
`templates/css/react-css.d.ts` adds them.

## Anchor positioning

A popover opened by `popovertarget` is anchored to its button without an
`anchor-name`:

```css
@supports (position-area: block-end) {
  .menu[popover] {
    margin: 0;
    margin-block-start: var(--space-2xs);
    position-area: block-end span-inline-end;
    position-try-fallbacks: flip-block;
    min-inline-size: anchor-size(inline); /* at least as wide as the button */
  }
  .tooltip[popover] { margin: 0; margin-block: var(--space-3xs); position-area: block-start; position-try-fallbacks: flip-block; }
}
```

1. Checked in both engines: the menu opened under its button, aligned to its
   start; near the bottom of the viewport `flip-block` put it above.
2. **An explicit anchor** for other cases: `anchor-name: --trigger` on the
   anchor, `position-anchor: --trigger` on the positioned element, then
   `position-area` or `anchor()` in its insets. Names are global; give a
   component root `anchor-scope: --trigger` when it appears more than once.
3. **Anchor positioning is Baseline newly available since 2026-12-08**
   (Safari 27, Firefox 162). Keep it inside `@supports`. Without it a
   popover opens centred in the viewport by the browser's default styles,
   (checked: an unpositioned popover sat in the middle of the viewport in
   both engines). That works as a fallback for menus; a tooltip should then
   not render at all.
4. **A popover opened from a script has no implicit anchor**: pass it,
   `menu.showPopover({ source: button })` (it then opened under the button
   in both engines), or use an explicit anchor.
5. **As wide as its trigger**: `min-inline-size: anchor-size(inline)`. A button of
   220 px gave a menu of 220 px, and a longer option still widened it. With
   `inline-size` it never widens, and an option that cannot wrap ran out of it.
6. **A list longer than the room**: `max-block-size: 100%; overflow: auto` ends the
   menu at the edge of the window. It then never flips, and under a low button
   70 px were left; `position-try-order: most-block-size` took the side with more room,
   for a short menu too, which then opens upwards although it fits below.
7. **A tooltip stays on screen by itself**: `position-area: block-start` centred it over
   the trigger and pushed it inwards at the edge. Centred with `translate: -50%` it
   ran 75 px out of the window.
8. **`anchor()` in an inset needs `position-anchor: auto`** for the implicit anchor.
   Without it the popover sat in the corner; `position-area` does not need it.
9. A marker that travels to the active tab: [motion-design.md](motion-design.md).

## Disclosure and accordion: details

```html
<details name="faq"><summary>Is parking included?</summary><div>One space.</div></details>
```

1. **`<details>` gives the toggle, the keyboard (Enter on the summary
   opened it in both engines) and find-in-page.** Do not rebuild it with buttons and
   `hidden`.
2. **The same `name` makes a group exclusive**: opening one closed the
   other in both engines. Baseline newly available (2024-09-03); without it
   several items can be open, which is a finished result.
3. **Animating the height** needs `::details-content` (newly available,
   2025-09-16) and `interpolate-size: allow-keywords` (Chromium only on
   2026-12-21). `templates/css/accordion/accordion.module.css` does it as an
   enhancement: elsewhere the item opens at once.
4. **Padding goes on an element inside**, never on `::details-content`:
   there it stays visible when closed.
5. **Hide the marker** with `list-style: none` on the summary and
   `::-webkit-details-marker { display: none; }` for WebKit, then draw your
   own, which turns on `[open]`.
6. Checked in `templates/css/accordion/Accordion.browser.test.tsx`
   (Chromium and Firefox): exclusive opening, Enter opens an item, a group
   without the name keeps several open.

## Select

1. **The native `<select>`** is the default outside a component library:
   keyboard and screen readers work with it as they are. Style the closed
   control (border, padding, radius, colours); `color-scheme` styles its
   picker for dark mode.
2. **Customizable select**: `appearance: base-select` on the `<select>` and
   on `::picker(select)` (both need it, MDN) opts in to a fully stylable
   picker, with `::picker-icon`, `::checkmark` and `<selectedcontent>`.
   On 2026-12-21 it was in Chrome 135 and later and Safari 27, not in
   Firefox: there the same markup is a normal select. Use it only as an
   enhancement of a select that works without it.

```css
.select,
.select::picker(select) { appearance: base-select; }
```

## Form controls

1. **`accent-color: var(--primary)`** colours checkboxes, radios, range and
   progress without rebuilding them. Not in every core browser on
   2026-12-21 (limited availability); without it the controls keep the
   platform colour, which is fine.
2. **`field-sizing: content`** lets a textarea grow with its text; bound it
   with `inline-size: 100%; min-block-size: 3lh; max-block-size: 12lh` (without
   an inline size an empty one shrinks to a few pixels). Baseline newly
   available (2026-06-16); without it the textarea keeps its size and
   scrolls.
3. **`appearance: none`** on a checkbox or radio removes the platform look
   entirely; then the component must draw checked, indeterminate,
   disabled, focus and forced-colours states itself. Prefer `accent-color`.
4. **Controls inherit no font by default**: the reset sets `font: inherit`
   on inputs, buttons, textareas and selects.
5. **Errors with `:user-invalid`** (see
   [selectors-and-state.md](selectors-and-state.md)).

## Focus on native elements

The base `:focus-visible` ring of `templates/css/reset.css` covers
`summary`, buttons, links and inputs. Inside a dialog or popover the ring
must contrast with the popup's surface, not the page's (see
[accessibility.md](accessibility.md)).
