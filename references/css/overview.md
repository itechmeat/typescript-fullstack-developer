# CSS: overview and workflow

Read this file first for any work on styles: a stylesheet, a CSS Module,
a token, a layout, a theme, an animation, the look of a form control. It
gives the rules that always hold and says which other file of the folder
a task needs.

Behaviour stated in this folder was run in Chromium 161 and Firefox 162
(Playwright 1.66.1) and built with Vite 8.4.5 and Lightning CSS 1.33.0 on
2026-12-21. WebKit could not run on the checking machine, so Safari facts
come from the Baseline data only. Support statements come from web-features
3.51.0 (the Baseline data), read on 2026-12-21. The current browsers on
that day were Chrome and Edge 159, Firefox 162 and Safari 27.3.

## Contents

- What "CSS" means here
- When this topic applies
- Rules that always apply
- The workflow
- Vocabulary
- Mistakes agents make
- Which file to read
- Tools of this topic

## What "CSS" means here

1. **Plain CSS and CSS Modules over custom properties.** Global stylesheets
   hold the layer order, the reset, the tokens and the layout primitives.
   Each component has one CSS Module next to it. No utility-class framework,
   no CSS-in-JS runtime, no pre-processor.
2. **The platform first.** A selector, a container query or a native
   element replaces a script, a breakpoint ladder or a wrapper element.
   A script only sets state (an attribute, a custom property); CSS draws it.
3. **Baseline decides what is safe.** A feature is used freely only when it
   is Baseline widely available; anything newer is an enhancement with a
   fallback that still looks finished. See
   [progressive-enhancement.md](progressive-enhancement.md).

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

## Rules that always apply

1. **Layers decide, not specificity.** One order,
   `@layer reset, tokens, base, components, utilities;`, opens the global
   stylesheet and every CSS Module. A misspelt layer name becomes a new
   layer that beats all others. See [architecture.md](architecture.md).
2. **Every value a design decides is a token.** Colours, radii, shadows,
   durations, type and space sizes live in the token file; modules read
   `var(--token)`. A literal colour in a module ignores the theme. See
   [tokens.md](tokens.md).
3. **A theme changes `color-scheme`, not the tokens.** Each colour token
   holds both values in `light-dark()`. See [tokens.md](tokens.md).
4. **No breakpoint ladders.** Intrinsic grids and flex, `clamp()` tokens and
   container queries first; a viewport media query only for the page frame.
   See [layout.md](layout.md) and [responsive.md](responsive.md).
5. **Logical properties.** `margin-inline-start`, not `margin-left`, so
   right-to-left languages work without a second stylesheet. See
   [layout.md](layout.md).
6. **State comes from the markup.** `:has()`, `:user-invalid`, data and ARIA
   attributes, not a class that a script adds. See
   [selectors-and-state.md](selectors-and-state.md).
7. **Focus is always visible.** Never `outline: none`; style
   `:focus-visible`. See [accessibility.md](accessibility.md).
8. **Motion reads duration tokens, and the token file stops it.** Scroll-
   driven animations sit inside `@media (prefers-reduced-motion:
   no-preference)` because a zero duration does not stop them. See
   [motion.md](motion.md).
9. **Native elements before rebuilt ones.** `<dialog>`, `popover`,
   `<details name>` give focus, keyboard and dismissal for free. See
   [native-elements.md](native-elements.md).
10. **No `!important`, no large `z-index`, no fixed heights, no font sizes
    in px.** Each has a better tool. See [mistakes.md](mistakes.md).
11. **Check in a real browser.** A style is done when it was seen to work at
    two widths, in light and dark, by keyboard, with reduced motion and with
    forced colours. A test that computes styles needs a real browser.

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

## Mistakes agents make

| Mistake | Why it is wrong | File |
| --- | --- | --- |
| A media query per breakpoint for a grid | `repeat(auto-fit, minmax())` does it with no query | [layout.md](layout.md) |
| A wrapper `div` for spacing or centring | `gap` and the content grid do it on the parent | [layout.md](layout.md) |
| `!important` to win over a library | A later layer wins without it | [architecture.md](architecture.md) |
| `.dark .card { ... }` in a module | The tokens already switched; the rule doubles every colour | [tokens.md](tokens.md) |
| `@property` for a theme colour | It is computed once on `:root`; a dark region keeps the light value | [tokens.md](tokens.md) |
| `outline: none` on focus | Keyboard users lose their place | [accessibility.md](accessibility.md) |
| `transition: all` | Animates layout properties and anything added later | [motion.md](motion.md) |
| Scroll-driven animation outside the motion query | A 0s token turns it into a jump, it still runs | [motion.md](motion.md) |
| A modal built from `div`s | Misses focus trap, Escape, inert background, top layer | [native-elements.md](native-elements.md) |
| `:invalid` for form errors | Shows errors before the user typed | [selectors-and-state.md](selectors-and-state.md) |
| `z-index: 9999` | Fights other stacking contexts; the top layer and `isolation` solve it | [mistakes.md](mistakes.md) |
| A new feature used bare | Older browsers drop it and the page breaks | [progressive-enhancement.md](progressive-enhancement.md) |

## Which file to read

