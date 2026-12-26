# Colour and type

Read this when choosing or deriving colours, checking contrast, supporting
wide-gamut screens, loading fonts, using a variable font, or setting how
text wraps. Behaviour was run in Chromium 161 and Firefox 162 on
2026-12-21; support is from web-features 3.51.0; contrast thresholds are
from WCAG 2.2.

## Contents

- Colours in oklch()
- Deriving colours: color-mix() and relative colours
- Wide gamut with a fallback
- Contrast
- Fonts: loading without layout shift
- Variable fonts
- Text wrapping and numbers

## Colours in oklch()

`oklch(L C H)`: lightness from 0 to 1, chroma (colourfulness), hue in
degrees. Baseline widely available since 2025-11-09.

1. **Write tokens in `oklch()`.** Lightness is the first number and follows
   what the eye sees, so a light and a dark step, or a hover one step darker,
   are read off the numbers.
2. **Greys get the hue `none`, never `0`.** A hue of 0 is red, and mixing
   pulls towards it: `color-mix(in oklch, oklch(1 0 0) 50%, oklch(0.5 0.2
   264))` gave hue 312, the same with `none` gave 264, in both engines.
3. **Keep one notation for the token file.** Mixed notations hide two
   tokens that are the same colour.

## Deriving colours: color-mix() and relative colours

```css
--primary-tint: color-mix(in oklch, var(--primary) 12%, transparent);
--primary-hover: color-mix(in oklch, var(--primary), black 12%);
```

1. **`color-mix()` is the default derivation.** Baseline widely available
   since 2025-11-09. Mix in `oklch` so a mix keeps its hue.
2. **Relative colours** change one channel of a token:

   ```css
   .badge { background: color-mix(in oklch, var(--primary), var(--background) 20%); }
   @supports (color: oklch(from red l c h)) {
     .badge { background: oklch(from var(--primary) calc(l + 0.1) c h); }
   }
   ```

   They are Baseline newly available (2024-09-16), and a build cannot lower
   a relative colour that reads a `var()`: Vite 8.4.6 kept it unchanged
   with its default target. A fallback declaration before it is lost, because
   the value holds a `var()` (see
   [progressive-enhancement.md](progressive-enhancement.md)): use `@supports`.
3. **Derived colours live in the token file** when more than one component
   needs them. A module may derive a tint for its own use.
4. **Never derive text colour from a tint without checking contrast.**

## Wide gamut with a fallback

`oklch()` can name colours outside sRGB that P3 screens show.

```css
@layer tokens {
  :root { --brand-500: oklch(0.55 0.2 264); }        /* inside sRGB */
  @media (color-gamut: p3) {
    :root { --brand-500: oklch(0.55 0.26 264); }      /* more chroma where it shows */
  }
}
```

1. **Base tokens stay inside sRGB.** Their contrast was checked as they
   are; a colour the screen cannot show is changed by the browser, and the
   checked contrast no longer holds.
2. **Raise chroma under `@media (color-gamut: p3)`** for accents, not for
   text. `color-gamut` and `color()` are Baseline widely available.

## Contrast

WCAG 2.2, level AA, checked against the Understanding pages on 2026-12-21:

| What | Minimum | Criterion |
| --- | --- | --- |
| Text | 4.5:1 | 1.4.3 |
| Large text (at least 18pt, or 14pt bold: about 24 px and 18.5 px) | 3:1 | 1.4.3 |
| Parts of controls and graphics needed to understand them (borders of inputs, icons, the focus ring) | 3:1 against what is next to them | 1.4.11 |

1. **Ratios are not rounded**: 4.499:1 fails 4.5:1.
2. **Check every pair a person reads, in every theme**: text on surface,
   muted text on muted surface, the input border on the background, the
   ring on every surface it touches. Run
   `bun <skill>/scripts/css/contrast-check.ts <token files>` after every change of a
   colour token: it checks the usual pairs in every theme. Name the pairs that your
   components add with `--pair`, a derived colour such as
   `color-mix(in oklch, var(--primary), black 12%)` too. It does not see which colours
   meet on the page: axe on the rendered page does.
