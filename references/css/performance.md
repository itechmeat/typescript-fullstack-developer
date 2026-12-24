# Performance and robustness

Read this when a page is slow to render or scroll, when a long list or a
large page renders all at once, when the stylesheet grows, when CSS may be
unused, or when the page must print. Behaviour was run in Chromium 161 and
Firefox 162 and built with Vite 8.4.6 on 2026-12-21; the meaning of
properties is from MDN.

## Contents

- What makes CSS slow
- Containment
- content-visibility for long pages
- Layout thrash
- The critical path
- Unused CSS
- Selectors
- Print

## What makes CSS slow

In order of what is met most often:

1. **Animating layout properties** (`width`, `top`, `margin`): layout on
   every frame. Animate `transform`, `opacity` and their relatives (see
   [motion.md](motion.md)).
2. **Scripts that measure and write in a loop** (below).
3. **Large blurs and shadows repainted on every frame**: `backdrop-filter`
   over a large area, a big `box-shadow` that transitions on many cards.
4. **Rendering what nobody sees**: a long page or list rendered whole.
5. **A large stylesheet that blocks the first paint.**

Measure before changing: a performance trace in the browser's developer
tools shows layout and paint per frame. A guess about selector speed is
rarely the cause.

## Containment

```css
.widget { contain: content; }
```

`contain` tells the browser that the inside of an element does not affect
the outside: `layout`, `paint`, `style`, or `content` for all three. A
change inside the element then does not re-lay out the page. Baseline
widely available.

1. **Use it on self-contained widgets that change often**: a feed item, a
   chat message, a dashboard tile, a chart.
2. **`paint` clips the content to the box**, like `overflow: clip`: a
   child placed outside could not be hit in both engines. A popover inside
   stayed visible and clickable outside the box, because it is in the top
   layer.
3. **`size` containment needs a size from outside**: a block with
   `contain: size` and content but no height measured 0 px in both engines.
   Container queries contain only the inline axis
   (`container-type: inline-size`), so the height still follows content.

## content-visibility for long pages

```css
.section {
  content-visibility: auto;
  contain-intrinsic-size: auto 40rem;
}
```

1. **`auto` skips the rendering of a section that is off screen** (MDN), and
   renders it as it comes near. Its content stays available to find-in-page,
   the tab order and selection.
2. **`contain-intrinsic-size` is the placeholder size** while it is skipped.
   With `auto`, the browser remembers the last rendered size. Checked: an
   off-screen section with `auto 500px` measured 500 px in both engines.
   Without a placeholder the section counts as empty and the scroll bar
   jumps as sections render.
3. **Use it for long pages of independent sections** (articles, long lists
   of cards), not for the first screen.
4. Baseline newly available (2025-09-15); a browser without it renders
   everything, which is the old behaviour: an enhancement.

## Layout thrash

A script that reads a layout value (`offsetHeight`,
`getBoundingClientRect()`) after it changed a style forces the browser to
lay out at once; in a loop that is one layout per item.

1. **Do not measure in order to lay out.** Container queries, `clamp()`,
   `aspect-ratio`, intrinsic grids and anchor positioning remove most
   measurements.
2. **When a script must measure**, read everything first, then write
   everything; or let a `ResizeObserver` report sizes.
3. **Write custom properties, not styles**: the script sets
   `el.style.setProperty("--progress", value)` and CSS draws. The audit
   reports scripts that write style properties (`style-assignment`).

## The critical path

1. **Global CSS is small.** The global stylesheets of this topic's templates
   with both components built to 8.25 kB, 2.79 kB compressed with gzip
   (Vite 8.4.6). Everything component-specific lives in modules that load
   with their components.
2. **Vite inlines `@import` at build time**: no chain of requests in
   production. Do not `@import` a URL from another origin; it is a request
   that blocks rendering.
3. **CSS of a lazily loaded route is split into its own file** and loads
   with that route (topic `vite`).
4. **Do not hand-inline "critical CSS"** into the HTML. With a small global
   stylesheet the gain is small, and a hand copy drifts from the source.
5. **Fonts are on the critical path too**: preload only what the first
   screen uses (see [color-and-type.md](color-and-type.md)).

## Unused CSS

1. **Modules die with their component**: the build includes a module only
   when a component imports it. Delete the component and its styles go too.
2. **Global classes do not**: before deleting a layout primitive or a
   utility, search the code for its name; after, run the tests.
3. **Unused tokens**: search for `var(--name` before removing a token; the
   contract test (`templates/css/css-contract.test.ts`) fails on a token
   that is read and no longer defined.
4. **The browser's coverage tool** shows which rules a page used; check
   several pages and states before deleting anything it marks.

## Selectors

1. **Keep selectors short**: one class, an attribute or a pseudo-class, at
   most three parts. Long descendant chains tie styles to markup and raise
   specificity; `css-audit.ts` reports more than three parts
   (`deep-selector`).
2. **Anchor `:has()` to a class**: `.field:has(:user-invalid)`, not a bare
   `:has(:user-invalid)`, which matches every ancestor of the field up to
   `html`.
3. **No universal selector at the end of a chain** (`.list *`) outside the
   reset: it matches every descendant.

## Print

```css
@media print {
  :root, :root.dark { color-scheme: light; }
  nav, .actions, video { display: none; }
  a[href^="http"]::after { content: " (" attr(href) ")"; }
  .card, figure, tr { break-inside: avoid; }
  @page { margin: 2cm; }
}
```

1. **Print in the light theme**: with `color-scheme: light` under `print`,
   the `light-dark()` tokens resolved to their light values on a page that
   was dark on screen (checked in both engines with print emulated).
2. **Hide what cannot be used on paper**: navigation, buttons, video.
3. **Show where links go**: the `::after` above printed the URL in both
   engines.
4. **Keep things together** with `break-inside: avoid` on cards, figures
   and table rows.
5. **Backgrounds may be left out when printing**: with the initial value
   `economy` the browser may change the look to print well (MDN). Set
   `print-color-adjust: exact` only on an element whose background carries
   meaning, such as a status badge. Baseline newly available (2025-05-01).
