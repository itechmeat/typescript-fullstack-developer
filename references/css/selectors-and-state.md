# Selectors and state without scripts

Read this when a style depends on a state (open, selected, invalid,
focused, current, empty, stuck while scrolling), on what an element contains, or on a variant;
when a script is about to add a class to show a state; or when selectors
fight over specificity. Behaviour was run in Chromium 161 and Firefox 162 on
2026-12-21, the sticky header on 2026-12-26; support is from web-features 3.51.0.

## Contents

- State lives in the markup
- Data and ARIA attributes as hooks
- :has() for parents, siblings and the page
- :is(), :where() and specificity
- Focus: :focus-visible and :focus-within
- Forms: :user-valid and :user-invalid
- Hover only where hover exists
- Style queries
- A sticky header that changes
- Native state selectors

## State lives in the markup

A state is set once, in the markup, and CSS reads it. A script sets an
attribute or a property of a native element; it never adds a class whose
only job is to carry a look, and it never writes a style property.

| State | Hook | Set by |
| --- | --- | --- |
| Expanded, pressed, selected, current, invalid, busy | `aria-expanded`, `aria-pressed`, `aria-selected`, `aria-current`, `aria-invalid`, `aria-busy` | The component, for assistive technology first |
| Open | `[open]` on `<details>` and `<dialog>`, `:popover-open` | The browser |
| Variant, size, orientation | `data-variant`, `data-size`, `data-orientation` | The component's props |
| A library's internal state | Its data attributes (Base UI: `data-open`, `data-highlighted`; topic `shadcn-base-ui`) | The library |
| A run-time number | A custom property: `style={{ "--progress": 0.4 }}` | The component |

1. **Prefer the ARIA attribute when one exists for the state.** It is then
   true for screen readers and for CSS at once; a separate class can say
   "open" while `aria-expanded` says false.
2. **A data attribute for what has no ARIA meaning**: a visual variant, a
   size, a density.
3. **Select the attribute, not a value you hope for**: `[aria-current="page"]`
   for the current link, `[data-variant="outline"]`, `[data-disabled]`.

## Data and ARIA attributes as hooks

```css
.tab {
  color: var(--muted-foreground);

  &[aria-selected="true"] { color: var(--foreground); border-block-end-color: var(--primary); }
  &[data-size="sm"] { font-size: var(--step--1); }
}
```

1. **One class per part, attributes for everything that changes.** The
   specificity of `.tab[aria-selected="true"]` is one class and one
   attribute, the same for every state, so states never fight.
2. **Never select a library's private attributes** (names a library marks
   as internal). They change between releases.

## :has() for parents, siblings and the page

`:has()` is Baseline widely available since 2026-06-19.

```css
.field:has(:user-invalid) .hint { color: var(--destructive); }
.card:has(.link:focus-visible) { outline: var(--focus-width) solid var(--ring); }
h2:has(+ p) { margin-block-end: var(--space-2xs); }
html:has(dialog:modal) { overflow: hidden; }
```

1. **It replaces a script that copies a child's state to a parent.**
2. **`:has()` cannot be nested in `:has()`.** `.a:has(.b:has(.c))` dropped
   the whole rule in both engines. `css-audit.ts` reports it
   (`nested-has`).
3. **The scroll lock above needs `scrollbar-gutter: stable` on `html`**, or
   the page moves sideways when the scroll bar disappears.
4. **From inside a nested rule**, `.list:has(&)` styles the ancestor list
   of the current element (checked).

## :is(), :where() and specificity

1. **`:is()` counts as its most specific argument.** `:is(#nope, .spec)`
   beat `.c.d` although only `.spec` matched (checked).
2. **`:where()` counts as zero.** The reset and element defaults use it, so
   any class overrides them.
3. **Both are forgiving; a plain list is not.** `.a:popover-open,
   .a:unknown-xyz { }` was dropped entirely in both engines, because one
   selector was unknown. `:is(.a, :unknown-xyz)` still matched `.a`. Put a
   new pseudo-class that may be unknown inside `:is()` or into its own rule.

## Focus: :focus-visible and :focus-within

