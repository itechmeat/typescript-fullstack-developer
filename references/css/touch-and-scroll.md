# Touch, scrolling and the keyboard on a phone

Read this when a page is used with a finger, when an overlay or a panel
scrolls, when a table is wider than its place, or when fields are filled in on
a phone. Size of targets is in
[accessibility.md](accessibility.md), hover in
[selectors-and-state.md](selectors-and-state.md). Run in Chromium 161, the wide
table also in Firefox 162; what only a real phone shows is marked "not run".

## Contents

- Scrolling inside an overlay
- A wide table whose header stays
- Touch
- Gestures of your own
- Fields on a phone
- The edges of the screen

## Scrolling inside an overlay

1. **`overscroll-behavior: contain` on the part that scrolls** (a dialog, a
   drawer, a menu, a chat). Without it the page behind moved by 1,000 px when
   the end was reached; with it the page stood still, also when the part had
   nothing to scroll (run).
2. It works only on an element that is a scroll container: `overflow: auto`
   belongs to it.
3. Not Baseline on 2026-12-23. Without it the page moves, which is the old
   behaviour.
4. `scrollbar-gutter: stable` keeps the content in place when a scroll bar
   appears.

## A wide table whose header stays

```html
<div class="slot">
  <div class="scroller" role="region" aria-labelledby="prices" tabindex="0">
    <table class="table"><caption id="prices">Prices</caption>...</table>
  </div>
</div>
```

```css
.slot { container: table / inline-size; }
.table { min-inline-size: 48rem; } /* SUBJECT: the width its columns need */
.table thead th { position: sticky; inset-block-start: var(--header-height, 0px); background: var(--background); }

@container table (inline-size < 48rem) {
  .scroller { overflow-x: auto; overflow-y: clip; }
}
```

1. **`overflow-x: auto` alone loses the header.** It makes the wrapper a scroll
   container in both directions; the header sticks to the wrapper and left the
   window with it, also when the table was narrow enough (run in both engines).
2. **`overflow-y: clip` beside it keeps the header on the page in Chromium 161
   only.** Firefox 162 turns `clip` into `hidden` next to `auto`, and the header
   scrolls away. Safari was not run. `@supports` does not tell them apart, and
   `overflow: clip` counts as widely available: only a measurement shows it.
3. **So the wrapper scrolls only where the table does not fit.** In a wide slot the
   header stayed in both engines. In a narrow one Firefox loses the header and
   nothing else: the table scrolls and can be read.
4. **When the header must stay in every browser**, the wrapper scrolls in both
   directions: `overflow: auto; max-block-size: 80svh`, and the header gets
   `inset-block-start: 0`. It held in both engines. The price is a scroll box
   inside the page, so only for a table that is the main thing on it.
5. **A first column that stays**: `position: sticky; inset-inline-start: 0` and a
   background on its cells, and `z-index: 1` on the corner cell.
6. The name and `tabindex="0"` let people scroll it with the arrow keys
   ([accessibility.md](accessibility.md), "Zoom, reflow and text spacing").

## Touch

1. **`touch-action: manipulation` on buttons and links** that are pressed
   quickly one after another: it switches off zoom by double tap on them (MDN,
   not run). Zoom with two fingers stays.
2. **Never `user-scalable=no` or `maximum-scale=1`.** People need the zoom.
3. `-webkit-tap-highlight-color` is changed only together with a visible
   `:active` state.

## Gestures of your own

1. An element that is dragged sideways gets `touch-action: pan-y pinch-zoom`:
   the browser scrolls up and down and zooms with two fingers, the code gets the
   rest. `pan-y` alone switches the zoom off there, and `none` also takes the
   scrolling from somebody whose finger landed on it.
2. Pointer events with `setPointerCapture`, and `pointercancel` handled as the
   end without a result: the browser sends it when it takes the gesture over.
3. `user-select: none` only while the drag lasts.
4. Every gesture has a button that does the same
   (`references/accessibility/patterns.md`).

## Fields on a phone

| What is typed | Attributes |
| --- | --- |
| Email | `type="email" autoComplete="email" spellCheck={false}` |
| Phone | `type="tel" autoComplete="tel"` |
| Postcode | `type="text" autoComplete="postal-code"`, no numeric keyboard |
| Code from a message | `inputMode="numeric" autoComplete="one-time-code"` |
| User name, code, key | `spellCheck={false} autoCapitalize="none"` |
| Search | `type="search" enterKeyHint="search"` |

1. **`font-size` of at least 16 px in fields:** iOS zooms the page in on a
   smaller one (not run).
2. **`maxLength` cuts pasted text without a word:** ten characters became five
   (run). Let the text in, count, and show the error.
3. Never block pasting.
4. **`autoFocus` only where the page has one purpose** (search, sign-in): on a
   phone the keyboard covers half of the page.
5. Enter during the input of Chinese, Japanese or Korean confirms a word and
   does not send the form. A handler of `keydown` leaves when
   `event.nativeEvent.isComposing || event.keyCode === 229` (Safari sends the
   last keydown after the composition ended; MDN, not run). A native form needs
   no such handler.

## The edges of the screen

With `viewport-fit=cover` a bar at the edge needs
`padding-block-end: max(1rem, env(safe-area-inset-bottom))`. More in
`references/pwa/platforms.md`.
