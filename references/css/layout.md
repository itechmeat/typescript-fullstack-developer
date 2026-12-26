# Layout without breakpoints

Read this when placing things on a page or inside a component: rows,
columns, grids of cards, a sidebar, a page column, overlapping layers,
space between elements, centring, an icon beside text, a box of a fixed ratio,
a full-height screen, or a language written right to left. The primitives are in
`templates/css/layouts.css`. Layout behaviour below was run in Chromium 161
and Firefox 162 on 2026-12-21, centring and the overflow of the page on
2026-12-26; support is from web-features 3.51.0.

## Contents

- Choosing grid or flex
- The primitives
- Grids of cards without a column count
- Lining up parts across cards with subgrid
- Space comes from the parent
- Stacking layers without position
- Centring, and an icon beside text
- Logical properties and writing directions
- Sizes: no fixed heights, aspect-ratio, viewport units
- Overflow

## Choosing grid or flex

| Need | Use | Why |
| --- | --- | --- |
| Columns that line up across rows | Grid | Tracks are shared by every row |
| Items of their own width that wrap | Flex with `flex-wrap` | Each line sizes itself |
| One item pushed to the end | Flex and `margin-inline-start: auto` | No spacer element |
| Layers on top of each other | Grid with one shared area | Sizes to the largest layer |
| A page column with wider bands | The content grid | Named lines, no wrappers |

## The primitives

| Class | Does | Setting |
| --- | --- | --- |
| `.stack` | Children in a column, one gap | `--stack-gap` |
| `.cluster` | Children in a wrapping row | `--cluster-gap` |
| `.auto-grid` | As many equal columns as fit | `--auto-grid-min`, `--auto-grid-gap` |
| `.with-sidebar` | Sidebar and content side by side, stacked when the content would get too little room | `--sidebar-width`, `--content-min` |
| `.content-grid` | Readable column, `data-width="breakout"` and `"full"` children | `--content`, `--breakout`, `--gutter` |
| `.frame` | A box of a fixed ratio for a child image, picture or video | `--frame-ratio` |

1. **Settings are custom properties with defaults**, set in a module class
   or inline: `style={{ "--auto-grid-min": "12rem" }}`. That is the one
   inline style the topic allows (`templates/css/react-css.d.ts` types it).
2. **Primitives sit in the `base` layer**, so a module can change them on
   the same element without a fight.

## Grids of cards without a column count

```css
.auto-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--auto-grid-min, 16rem)), 1fr));
  gap: var(--auto-grid-gap, var(--space-m));
}
```

1. **`min(100%, 16rem)` keeps one column from overflowing** a container
   narrower than 16rem.
2. **`auto-fit` stretches items that do not fill the first row; `auto-fill`
   keeps the empty tracks**, so a filtered list with two items keeps card width. Use
   `auto-fill` when the item count changes at run time.
3. Checked: with `--auto-grid-min: 10rem`, a 40rem list had three columns
   and a 15rem list one, with no media query.

## Lining up parts across cards with subgrid

```css
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr)); gap: var(--space-m); }
.card { display: grid; grid-row: span 3; grid-template-rows: subgrid; row-gap: var(--space-xs); }
```

1. **The span equals the number of parts.** Without `grid-row: span 3` all
   parts fall into one row.
2. **Set `row-gap` on the card**; it otherwise takes the parent's gap.
3. **A subgrid item must not be a size container.** With `container-type:
   inline-size` on one card, its rows no longer lined up with its
   neighbour's (checked in both engines). Put `container-type` on the slot
   around the grid instead.
4. Subgrid is Baseline widely available since 2026-03-15.

## Space comes from the parent

1. **`gap` on the flex or grid parent**, never margins on children and
   never spacer elements. `gap` ignores hidden children; margins do not.
2. **Flow content you do not control** (Markdown, a CMS) gets one rule on
   the parent:

   ```css
   .prose > * { margin-block: 0; }
   .prose > * + * { margin-block-start: var(--flow-space, 1em); }
   .prose > :is(h2, h3) { --flow-space: 1.5em; }
   ```

3. **A flex column stretches its children.** A button directly in `.stack`
   becomes full width; give it `align-self: start`.
4. **One item to the far end**: `margin-inline-start: auto` on it inside a
   flex row, instead of `justify-content: space-between` with a wrapper
   around the others.

## Stacking layers without position

```css
.hero { display: grid; }
.hero > * { grid-area: 1 / 1; }
.hero > .title { place-self: end start; }
```

The grid sizes to the largest layer; later children paint on top. Keep
`position: absolute` for a layer that must not affect the size, such as a
badge or the overlay of a clickable card.

## Centring, and an icon beside text

```css
.empty { min-block-size: 60svh; align-content: center; }
.tabs { display: flex; overflow-x: auto; justify-content: safe center; }
.notice { display: flex; gap: 0.5em; }
.notice > svg { flex: none; inline-size: 1em; block-size: 1lh; }
```