1. **Draw the ring on `:focus-visible`.** In both engines a button focused
   by Tab matched it and a button focused by a mouse click did not; a text
   input matched it on a click too, where the ring shows where typing goes.
   `:focus` shows a ring after every click. `css-audit.ts` reports `:focus`
   (`focus-not-visible`).
2. **`:focus-within`** styles a container while anything inside has focus.
3. **The ring belongs to the base layer** (`templates/css/reset.css`): one
   rule for the whole app. A component changes its colour or offset, never
   removes it (see [accessibility.md](accessibility.md)).
4. **Draw the ring on a parent with `:has()`** when the focused element is
   covered, as the card template does for its link.

## Forms: :user-valid and :user-invalid

```css
.input:user-invalid { border-color: var(--destructive); }
.field:has(.input:user-invalid) .error { display: block; }
```

1. **`:invalid` matches before the user did anything.** An empty required
   field matched `:invalid` on load and not `:user-invalid` (checked).
   Errors on load tell people they did something wrong before they started.
2. **`:user-invalid` waits for interaction** and replaces the "touched"
   class a script would add. Baseline widely available since 2026-05-02.
3. **Colour is not enough.** Show the error text too, and connect it with
   `aria-describedby`.
4. The server still validates; CSS only shows the state the browser knows.
   Validation of data is the topic `zod`.

## Hover only where hover exists

```css
@media (hover: hover) {
  .card:hover { --card-border: color-mix(in oklch, var(--primary) 40%, var(--border)); }
}
```

1. **Every `:hover` rule goes inside `@media (hover: hover)`.** With touch
   emulation, `(hover: hover)` was false in both engines; a touch screen
   then never gets the hover look.
2. **Give pressable elements an `:active` look** too: it works for
   touch and mouse; from the keyboard only for Space, and not in every browser.
3. **Hover is never the only way to reach something.** A menu that opens on
   hover also opens on click and on focus.

## Style queries

```css
.toolbar { --density: compact; }
@container style(--density: compact) {
  .button { padding-block: var(--space-3xs); }
}
```

1. **A style query reads a custom property of an ancestor.** Every element
   is a style container; no `container-type` is needed (checked in both
   engines). Use it when a parent's setting changes several descendants.
2. **Style queries are Baseline newly available since 2026-05-19.** Below
   the widely available floor a browser without them drops the whole
   block, so keep the default look outside the query and the variation
   inside it.

## A sticky header that changes

A header at the top of the page gets its line once the page has scrolled:

```css
@keyframes lift {
  from { border-color: transparent; box-shadow: none; }
}
.header {
  position: sticky; inset-block-start: 0; background: var(--background);
  border-block-end: 1px solid var(--border); box-shadow: var(--shadow-sm);
}
@media (prefers-reduced-motion: no-preference) {
  @supports (animation-timeline: scroll()) {
    .header { animation: lift linear both; animation-timeline: scroll(); animation-range: 0 3rem; }
  }
}
```

1. **The base look is the one over content**: an opaque bar with its line. It shows
   without support, with reduced motion and on a page too short to scroll. At
   the top the line was gone, after scrolling it was there (run in both engines).
2. **A heading that sticks further down** needs a scroll-state query, which knows when
   it sticks: `container-type: scroll-state` on the sticky element, and
   `@container scroll-state(stuck: top) { .heading > .bar { box-shadow: var(--shadow-sm); } }`.
   It styles what is inside the element, not the element. On 2026-12-26 only in
   Chromium (Chrome 144 and later): elsewhere the base look stays.

## Native state selectors

| Selector | Matches | Status on 2026-12-21 |
| --- | --- | --- |
| `[open]` | An open `<details>` or `<dialog>` | Everywhere |
| `:modal` | A dialog opened with `showModal()` | Widely available |
| `:popover-open` | An open popover | Newly available (2025-01-27) |
| `:open` | Open `<details>`, `<dialog>`, `<select>` and similar | Newly available (2026-05-11) |
| `:placeholder-shown` | An input showing its placeholder | Widely available |
| `:empty` | An element with no children and no text | Widely available |
| `:target` | The element the URL fragment points at | Widely available |

Prefer `[open]` over `:open` until `:open` is widely available.
