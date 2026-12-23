# Styling Base UI parts with CSS Modules

Read this when writing or reviewing the CSS Module of a component: which
hooks Base UI gives, how to select states, where measures come from, and
how rules are ordered. Checked against `@base-ui/react` 1.10.0 in
Chromium through Vitest browser mode. What Vite does with CSS Modules is
the topic `vite`.

## Contents

- The four style hooks
- State attributes
- CSS variables
- Hooks that do not exist
- Layers and specificity
- Focus, hover and touch
- Checking the hooks

## The four style hooks

| Hook | Use | Default here |
| --- | --- | --- |
| `className` on each part | Attach a class of the module | Always; one class per part |
| Data attributes on each part | Select a state: `[data-open]` | Every state |
| CSS variables on a part | Read a measure: `var(--available-height)` | Every size or origin that depends on the anchor |
| `style` (object or function of state) | Inline values | Only for a value computed at run time that no variable carries |

The function forms of `className` and `style` (`(state) => ...`) exist,
but a data attribute does the same in CSS without a render. Use the
function form only for a value CSS cannot select.

## State attributes

Base UI sets presence attributes (no value) on the part that has the
state, and a few with values. Each component page lists them per part
under "Data Attributes". The ones met most often:

| Attribute | On | Present when |
| --- | --- | --- |
| `data-open`, `data-closed` | Popups, backdrops, positioners, panels | Open or closed |
| `data-popup-open` | Triggers | Its popup is open |
| `data-starting-style`, `data-ending-style` | Popups, backdrops, panels, field errors | Entering, leaving (animation.md) |
| `data-highlighted` | Menu, select, combobox items | Keyboard or pointer highlight |
| `data-selected` | Select and combobox items | The chosen item |
| `data-checked`, `data-unchecked` | Checkbox, switch, radio | Checked or not |
| `data-pressed` | Toggles, triggers of an open popup (a plain `Button` has none: use `:active`) | Pressed |
| `data-disabled` | Most parts | Disabled, also with `focusableWhenDisabled` |
| `data-invalid`, `data-valid`, `data-touched`, `data-dirty`, `data-filled`, `data-focused` | Field parts and controls | Validation and interaction (forms.md) |
| `data-side`, `data-align` | Positioners and popups | The side and alignment actually used |
| `data-placeholder` | Select trigger and value | No value chosen |
| `data-nested-dialog-open` | Dialog popup | A child dialog is open |

1. **Select the part that carries the attribute.** `data-highlighted` is
   on the item, `data-popup-open` on the trigger, `data-open` on the popup.
   `.item[data-open]` matches nothing.
2. **`data-side` is the side after collision handling.** A popup asked to
   open at the bottom that flips up has `data-side="top"`. Style arrows and
   slide directions from it, never from the prop.
3. **A select that overlaps its trigger has `data-side="none"`** (the
   default `alignItemWithTrigger`). Do not slide it in from a side.

Seen on a Popover in the browser:

```html
<button aria-haspopup="dialog" aria-expanded="true" data-popup-open data-pressed>...</button>
<div role="presentation" data-open data-side="bottom" data-align="center"
     style="--available-width: 404px; --available-height: 862px; --anchor-width: 38px;
            --anchor-height: 21px; --transform-origin: 8px -8px; ...">
  <div role="dialog" data-open data-side="bottom" data-align="center">...</div>
</div>
```

## CSS variables

Positioners carry the measures of the anchor and the room around it:

```css
.positioner {
  /* nothing needed by default */
}

.popup {
  min-inline-size: var(--anchor-width);       /* a select or menu as wide as its trigger */
  max-block-size: var(--available-height);    /* never taller than the room left */
  overflow-y: auto;                           /* and scroll what does not fit */
  transform-origin: var(--transform-origin);  /* scale from the anchor */
}
```

1. **The variables are set on the positioner and inherited by the popup**;
   reading them on the popup works.