3. **Disabled controls are exempt** but must still look disabled.
4. **`contrast-color(<colour>)`** returns white or black: white for dark
   navy and black for pale yellow in both engines. It is Baseline newly
   available (2026-04-10); keep a token outside `@supports (color: contrast-color(red))`.

## Fonts: loading without layout shift

1. **System fonts need no loading** (`system-ui, sans-serif` in the token
   file). Use a web font only when the design needs it.
2. **Self-host WOFF2 files** and declare them with `@font-face`; preload
   only the one or two files the first screen needs:

   ```html
   <link rel="preload" href="/fonts/body.woff2" as="font" type="font/woff2" crossorigin />
   ```

   A font preload needs `crossorigin`, also for a file of the same origin
   (MDN, `rel="preload"`).
3. **`font-display: swap`** shows the fallback at once and swaps when the
   font arrives. MDN describes it as an extremely small block period and an
   infinite swap period. `optional` gives no swap period: the font is used
   only if it is ready almost at once. Use `swap` for text, so no text is
   invisible.
4. **Match the fallback to the web font** so the swap moves almost nothing:

   ```css
   @font-face {
     font-family: "Body Fallback";
     src: local("Arial");
     size-adjust: 104%;       /* SUBJECT: measured for the web font */
     ascent-override: 92%;
     descent-override: 24%;
   }
   :root { --font-sans: "Body", "Body Fallback", system-ui, sans-serif; }
   ```

   `size-adjust: 110%` made the same text 10% wider in both engines. The
   metric overrides (`ascent-override`, `descent-override`,
   `line-gap-override`) are Baseline newly available since 2026-12-14; a
   browser without them uses the fallback unadjusted, which is the
   behaviour before the change.
5. **Load every weight and style the design uses.** A missing bold is
   synthesised by the browser and looks wrong.

## Variable fonts

```css
@font-face {
  font-family: "Body";
  src: url("/fonts/body.woff2") format("woff2");
  font-weight: 100 900;   /* the range of the wght axis */
  font-stretch: 75% 100%; /* the range of the wdth axis */
}
```

1. **Declare the axis ranges in `@font-face`** and set them with the normal
   properties: `font-weight: 650`, `font-stretch: 87.5%`. With a variable
   font, 300 and 700 rendered at different widths in both engines.
2. **Do not use `font-variation-settings` for weight or width.** It is one
   inherited list: a child that sets `"wght" 700` drops the parent's
   `"wdth" 75`. Checked: the child came out at full width, while a child
   with `font-weight: 700` kept the narrow width. Keep the property for
   custom axes that have no property of their own.

## Text wrapping and numbers

1. **`text-wrap: balance` for headings and short text**: lines of similar
   length, no single word on the last line. Baseline widely available since
   2026-11-13.
2. **`text-wrap: pretty` for paragraphs**: avoids a short last line. On
   2026-12-21 it was in Chromium and Safari, not in Firefox; there it wraps
   as usual, which is a finished result.
3. **`overflow-wrap: break-word`** on text elements keeps a long word or URL
   inside its box (the reset sets it). A flex or grid item also needs
   `min-inline-size: 0`, or `overflow-wrap: anywhere`; a table cell, `anywhere`.
4. **`hyphens: auto` needs a `lang` attribute** on the element or an
   ancestor. Without one, a long German word overflowed its box in both
   engines; with `lang="de"` it was hyphenated.
5. **`font-variant-numeric: tabular-nums`** for numbers in columns, prices
   and timers, so digits line up and do not jitter. Not globally: prose
   reads better with proportional digits.
6. **Unitless `line-height`** (`1.5`), so it scales with each element's
   font size.
