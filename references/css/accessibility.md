# Accessibility that styles owe

Read this when styling anything a person reads or operates, and before a
review of a page. The thresholds are from WCAG 2.2 (its Understanding pages,
read on 2026-12-21); behaviour was run in Chromium 161 and Firefox 162.
What the markup and the components owe (names, roles, keyboard) is the
topic `react` and the topic `shadcn-base-ui`; this file covers what CSS can
break or fix.

## Contents

- Focus
- Contrast
- Target size
- Motion
- Zoom, reflow and text spacing
- Forced colours
- More contrast
- Content that appears on hover or focus
- A check before a style is done

## Focus

| Criterion | Level | Asks |
| --- | --- | --- |
| 2.4.7 Focus Visible | AA | Keyboard focus is visible |
| 2.4.11 Focus Not Obscured (Minimum) | AA | The focused element is not entirely hidden by the page's own content |
| 1.4.11 Non-text Contrast | AA | The ring has 3:1 against what is next to it |
| 2.4.13 Focus Appearance | AAA | A ring at least as large as a 2 CSS px perimeter, 3:1 between focused and not |

1. **One ring for the app**, in the base layer:

   ```css
   :focus-visible {
     outline: var(--focus-width) solid var(--ring);
     outline-offset: var(--focus-offset);
   }
   ```

   With `--focus-width: 2px` and an offset it is larger than the AAA
   minimum; its colour must still reach 3:1.
2. **Never `outline: none`.** A component that draws its own ring with
   `box-shadow` keeps the outline of the ring above as a transparent line:
   `outline-color: transparent` on `:focus-visible`. In forced-colours
   mode both engines removed the `box-shadow` and painted the transparent
   outline in a system colour (checked), so the ring survives only through
   the outline.
3. **Check the ring on every surface**: the page, a card, the primary
   button, a popup. `--ring` must reach 3:1 against each surface it touches; with
   an offset that is the one around the control.
4. **Sticky headers must not cover the focused element.** Set
   `scroll-padding-block-start` on `html` to the header's height (the reset
   reads `--header-height`), so focus and in-page links stop below it.

## Contrast

WCAG 2.2 1.4.3 (AA): 4.5:1 for text, 3:1 for large text (18pt, or 14pt
bold: about 24 px and 18.5 px). 1.4.11 (AA): 3:1 for the parts of controls
and graphics needed to use them. Details and checking: see
[color-and-type.md](color-and-type.md).

1. **Check pairs in every theme**, light, dark and more contrast. A token
   that passes in light can fail in dark.
2. **Text over images needs a scrim** (a gradient or a surface behind the
   text) and is checked against the part of the image closest to it: the
   lightest for light text, the darkest for dark text. The numbers and the CSS:
   [surfaces.md](surfaces.md), "Text on a picture".
3. **State is never colour alone**: an error has text, a selected tab has
   a bar or weight, a link in text is underlined.

## Target size

WCAG 2.2 2.5.8 (AA): targets at least 24 by 24 CSS px, or spaced so that a
24 px circle centred on each does not touch another target or its circle.
2.5.5 (AAA): 44 by 44.

1. **Size controls from padding and `min-block-size`**, not a fixed
   `height`: `min-block-size: 2.75rem` for primary actions, at least
   `1.5rem` for any target.
2. **A small icon button gets a larger hit area** without a larger look:

   ```css
   .icon-button { position: relative; }
   .icon-button::after { content: ""; position: absolute; inset: min(0px, (100% - 2.75rem) / 2); }
   ```

   A point 8 px outside a 16 px button hit the button in both engines.
   `overflow: clip` on the button cuts the area off.
3. **Links inside a sentence are exempt** (the "inline" exception), not the
   links of a navigation.

## Motion

2.2.2 (A): content that moves by itself for more than five seconds beside
other content needs a pause. 2.3.3 (AAA): motion caused by an interaction
can be turned off. The token file meets both mechanisms for transitions;
scroll-driven motion needs its own query. See [motion.md](motion.md).

## Zoom, reflow and text spacing

| Criterion | Level | Asks |
| --- | --- | --- |
| 1.4.4 Resize Text | AA | Text resizes to 200% without loss |
| 1.4.10 Reflow | AA | No scrolling in two directions at 320 CSS px wide (or 256 px tall for content that scrolls sideways, such as vertical text) |
| 1.4.12 Text Spacing | AA | Nothing is lost when line height is 1.5, paragraph spacing 2, letter spacing 0.12 and word spacing 0.16 times the font size |

1. **Font sizes in `rem`** follow the reader's default font size; `px`
   ignores it. `css-audit.ts` reports `px` font sizes.
2. **Fluid type within the zoom limit** (see [responsive.md](responsive.md)).
3. **No fixed heights on boxes with text**: larger spacing and zoom make
   the text overflow them (see [layout.md](layout.md)).
4. **Check the page at 320 px wide**: intrinsic layouts reflow there by
   themselves; a fixed `min-width` or a wide table does not. Tables and
   maps may scroll on their own, inside a wrapper with `overflow-x: auto`,
   `tabindex="0"` and a name ([touch-and-scroll.md](touch-and-scroll.md)).
5. **Test text spacing** with a style a test injects:

   ```css
   * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
   p { margin-block-end: 2em !important; }
   ```

6. **Never disable zoom** with `user-scalable=no` or `maximum-scale=1` in the
   viewport meta tag.

## Forced colours

Windows contrast themes replace the page's colours with a few system
colours. Checked with forced colours emulated, in both engines: backgrounds
and text took system colours, `box-shadow` was removed, and a transparent
outline became visible.

1. **Do not fight it.** The defaults are right for almost everything.
2. **Draw with borders and outlines, not with shadows or backgrounds
   alone**: a card whose edge is only a shadow loses its edge. A
   `1px solid transparent` border became a visible border in forced
   colours (checked).
3. **Icons use `currentColor`** (`fill: currentColor`): an icon filled with
   it took the forced text colour (checked).
4. **Repairs go in `@media (forced-colors: active)`**, with system colours:
   `Canvas`, `CanvasText`, `LinkText`, `ButtonFace`, `ButtonText`,
   `Highlight`, `GrayText`.
5. **`forced-color-adjust: none`** only where the colour is the content: a
   colour swatch, a chart legend. Everywhere else it hides the user's
   theme.

## More contrast

`@media (prefers-contrast: more)` (Baseline widely available) asks for
stronger edges and text. Repair in the token file, not in modules:

```css
@media (prefers-contrast: more) {
  :root { --border: light-dark(var(--gray-500), var(--gray-400)); --muted-foreground: var(--foreground); }
}
```

## Content that appears on hover or focus

WCAG 2.2 1.4.13 (AA): content that appears on hover or focus can be
dismissed without moving the pointer or focus (Escape), can be hovered
itself without disappearing, and stays until it is dismissed or no longer
relevant. A CSS-only `:hover` tooltip cannot be dismissed, and with a
gap to its trigger it cannot be hovered: use a popover or
the component library's tooltip, and never put the only name of a control
in it.

## A check before a style is done

`scripts/accessibility/page-audit.ts` (topic `accessibility`) checks the
first, second and fifth line on a running page; the rest is done by hand.

```
- [ ] Tab through: every control shows the ring, nothing focused is hidden
- [ ] Contrast of every new pair, light and dark
- [ ] Targets at least 24 by 24 CSS px or spaced
- [ ] Reduced motion on: nothing slides, nothing scrolls by itself
- [ ] 200% zoom and 320 px width: nothing cut off, no sideways scroll
- [ ] Forced colours on: edges, rings and icons visible
```
