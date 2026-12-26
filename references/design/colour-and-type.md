# Colour and type: choosing them

Read this to choose a palette, an accent, a dark theme, fonts or a scale. The
notation, the contrast limits and the loading of fonts are in
`references/css/color-and-type.md`; the tokens in `references/css/tokens.md`. This is
judgement, except where a limit is named.

## Contents

- Shares before hues
- Choosing the hues
- Neutrals and steps
- The dark theme
- The colours of a calm day
- Families
- The scale
- Setting text
- Numbers

## Shares before hues

A palette is as much a matter of amounts as of values: one ground with most of the
surface, one ink, a second ink, one or two steps of surface, one accent, and colours of
state that appear only with a state. Write the shares down: "ground 80%, ink, the accent
on the one action".

An accent in ten places means nothing. On one action it means "here".

## Choosing the hues

1. **From the subject or the brand,** not from the category. With a brand keep the hue and
   move the lightness.
2. **The accent acts, the colours of state report.** Choose the accent from a hue that no
   state uses. A green main button in a product that reports health reads as "all is well".
3. **Where the person is** in the navigation is drawn with a neutral tint. In the accent it
   competes with the action.
4. **A metaphor does not bring its colour.** Coffee does not have to be brown: every product
   with the same metaphor lands there.
5. **Alternatives differ in hue,** not in lightness. One light, one dark and one warm
   version are one palette three times.
6. **One hue can be the whole system:** ground and one colour, the rest mixed from the two.
   Check each mixed step of text for contrast.
7. **Colour never stands alone for a state:** add a word or a shape.

## Neutrals and steps

1. **Tint the greys a little** towards the main hue (a chroma of 0.004 to 0.012). They
   then belong to the palette. Pure greys next to a warm brand look dirty.
2. **A step is a change of lightness.** Under the pointer move by 0.06 to 0.09 in `L`, not
   to another hue.
3. **Very light and very dark steps carry less chroma,** or they leave the range of the
   screen and the browser changes them.
4. **Text on a coloured surface** is tinted from that surface. A neutral grey on it looks
   dull.
5. **A pale accent is a surface.** For text it needs a darker sibling of its own.

## The dark theme

1. **It is a palette of its own,** not an inversion. Surfaces get lighter as they rise;
   shadows hardly show and give way to steps of tone.
2. **Strong colours lose chroma and gain lightness.** The light theme's blue vibrates on
   black.
3. **No pure white for long text on near black:** it glares.
4. **Each pair is checked again.** `scripts/css/contrast-check.ts` reads both themes.
5. **Pictures and logos too:** a dark logo disappears.

## The colours of a calm day

Before a screen is done, list the strongest colours visible when nothing is wrong, and
what each says. If the loudest ones say "press" and "careful", the screen will not feel
calm, however good its parts are.

## Families

1. **One family, or two that differ clearly:** one for display, one for text. Two similar ones
   look like a mistake.
2. **A third only for a job,** such as code.
3. **Choose for this subject** and name the exact family. The face that every generated page
   loads says nothing about this one.
4. **Check first:** the licence, the scripts of the product's languages, the weights that
   exist. A missing weight is faked by the browser and looks smeared.
5. **The system font is a good choice** for a tool: fast, familiar, complete.
6. **Narrow widths** are for large lines and very short labels.

## The scale

1. **Five or six sizes, far apart.** Nine nearly equal ones mean that nothing leads. Ratio
   1.125 to 1.2 for work and reading, 1.25 to 1.333 for pages that persuade.
   `scripts/css/fluid-scale.ts` makes the tokens.
2. **From the text to the main heading at least three times** on a page that persuades, on a
   wide screen. On a phone the fluid scale lowers it, so that the headline stays short.
3. **Text 16 px or more in public,** 14 px in dense screens, 12 px as the floor.
4. **Large type is set tighter:** line height 1.05 to 1.2, tracking 0 to -0.03em. Small type
   never gets negative tracking.

## Setting text

1. **45 to 75 characters in a line** of running text, line height 1.5 to 1.6.
2. **Aligned at the start** (left in English). Centred is for a few short lines.
3. **A headline has two lines at most.** Cut words first, then widen, then shrink.
4. **One way of emphasis at a time:** size, weight or colour.
5. **Sentence case** for headings and buttons, unless the brand decided otherwise.
6. **Weight 400 and 600** do more than four neighbouring weights.
7. **Selection, text cursor, underline and scroll bar** can have the palette too. It costs four
   lines and nobody expects it. Check the contrast of the text on the selection.

## Numbers

1. **Figures of equal width** where numbers stand below each other or change:
   `font-variant-numeric: tabular-nums`.
2. **Aligned at the end in columns** (right in English), the unit in the header.
3. **A figure and its unit do not break apart.**
