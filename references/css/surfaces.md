# Surfaces, edges and shapes

Read this when a surface gets a look of its own: corners, a border with a gradient,
glass, a cut shape, a shadow, lines between items, text on a picture; or when a
shadow or a focus ring disappeared. Which look a page should have is the topic
`design`. Run in Chromium 161 and Firefox 162 on 2026-12-26, not in Safari; support is
from web-features 3.51.0. "Judgement" marks advice that is not a checked fact.

## Contents

- Before an effect
- Depth in a few levels
- A shadow that fades without repainting
- A radius inside a radius
- Squircle corners
- A border with a gradient
- Glass
- Text on a picture
- Cut shapes
- Lines that live in the gap

## Before an effect

1. **Write the finished look first, the effect inside `@supports`.** Look at the page
   with the block deleted: it must look intended.
2. **Contrast is measured on the worst pixel** under the text, not on the average.
3. Judgement: one effect for a surface, on the one thing to be seen first, and one
   kind of corner for the whole page.

## Depth in a few levels

| Level | Drawn with | For |
| --- | --- | --- |
| Flat | `--background`, a line or a step of tone | Almost everything |
| Raised | `--card`, `1px solid var(--border)`, `--shadow-sm` | What is moved or pressed as a whole |
| Floating | `--popover`, `1px solid var(--border)`, `--shadow-popup` | Menus, dialogs, what covers content |

1. Judgement: three levels are enough; with more nobody can tell what lies on top.
2. **In dark mode the surface carries the level**, a shadow hardly shows on black:
   `--card` and `--popover` are lighter than `--background` there.
3. **Each raised surface keeps a border**, `transparent` at least: forced colours
   remove shadows (see [accessibility.md](accessibility.md)).

## A shadow that fades without repainting

```css
.card { position: relative; isolation: isolate; background: var(--card); box-shadow: var(--shadow-sm); }
.card::after {
  content: ""; position: absolute; inset: 0; z-index: -1; pointer-events: none;
  border-radius: inherit; box-shadow: var(--shadow-popup);
  opacity: 0; transition: opacity var(--duration-normal) var(--ease-out);
}
@media (hover: hover) { .card:hover::after { opacity: 1; } }
```

1. **The large shadow is painted once and only its opacity moves.** In a trace of 400 ms
   in Chromium a transition of `box-shadow` made 50 paint events, this one 4.
   One small button may simply transition its `box-shadow`.
2. `isolation: isolate` keeps the `z-index` of -1 inside the card.
3. **`::after` has one job.** The card template uses it for the link over the whole
   card, [accessibility.md](accessibility.md) for a larger hit area: `::before` is free.

## A radius inside a radius

```css
.panel { --panel-padding: var(--space-2xs); padding: var(--panel-padding); }
.panel { border-radius: calc(var(--radius-md) + var(--panel-padding)); }
.panel > .media { border-radius: var(--radius-md); }
```

The outer radius is the inner one plus the space between them, so the band keeps its
width: with 20 px of padding it measured 21 px at the corner, and 28 to 30 px when both
had the same radius. The other way round reaches zero when the padding is the larger one.

## Squircle corners

```css
.tile { border-radius: var(--radius-lg); }
@supports (corner-shape: squircle) {
  .tile { border-radius: calc(var(--radius-lg) * 1.7); corner-shape: squircle; }
}
```

1. **Raise the radius by 1.7**, or the corner looks almost square: with the same radius
   a squircle cut off a third of the area that a round corner cuts, with 1.7 times
   the radius nearly the same (332 against 350 square px).
   Inside `@supports` only: as round corners they would be much too large.
2. The focus outline followed the shape. A pill stays round: `squircle` filled its
   ends almost to a rectangle.
3. Limited availability: Chrome 139 and later, Safari 27.3, no Firefox: round there.

## A border with a gradient

```css
.featured {
  border: 2px solid transparent; border-radius: var(--radius-lg);
  background:
    linear-gradient(var(--card), var(--card)) padding-box,
    linear-gradient(135deg, var(--primary), var(--border)) border-box;
}
```

1. **Not `border-image`**: it ignores `border-radius`; the corner came out square.
2. **The fill must be opaque.** The gradient lies under the whole box, and through a
   half transparent fill it tinted the inside.
3. **For a transparent fill**, `border-area` paints the gradient under the border only:

   ```css
   @supports (background-clip: border-area) {
     .featured[data-fill="clear"] {
       --tint: color-mix(in oklch, var(--card) 80%, transparent);
       background: linear-gradient(var(--tint), var(--tint)) padding-box,
         linear-gradient(135deg, var(--primary), var(--border)) border-area;
     }
   }
   ```

   Newly available since 2026-12-08. **The fill is a gradient of one colour**: with a plain
   colour in any layer but the last the browser dropped the whole background.
4. In forced colours the transparent border became visible and the gradient went away.

