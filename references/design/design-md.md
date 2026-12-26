# DESIGN.md: the look of a product in one file

Read this to read, write, change or check a `DESIGN.md`. It is a plain text file for agents
and people: values in the front matter, reasons in the text. `AGENTS.md` says how to build;
this file says how it should look. Checked with `@google/design.md` 0.5.0 on 2026-12-26; the
format calls itself "alpha".

## Contents

- Reading one
- When a project should have one
- The format
- Writing one from existing code
- Checking it
- Decisions

## Reading one

1. Look in the root, then in the folder of the surface. The nearer one wins for its surface.
2. **What ships is the CSS.** If the file and the token file differ, say so. Do not
   choose one silently.
3. From then on each choice follows it. If a page really needs something else, change the
   `DESIGN.md` first, not the page.

## When a project should have one

When more than one page or more than one agent builds the look. A tool with three screens has
its look in the token file, and a second file only gets old. Propose it; do not add it unasked.

## The format

`templates/design/DESIGN.md` has all sections. The front matter:

```yaml
name: Sample Product
colors:
  background: "oklch(1 0 0)"
  primary: "oklch(0.55 0.2 264)"
  primary-foreground: "oklch(1 0 0)"
  dark:
    background: "oklch(0.145 0 0)"
rounded:
  lg: 0.625rem
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.primary-foreground}"
```

1. **Names are those of the token file** without the dashes: `primary` is `--primary`, `rounded.lg`
   is `--radius-lg`. Two sets of names for one thing drift apart.
2. **Every colour is in quotes.** YAML reads `primary: #fff` as a name without a value;
   `design-md-check.ts` reports it as broken.
3. **The format has one value per name and knows no themes.** Put the dark values into the group
   `dark`; groups are allowed, and `design-md-check.ts` reads `light` and `dark` as themes.
4. **Write a grey with the hue 0, not `none`:** the linter calls `oklch(1 0 none)` an invalid
   colour. In the token file `none` stays right; `design-md-check.ts` treats the two as equal.
5. **`{colors.primary}` refers to a value.** Components refer, they do not repeat values.
   A component that names both text and ground gets its contrast checked, so give each theme
   its own entry (`page`, `page-dark`).
6. **The order of the sections is fixed:** Overview, Colors, Typography, Layout, Elevation & Depth,
   Shapes, Motion & Micro-interaction, Voice & Content Strategy, Components, Do's and Don'ts.
   Others may be added; what does not apply is left out.
7. **The text holds what values cannot:** what the accent may not do, why there are no
   shadows, what was rejected.

## Writing one from existing code

1. Take the values from the token file and the variants from the components. Write nothing the
   code does not have: an invented token is used by the next agent.
2. Look at the running pages and say in one paragraph what the product feels like and why.
3. Ask the owner only for what no code shows: who it is for, what it must never look like.
   Offer two or three answers.
4. Never overwrite an existing file. Show what would change.

## Checking it

```bash
bunx @google/design.md lint DESIGN.md
bun <skill>/scripts/design/design-md-check.ts DESIGN.md --css src/styles/tokens.css
```

1. **The linter checks the file in itself:** a reference to nothing and an invalid colour are
   errors, exit code 1. A pair of text and ground at 1.89:1, sections in the wrong order and a
   file without any values are only warnings, and the **exit code is 0**. Read the output;
   the exit code alone proves little. In a pipeline test `summary.warnings` too.
2. **It does not see the CSS.** `design-md-check.ts` compares each colour, radius, space and
   duration with the token of the same name in each theme, and fails when nothing could
   be compared.
3. **The contrast of what ships** is checked in the CSS: `scripts/css/contrast-check.ts`.
4. **The file is not the source of the CSS.** The linter can export variables
   (`export --format css-vars`), as hex and with one theme: that loses `oklch()` and
   `light-dark()`. The token file stays the source.

## Decisions

The last section is a table: date, decision, reason, what was rejected. The rejected
idea is the useful half: without it the next review proposes it again.