1. **One block in the middle of its height**: `align-content: center` on the
   plain block, without flex or grid. Baseline widely available since 2026-10-16.
2. **`safe` where centred content can outgrow a scroller.** With `center`, ten
   tabs of 60 px in a box of 300 px lost the first 150 px: no scrolling reached
   them. With `safe center` they began at the start edge (run).
3. **An icon takes its size from the text**: `1lh` high, it stays at the first
   line of a text that wraps; beside a single line, `block-size: 1cap` and
   `align-items: baseline` make it as tall as a capital. Without `flex: none`
   a long text squeezed an icon of 20 px to 4 px (run).
4. **A label centred on its letters**: `text-box: trim-both cap alphabetic` on the
   element that holds the text; on an `inline-flex` button it did nothing. The
   box gets shorter (72 px became 46 px at a 32 px font), so raise the padding,
   both inside `@supports (text-box: trim-both cap alphabetic)`: newly available (2026-08-18),
   and without it the label keeps its line box and needs no more padding.

## Logical properties and writing directions

Write the inline axis (the direction text runs) and the block axis (the
direction lines stack) instead of left, right, top and bottom:

| Physical | Logical |
| --- | --- |
| `margin-left`, `padding-right` | `margin-inline-start`, `padding-inline-end` |
| `left`, `right` | `inset-inline-start`, `inset-inline-end` |
| `width`, `height` | `inline-size`, `block-size` |
| `min-height` | `min-block-size` |
| `border-left` | `border-inline-start` |
| `text-align: left` | `text-align: start` |
| `border-top-left-radius` | `border-start-start-radius` |

1. **Logical properties make right-to-left free.** With `dir="rtl"` on
   `<html>` (or a region), `margin-inline-start` becomes the right margin
   and a sidebar moves to the right, without a second stylesheet. Physical
   left and right properties do not follow: `css-audit.ts` reports them
   (`physical-inline`).
2. **The four-value shorthands stay physical.** `margin: 0 1rem 0 2rem`
   means top, right, bottom, left in every direction; write `margin-block`
   and `margin-inline` pairs instead.
3. **Set the direction in HTML, not CSS**: `dir="rtl"` and `lang` on the
   element, so screen readers and the bidirectional algorithm see it too.
   Style by direction with `:dir(rtl)`, which follows the inherited
   direction, rather than `[dir="rtl"]`, which only matches the element
   that carries the attribute.
4. **Mirror icons that point**: an arrow for "next" turns around in
   right-to-left; a logo or a clock does not.
   `.icon-next:dir(rtl) { scale: -1 1; }`.
5. Logical properties are Baseline widely available since 2024-03-20.

## Sizes: no fixed heights, aspect-ratio, viewport units

1. **No fixed heights on boxes with text.** A larger font, a translation or
   200% zoom overflows them. Use `min-block-size`, or let content decide.
2. **A box of a ratio**: `aspect-ratio: 16 / 9` with one axis `auto`; an
   image inside gets `inline-size: 100%; block-size: 100%; object-fit:
   cover` (the `.frame` primitive). The box has its size before the image
   loads, so nothing moves.
3. **Viewport units for screens on phones**: `vh` is defined against the
   large viewport (CSS Values 4), the size with the browser's toolbar
   retracted, so `100vh` is taller than the visible area while the toolbar
   shows. Use
   `100svh` (the small viewport) for a page or a hero, `100dvh` (follows the
   toolbar) for an app shell with something pinned to the bottom. They are Baseline
   widely available since 2025-06-05.
4. **Images never overflow**: the reset gives media `max-inline-size: 100%`
   and `block-size: auto`.

## Overflow

1. **`overflow: clip` cuts without making a scroll container**, so `position:
   sticky` inside still sticks to the page. Under an `overflow: hidden`
   ancestor the same sticky header scrolled away (checked in both engines).
   Use `hidden` or `auto` only for an element that scrolls.
2. **A flex or grid item does not shrink below its content by default.**
   A long word or a wide child pushes the row wider than its container;
   `min-inline-size: 0` on the item lets it shrink.
3. **Long words wrap** with `overflow-wrap: break-word` (the reset sets it
   on text elements); in a flex or grid item only together with point 2.
4. **`100vw` is wider than a page with a classic scroll bar**: 1280 px against
   1265 px in Chromium (run), so the page scrolls sideways. Use `100%`, or the
   content grid for a wide band. `scrollbar-gutter: stable` on `html` cures it in
   Chromium and not in Firefox. `overflow-x: clip` on `html` and `body` only hides it: the
   last 15 px are cut off, and so is any real overflow on a phone, without a way to reach it.
5. **`overflow-x: hidden` on `body` ends sticky headers when `html` has an overflow
   of its own**: the header scrolled away in both engines; with `clip` it stayed.
6. **A wide table that scrolls sideways and keeps its header**:
   [touch-and-scroll.md](touch-and-scroll.md).