## Glass

```css
.bar { background: var(--card); color: var(--foreground); border-block-end: 1px solid var(--border); }
@supports (backdrop-filter: blur(1px)) {
  .bar { background: color-mix(in oklch, var(--card) 80%, transparent); backdrop-filter: blur(12px); }
  @media (prefers-reduced-transparency: reduce) { .bar { background: var(--card); backdrop-filter: none; } }
  @media (forced-colors: active) { .bar { background: Canvas; backdrop-filter: none; } }
}
```

1. **The fallback is the opaque surface**, not a transparent one without blur.
2. **Count without the blur**: a large black or white area below stays black or white.
   The tokens of `templates/css/tokens.css` over the worst pixel, light and dark:

   | Share of `--card` | `--foreground` | `--muted-foreground` |
   | --- | --- | --- |
   | 60% | 7.0 and 4.48 (fails) | 1.8 and 1.8 |
   | 80% | 12.3 and 9.2 | 3.1 and 3.7 |
   | 90% | 15.8 and 13.0 | 4.0 and 5.3 |

   So 80%, with `--foreground` only. Muted text does not go on glass.
3. **A popup inside glass is caught in it.** `backdrop-filter` makes the element the
   containing block of its `position: fixed` children: one at `left: 0` sat at the edge
   of the panel. Popups go to the top layer ([native-elements.md](native-elements.md)).
4. **Glass in glass does not blur the page**: the inner panel did not see it.
5. **In forced colours the surface stayed transparent**, so it needs the last rule.
6. Bars and small panels only, and never animate the radius ([performance.md](performance.md)).
7. Newly available since 2024-09-16. The blur was seen in Chromium; screenshots of
   Firefox did not show it, so point 4 is from Chromium only.

## Text on a picture

```css
/* In the token file: --scrim: oklch(0 0 none / 60%); --on-scrim: oklch(1 0 none); */
.hero { display: grid; }
.hero > * { grid-area: 1 / 1; }
.caption {
  --fade: 4rem;
  align-self: end; color: var(--on-scrim);
  padding-block: var(--fade) var(--space-m); padding-inline: var(--space-m);
  background: linear-gradient(to top, var(--scrim) calc(100% - var(--fade)), transparent);
}
```

1. **The fade lies in the padding, not under the words.** Every line then stands on
   the full scrim. With a gradient over the whole caption, the first line on a white
   picture had a grey of 218 out of 255 behind it.
2. **White text needs black of at least 54% above a white pixel** for 4.5:1; 50% gives
   4.0, 60% gives 5.7.
3. Both tokens are the same in light and dark: the picture does not follow the theme.

## Cut shapes

```css
.profile { filter: drop-shadow(0 1px 2px var(--overlay)); }
.profile:has(.link:focus-visible) { outline: var(--focus-width) solid var(--ring); outline-offset: var(--focus-offset); }
@supports (clip-path: shape(from 0 0, line to 100% 0)) {
  .profile > .card {
    clip-path: shape(from 0 0, hline to calc(50% - 2rem), arc to calc(50% + 2rem) 0 of 2rem ccw,
      hline to 100%, vline to 100%, hline to 0, close);
  }
}
```

1. **`shape()` takes percentages**: the notch stayed in the middle at 180 and 380 px. The
   notch of a `path()` stayed where it was drawn.
2. **`clip-path` cuts off the shadow and the focus ring of its element**; both were gone.
   The wrapper carries them: `filter: drop-shadow()` follows the shape, `:has()` draws
   the ring. Without a wrapper, a negative `outline-offset` puts the ring inside.
   The cut part takes no clicks.
3. Newly available since 2026-02-24. Without it the box is whole, so nothing depends on
   the notch: an avatar over it must also look right on a straight edge.

## Lines that live in the gap

```css
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: var(--space-l); }
@supports (rule-break: intersection) {
  .stats { rule: 1px solid var(--border); rule-break: intersection; rule-visibility-items: between; }
}
```

1. **A border on each item but the last breaks when the row wraps**: the last item of
   a line keeps a line beside nothing. A rule in the gap stands between two items.
2. `intersection` leaves the crossings free; `between` left out the line at an empty cell.
3. **Limited availability: Chrome 149 and later only.** Elsewhere the gap alone must
   separate the items.
4. **When the design cannot do without the lines**, each item draws one in the gap
   before it, and the list cuts off the first of each row (run in both engines):

   ```css
   .facts { display: flex; flex-wrap: wrap; gap: var(--space-m); overflow: clip; }
   .facts > * { position: relative; }
   .facts > *::before { content: ""; position: absolute; inset-block: 0; border-inline-start: 1px solid var(--border); }
   .facts > *::before { inset-inline-start: calc(var(--space-m) / -2); }
   ```

   `clip` also cuts the focus ring of an item at the edge: for figures, not for links.
