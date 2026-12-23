# CSS: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

## When this topic applies

1. A task writes, changes or reviews a `.css` file, a `.module.css` file, a
   `style` attribute or a script that sets a style.
2. A page or component is built or restyled, a theme or dark mode is added,
   or a layout breaks at some width.
3. A review finds styles that fight each other, flash, overflow or ignore
   the reader's settings.

What Vite does with CSS files (modules, the pipeline, the build target) is
the topic `vite`. The components on Base UI, their state attributes, the
theme switch and the shadcn token names are the topic `shadcn-base-ui`.
Component tests in a real browser are the topic `vitest`. This folder
covers how to write the CSS itself.

## The workflow

```
- [ ] 1. Read the tokens and the layout primitives the project has; reuse before adding
- [ ] 2. Copy the nearest template (tokens, reset, layouts, card, accordion); edit the SUBJECT blocks
- [ ] 3. Write the browser test of what must hold (layout at two widths, focus, theme); see it fail
- [ ] 4. Write the module: one order statement, @layer components, tokens only, logical properties
- [ ] 5. bun <skill>/scripts/css/module-types.ts --write      (exact class names for TypeScript)
- [ ] 6. bun <skill>/scripts/css/css-audit.ts ; bun <skill>/scripts/css/baseline-check.ts
- [ ] 7. bun run typecheck ; bun run test ; bun run build
- [ ] 8. Look at it: narrow and wide, light and dark, keyboard only, reduced motion, forced colours, 200% zoom
- [ ] 9. Report: tokens added, features below Baseline widely available and their fallbacks, what the scripts said
```

## Vocabulary

- **Token**: a custom property that names a design decision. **Primitive**:
  a raw value only the token file reads (`--gray-200`). **Semantic token**:
  a role every component may read (`--border`). **Component token**: a
  custom property a component defines from semantic tokens
  (`--card-padding`).
- **Layer**: a cascade layer. **Order statement**: the one `@layer` line
  that names all layers.
- **Intrinsic layout**: a layout that follows its content and the room it
  gets, with no breakpoint.
- **Container**: an element with `container-type`, which its descendants can
  query and measure with container units.
- **Hook**: a data or ARIA attribute, or a custom property, that a script or
  a library sets and CSS selects or reads.
- **Baseline widely available / newly available / limited**: the status of
  a feature in web-features: in every core browser for 30 months, in every
  core browser for less, or not yet in all of them.
- **Enhancement**: a feature whose absence leaves a finished page.
- **Lowering**: the build rewriting new syntax for older targets.