2. **Other parts have their own**: `--accordion-panel-height`,
   `--collapsible-panel-height` (animate a panel's height), `--nested-dialogs`
   (count of open child dialogs), `--toast-index`, `--toast-offset-y`,
   `--toast-height`, `--active-tab-*` (a tabs indicator), `--popup-width`
   and `--popup-height` (a popup that resizes).
3. **A variable that nobody sets drops the declaration** (or uses its
   fallback). A misspelt `--transfrom-origin` is not an error anywhere;
   the check script reports it.

## Hooks that do not exist

Reference code generated for Radix, and even some generated for the base
style, uses hooks Base UI does not set:

| Written | Base UI sets instead |
| --- | --- |
| `[data-state="open"]`, `[data-state="closed"]` | `[data-open]`, `[data-closed]` on popups; `[data-popup-open]` on triggers |
| `[data-state="checked"]` | `[data-checked]` |
| `[data-state="delayed-open"]` | nothing; use `[data-open]` |
| `var(--radix-accordion-content-height)` | `var(--accordion-panel-height)` |
| `var(--radix-popover-trigger-width)` | `var(--anchor-width)` |
| `var(--radix-*-transform-origin)` | `var(--transform-origin)` |

A rule with a missing hook compiles and never applies, so the component
looks almost right and the open state has no style.

## Layers and specificity

1. **Every module starts with the order statement
   `@layer reset, tokens, base, components, utilities;` and wraps its
   rules in `@layer components`.** A component rule then beats a reset
   rule of any specificity, and the module needs no `!important`. Why the
   statement is repeated in every module, and the build that showed it:
   [architecture.md](../css/architecture.md).
2. **One class per part, attributes for states.** `.item[data-highlighted]`
   has a fixed, low specificity; a caller's class added through
   `className` can override it in a later layer or with one more class.
3. **Nesting is native CSS.** `&[data-open]` inside `.popup { }` is fine;
   Vite lowers it for older targets (topic `vite`).
4. **Never select a generated class name** from outside the module, and
   never select Base UI's internal attributes (`data-base-ui-*`): they are
   implementation details that change between releases.

## Focus, hover and touch

1. **Focus is the component's job to show.** Base UI moves focus; it does
   not draw it. The base layer of the topic `css` draws one ring on every
   `:focus-visible` element; a part may change its colour or offset with
   the tokens `--ring`, `--focus-width` and `--focus-offset`, never remove
   it ([accessibility.md](../css/accessibility.md)). A part that draws its
   own ring with `box-shadow` sets `outline-color: transparent`, so forced
   colours still paint the outline (`templates/shadcn-base-ui/field/field.module.css`).
2. **A popup that takes focus itself keeps the ring.** With Base UI
   1.10.0 in Chromium 161, a dialog with nothing tabbable inside, opened
   from the keyboard, focused its popup and the popup matched
   `:focus-visible`: the ring is the only sign of focus there. Opened by a
   touch, the focused popup did not match `:focus-visible` and showed no
   ring, so `outline: none` is never needed to hide it.
3. **Hover goes inside `@media (hover: hover)`.** On touch screens a tap
   leaves `:hover` stuck on the element.
4. **Highlight is not hover.** Menu, select and combobox items show the
   active item with `[data-highlighted]`, which follows the keyboard and the
   pointer alike. Styling `:hover` on items gives two active items at once.
5. **Disabled has two sources.** Native `:disabled` and Base UI's
   `[data-disabled]`. Style `[data-disabled]`: it is also set when
   `focusableWhenDisabled` keeps the native attribute off.

## Checking the hooks

```bash
bun <skill>/scripts/shadcn-base-ui/style-hooks-check.ts src
```

It reads the hook tables of the installed version (also one hoisted to a
workspace root; without one it says so and uses the list of the skill), adds the
attributes the project's code sets (`data-variant`, `useRender` state) and the
variables its CSS declares, and lists every `[data-*]` or `var(--*)` that matches none of them, and every
Radix hook. Run it after every rewrite of reference code and after every
Base UI upgrade.
