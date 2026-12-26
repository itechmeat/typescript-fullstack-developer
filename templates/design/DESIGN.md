---
name: Sample Product
description: SUBJECT - one sentence on what the product feels like.
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.145 0 0)"
  muted: "oklch(0.97 0 0)"
  muted-foreground: "oklch(0.54 0 0)"
  primary: "oklch(0.55 0.2 264)"
  primary-foreground: "oklch(1 0 0)"
  destructive: "oklch(0.577 0.245 27.3)"
  dark:
    background: "oklch(0.145 0 0)"
    foreground: "oklch(0.985 0 0)"
    muted: "oklch(0.269 0 0)"
    muted-foreground: "oklch(0.708 0 0)"
    primary: "oklch(0.75 0.13 264)"
    primary-foreground: "oklch(0.145 0 0)"
    destructive: "oklch(0.704 0.191 22.2)"
typography:
  body:
    fontFamily: "system-ui, sans-serif"
    fontSize: 1rem
    lineHeight: 1.5
rounded:
  lg: 0.625rem
spacing:
  s: 1rem
motion:
  fast:
    duration: 120ms
  normal:
    duration: 200ms
components:
  page:
    backgroundColor: "{colors.background}"
    textColor: "{colors.foreground}"
  hint:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.muted-foreground}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
    rounded: "{rounded.lg}"
  error-text:
    backgroundColor: "{colors.background}"
    textColor: "{colors.destructive}"
  page-dark:
    backgroundColor: "{colors.dark.background}"
    textColor: "{colors.dark.foreground}"
  hint-dark:
    backgroundColor: "{colors.dark.muted}"
    textColor: "{colors.dark.muted-foreground}"
  button-primary-dark:
    backgroundColor: "{colors.dark.primary}"
    textColor: "{colors.dark.primary-foreground}"
  error-text-dark:
    backgroundColor: "{colors.dark.background}"
    textColor: "{colors.dark.destructive}"
---

<!--
  Template. The values are those of templates/css/tokens.css. SUBJECT: every value and
  every sentence. Delete a section that does not apply; do not invent rules to fill it.
  The token file is what ships: scripts/design/design-md-check.ts compares the two.
  Reading: references/design/design-md.md
-->

## Overview

SUBJECT: one paragraph. What does it feel like, for whom, where is it used? A calm board
for people who plan the day of others, read at a glance in a bright office and on a phone.

- Kinds of surfaces: the application is for work, the public site persuades.
- Tokens: `src/styles/tokens.css`. Components: `src/ui/`.

## Colors

- Ground and ink carry the page. The accent is for the one main action and for links.
- The accent never marks where the person is; the navigation uses `muted`.
- Colours of state appear only with a state, always with a word.

## Typography

One family. Sizes from the fluid scale, six at most on a page. Figures of equal width in tables.

## Layout

One width of the content. Gaps from the scale. Table rows of at least 40 px. The lowest width is 320 px.

## Elevation & Depth

Surfaces are separated by a step of tone. Only what floats has a shadow, and it keeps a border for forced colours.

## Shapes

One base radius. A box around a rounded one has its radius plus the space between them.

## Motion & Micro-interaction

Calm. Answers to an action take `fast` or `normal`. Nothing moves by itself.

## Voice & Content Strategy

Plain and exact, in the words of the trade. Sentence case. A button says what happens.

## Components

- **Button**: one primary in a group; Cancel is the quiet variant; loading keeps the width.
- **Field**: a visible label, a hint below, the error in the place of the hint.

## Do's and Don'ts

- Do show each state as a word and a mark.
- Don't add a tile with an icon for a single number: a line of type is enough.

## Decisions

| Date    | Decision                  | Reason                          | Rejected  |
| ------- | ------------------------- | ------------------------------- | --------- |
| SUBJECT | Follow the device's theme | Used in the office and at night | Dark only |