| Task | File |
| --- | --- |
| Layers, the reset, where styles live, CSS Modules, `@scope`, nesting, naming | [architecture.md](architecture.md) |
| Tokens, theming and dark mode, `light-dark()`, registered properties | [tokens.md](tokens.md) |
| Grid, flex, `gap`, subgrid, logical properties, right-to-left, viewport units | [layout.md](layout.md) |
| Container queries and units, fluid type and space, the media queries that remain | [responsive.md](responsive.md) |
| `:has()`, `:is()`, `:where()`, focus and form states, style queries, data and ARIA hooks | [selectors-and-state.md](selectors-and-state.md) |
| `oklch()`, relative colours, `color-mix()`, wide gamut, contrast, fonts, `text-wrap` | [color-and-type.md](color-and-type.md) |
| Transitions, `@starting-style`, view transitions, scroll-driven animations, reduced motion | [motion.md](motion.md) |
| `<dialog>`, popover, invokers, `<details>`, select, form controls, anchor positioning | [native-elements.md](native-elements.md) |
| Baseline, `@supports`, fallbacks, checking support | [progressive-enhancement.md](progressive-enhancement.md) |
| Overlays that scroll, gestures, fields and edges on a phone | [touch-and-scroll.md](touch-and-scroll.md) |
| Containment, `content-visibility`, layout cost, critical and unused CSS, print | [performance.md](performance.md) |
| Focus, contrast, target size, motion, zoom and reflow, forced colours | [accessibility.md](accessibility.md) |
| Vite target and lowering, Oxfmt, the audit, typed CSS Modules, reviewing a stylesheet | [tooling.md](tooling.md) |
| The mistakes above, each with the rewrite | [mistakes.md](mistakes.md) |

## Tools of this topic

Templates (copy, then edit the blocks marked `SUBJECT`). They pass as
copied in one Vite and React project with the Vitest setup of the topic
`vitest` (`templates/vitest/vitest.config.ts`) and
`"allowArbitraryExtensions": true` in the tsconfig: `bun run typecheck`
(the command: `references/typescript/compiler-config.md`, "The type check
command") and `bun run test`, the browser tests in Chromium 161. The tests
that emulate a media feature (reduced motion, the device's colour scheme)
need Chromium and are skipped in other browsers. Keep the folder as it is,
in `src/styles/`: the tests import `../global.css`, and the contract test
reads every stylesheet of the folder above it.

| Template | What it gives |
| --- | --- |
| `templates/css/global.css` | The entry: the layer order, the imports, the utilities layer |
| `templates/css/reset.css` | The reset and the element defaults in `reset` and `base`, the focus ring, the positioned body and the isolated app root that popups need |
| `templates/css/tokens.css` | The one token file: primitives and semantic tokens with `light-dark()` and the shadcn names, the theme classes, motion tokens and reduced motion |
| `templates/css/fluid.css` | A fluid type and space scale, made by `fluid-scale.ts` |
| `templates/css/layouts.css` | Layout primitives without breakpoints: stack, cluster, auto grid, sidebar, content grid, frame |
| `templates/css/card/Card.tsx` | A card: container query, whole-card link, focus ring through `:has()` |
| `templates/css/card/card.module.css` | Its CSS Module |
| `templates/css/card/card.module.d.css.ts` | Its class names for TypeScript, made by `module-types.ts` |
| `templates/css/card/Card.browser.test.tsx` | Layout at two slot widths, click targets, focus ring, line clamp |
| `templates/css/accordion/Accordion.tsx` | An accordion of native `<details>` with one item open at a time |
| `templates/css/accordion/accordion.module.css` | Its CSS Module with the height animation as an enhancement |
| `templates/css/accordion/accordion.module.d.css.ts` | Its class names for TypeScript |
| `templates/css/accordion/Accordion.browser.test.tsx` | Exclusive opening, keyboard, a non-exclusive group |
| `templates/css/styles.browser.test.tsx` | Layer order, theme by `color-scheme` and by the device, reduced motion, fluid scale, intrinsic layouts |
| `templates/css/css-contract.test.ts` | On Node, over every stylesheet of `src/`: the order statement, declared layers, defined tokens, layered modules |
| `templates/css/react-css.d.ts` | Types for custom properties in `style` and for the invoker attributes |

Scripts (run with Bun, read the output, not the source):

| Script | What it does |
| --- | --- |
| `scripts/css/css-audit.ts` | Layers, tokens, focus, reduced motion, logical properties, breakpoint ladders, `!important`, fixed heights, unknown properties, CSS-in-JS and styles set by scripts. Exit 1 on errors |
| `scripts/css/baseline-check.ts` | The features a project uses with their Baseline status; unguarded uses below the floor. Exit 1 on those |
| `scripts/css/fluid-scale.ts` | Prints a fluid type and space scale and checks each type step against the zoom limit. Exit 1 when a step breaks it |
| `scripts/css/module-types.ts` | Writes or checks `*.module.d.css.ts` with the exact class names of each CSS Module. Exit 1 when one is missing or stale |
| `scripts/css/css-source.ts` | The CSS reader the four scripts share; a module, not a tool |

Assets:

| Asset | What it is |
| --- | --- |
| `assets/css/audit-rules.json` | The rules of `css-audit.ts`: severity, message, fix, reference, and the lists its checks read |
| `assets/css/known-properties.json` | Every CSS property name in the browser compatibility data; the audit's unknown-property check reads it |
| `assets/css/baseline-features.json` | How `baseline-check.ts` finds each feature, and the Baseline status copied from web-features |

An accepted finding of the audit carries a comment on its line or the line
above: `css-audit-ignore <rule-id>: <reason>`. A marker without a reason is
an error. A marker that silences nothing is the error `ignore-unused`. When an
ignore is acceptable: `references/quality-gates/exceptions-and-ratchets.md`
"The scope of each mechanism".
