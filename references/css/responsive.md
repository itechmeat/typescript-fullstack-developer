# Responsive without breakpoint ladders: containers and fluid sizes

Read this when a component must fit slots of different widths, when type or
space should grow with the screen, or when a media query is about to be
added. The scale is `templates/css/fluid.css`, made by
`scripts/css/fluid-scale.ts`; the container example is
`templates/css/card/card.module.css`. Behaviour was run in Chromium 161 and
Firefox 162 on 2026-12-21.

## Contents

- The order of tools
- Container queries
- Container units
- Fluid type and space with clamp()
- The zoom limit of fluid type
- The media queries that remain

## The order of tools

Try them in this order and stop at the first that does the job:

1. **An intrinsic layout** that needs no query at all: `auto-fit` grids,
   wrapping flex, the sidebar primitive (see [layout.md](layout.md)).
2. **A fluid token** for a size that should grow with the room: one
   `clamp()` instead of three sizes at three breakpoints.
3. **A container query** when a component's structure changes with the
   width of its slot.
4. **A media query** only for the page frame and for user preferences.

A component with a viewport media query in its module does not know its
slot: the same card is narrow in a sidebar and wide in the main column on
the same screen. `css-audit.ts` reports a viewport query in a module and a
file with three or more width queries.

## Container queries

```css
.root { container: card / inline-size; }

@container card (inline-size >= 32rem) {
  .card:has(.media) { grid-template-columns: 2fr 3fr; }
}
```

1. **The container is an ancestor, never the element itself.** The card's
   root is the container; the rules change its inner `.card`. That inner
   element is not a spacing wrapper, it is what the query needs.
2. **A container cannot take its width from its content.** `container-type:
   inline-size` on an inline-block or a shrink-to-fit flex item collapsed
   it to 0 px wide in both engines. Give the container a width from its
   parent: a block, a grid cell, a flex item with a basis.
3. **Name the container** (`container: card / inline-size`), so the query
   keeps reaching the component's own container when a part inside it
   becomes a container too: an unnamed query uses the nearest one.
4. **Query `inline-size`**, not `width`, so the rule follows the writing
   direction.
5. **A subgrid item cannot be the container** (see [layout.md](layout.md)).
6. Size container queries are Baseline widely available since 2025-08-14.
   Style queries on custom properties are newer (see
   [selectors-and-state.md](selectors-and-state.md)).

Checked in `templates/css/card/Card.browser.test.tsx`: the same card stacks
in a 20rem slot and lays out in a row in a 48rem slot.

## Container units

`cqi` is 1% of the inline size of the nearest size container; `cqb` is 1% of
the block size of the nearest one with `container-type: size` (an
`inline-size` container does not count for it). With no container above the element, they measure the small
viewport: `inline-size: 50cqi` gave 500 px in a 1000 px viewport in both
engines. A token written with `cqi` therefore works on the page and in every
slot.

```css
.title { font-size: clamp(var(--step-1), 0.8rem + 3cqi, var(--step-3)); }
```

Never register such a token with `@property`: it is then computed where it
is declared (see [tokens.md](tokens.md)).

## Fluid type and space with clamp()

```css
--step-0: clamp(1rem, 0.2174vw + 0.9511rem, 1.125rem); /* 16px to 18px */
```

1. **Bounds in `rem`, slope in `rem + vw`.** A bare `vw` ignores the
   reader's font size setting and stays below the minimum on most screens.
2. **The two points decide everything**: the size at the narrowest width
   and at the widest. The slope is `(max - min) / (wide - narrow)`; times
   100 it is the `vw` number; the `rem` part is
   `(min - slope * narrow) / 16`. Do not compute this by hand:

   ```bash
   bun <skill>/scripts/css/fluid-scale.ts > src/styles/fluid.css
   bun <skill>/scripts/css/fluid-scale.ts --min-size 17 --max-size 20 --steps -1..6
   bun <skill>/scripts/css/fluid-scale.ts --unit cqi --layer none   # a scale that follows containers
   ```

3. **One scale for type and space.** The script makes type steps from a
   ratio (`--step-0` is the body) and space tokens as multiples of step 0
   (`--space-s` is the body size). Modules read the tokens and never repeat
   the formula.
4. **Steps below 0 use the small ratio at both ends**, so a small size never
   shrinks while the screen grows.
5. Checked in `templates/css/styles.browser.test.tsx`: the body was 16 px at
   a 360 px viewport and 18 px at 1280 px. Firefox gave 17.98 px at 1280 px,
   because `vw` there excluded the scroll bar; the tests allow 0.05 px.

## The zoom limit of fluid type

WCAG 2.2 success criterion 1.4.4 (AA) asks that text can be resized to 200%.
Zoom divides the viewport's CSS width, so the `vw` part of a fluid size
shrinks while zoom grows. At zoom `z` a size `f` renders at `z * f(width / z)`,
at least `z * min`. At 500% zoom that reaches twice the largest value only
when `max <= 2.5 * min` (computed from the formula). A larger ratio can
leave the text below 200% at some widths.

`fluid-scale.ts` checks every type step against this limit and exits 1 when
one breaks it. The default scale grows step 5 by 1.38 times. Space tokens
are not checked: the criterion is about text.

## The media queries that remain

| Query | Use |
| --- | --- |
| `(prefers-reduced-motion: reduce)` | The token file sets durations to 0s; `no-preference` guards scroll-driven motion (see [motion.md](motion.md)) |
| `(hover: hover)` | Every `:hover` rule (see [selectors-and-state.md](selectors-and-state.md)) |
| `(forced-colors: active)` | Repairs that system colours need (see [accessibility.md](accessibility.md)) |
| `(prefers-contrast: more)` | Stronger borders and text tokens |
| `(color-gamut: p3)` | More saturated tokens for screens that show them (see [color-and-type.md](color-and-type.md)) |
| `print` | The print stylesheet (see [performance.md](performance.md)) |
| `(width >= 64rem)` and similar | The page frame only: a navigation that becomes a sidebar |

1. **Use the range syntax**: `(width >= 40rem)`, not `(min-width: 40rem)`.
   It is Baseline widely available since 2025-09-27 and reads as what it
   means.
2. **Write the frame breakpoints in `rem`**, so they move with the reader's
   font size. One or two frame queries are normal; three in one file is the
   ladder this file replaces.
