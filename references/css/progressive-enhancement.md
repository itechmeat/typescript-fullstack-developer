# Progressive enhancement and browser support

Read this before using a CSS feature that is new, unfamiliar or newer than
the project's browsers, when choosing between `@supports` and a fallback
declaration, or when a style works in one browser and not in another.
Support statuses are from web-features 3.51.0 (the Baseline data) and
browserslist 4.30.0, read on 2026-12-21; fallback behaviour was run in
Chromium 161 and Firefox 162.

## Contents

- The Baseline rule of this topic
- What each status means for the code
- Three ways to fall back
- Fallbacks that fail silently
- Checking support
- Statuses of the features in this topic

## The Baseline rule of this topic

1. **Baseline widely available: use it freely.** The feature has worked in
   every core browser (Chrome, Edge, Firefox, Safari, on desktop and phones)
   for 30 months.
2. **Baseline newly available: use it as an enhancement.** The page must
   look finished and work without it: a fallback declaration, an
   `@supports` block, or a feature whose absence costs only polish.
3. **Limited availability: only as an enhancement whose absence is
   harmless**, such as `text-wrap: pretty` or `interpolate-size`.
4. **A product that states its browsers decides instead.** When the
   product supports only newer browsers, its list is the floor: raise the
   build target to it (see [tooling.md](tooling.md)) and say so in the
   project's notes.
5. **The status is checked on the day of the change**, not remembered: a
   feature moves from newly to widely 30 months after its newly date.

`scripts/css/baseline-check.ts` applies the rule: it lists the features a
project uses with their status and reports every use below the floor that
has no guard.

## What each status means for the code

| Status | Without support the browser | So write |
| --- | --- | --- |
| Widely | (all have it) | The feature |
| Newly or limited, a value | Drops the declaration, keeps the previous one; not when the value has a `var()` | A fallback declaration first, then the new value; with `var()`, `@supports` |
| Newly or limited, a property | Ignores the property | Nothing more, when the result without it is finished |
| Newly or limited, a selector | Drops the whole rule, and every selector in its list | Its own rule, or `:is()` for a pseudo-class (a pseudo-element never matches in it) |
| Newly or limited, an at-rule | Drops the whole block | The finished look outside the block; the extra inside |
| Newly or limited, layout | The layout breaks | `@supports` with the old layout outside |

## Three ways to fall back

1. **A fallback declaration**, for a new value:

   ```css
   .tab { inline-size: 12rem; inline-size: calc-size(max-content, size + 2rem); }
   ```

   A browser that does not know the second value drops it and keeps the
   first: `color: rgb(255 0 0); color: nonsense(1)` stayed red in both
   engines. **Only for a value without `var()`** (see "Fallbacks that fail
   silently").

2. **`@supports`**, for a new value with a `var()` and for a block that only
   makes sense together:

   ```css
   .badge { background: color-mix(in oklch, var(--primary), var(--background) 20%); }
   @supports (color: oklch(from red l c h)) {
     .badge { background: oklch(from var(--primary) calc(l + 0.1) c h); }
   }
   @supports (position-area: block-end) {
     .menu[popover] { margin: 0; position-area: block-end span-inline-end; }
   }
   @supports selector(:has(a)) { ... }
   @supports not (interpolate-size: allow-keywords) { ... }
   ```

   Test the exact property and value the block relies on, not a
   neighbouring feature. `at-rule()` in `@supports` (to test `@scope` and
   others) is Baseline newly available only since 2026-12-14, so a test for
   an at-rule is itself not yet safe: keep such at-rules out until they are
   widely available.

3. **A forgiving selector**: a new pseudo-class inside `:is()` or `:where()`
   does not drop the rest of the list (see
   [selectors-and-state.md](selectors-and-state.md)).

## Fallbacks that fail silently

1. **A fallback declaration does not help when the new value holds a `var()`
   or sits in a custom property.** The browser accepts such a declaration
   and finds it invalid when it is computed, after the cascade chose it:
   `background: red; background: nonsense(from var(--p) l c h)` was
   transparent, and `color: rgb(255 0 0); color: var(--bad)` with `--bad:
   nonsense(1)` took the parent's colour, in both engines. Use `@supports`;
   for a token, in the token file.
2. **One unknown selector drops a whole selector list** (checked).
3. **An unknown at-rule drops its whole block**, including the rules that
   every browser would have understood.
4. **A new feature that the build cannot lower stays as written.** Vite
   lowers syntax for its target; it adds no fallback for a relative colour
   that reads a `var()`, for anchor positioning or for a new selector.

## Checking support

```bash
bun <skill>/scripts/css/baseline-check.ts                # src/, floor: widely available
bun <skill>/scripts/css/baseline-check.ts --all          # every feature found, with its status
bun <skill>/scripts/css/baseline-check.ts --floor newly  # a product that accepts newly available
```

1. **Statuses come from web-features.** The script reads
   `node_modules/web-features/data.json` when the project has the package
   (newest data), else the snapshot in `assets/css/baseline-features.json`
   (web-features 3.51.0, 2026-12-21). Add the package as a development
   dependency to keep the statuses current: `bun add -d web-features`.
2. **For a feature the script does not know**, read its status in
   web-features (`features["<id>"].status`), on MDN (the Baseline box at
   the top of each page) or on webstatus.dev. Never from memory.
3. **The browsers of "widely available" today**, from browserslist 4.30.0
   with the query `baseline widely available`: Chrome and Edge 125,
   Firefox 127, Safari and iOS Safari 17.5. They are the build target of
   [tooling.md](tooling.md).
4. **Look at the fallback.** Turn the feature off (an older browser, or
   delete the declaration in the developer tools) and look at the page: it
   must look intended, not broken.

## Statuses of the features in this topic

On 2026-12-21, from web-features 3.51.0:

| Widely available | Newly available (since) | Limited |
| --- | --- | --- |
| Cascade layers, nesting, `:has()`, `:is()`, `:where()`, `:focus-visible`, `:user-invalid` | Registered properties (2024-07-09) | `text-wrap: pretty` (no Firefox) |
| Size container queries, subgrid, logical properties, `aspect-ratio` | `@starting-style`, `transition-behavior` (2024-08-06) | `interpolate-size`, `calc-size()` (Chromium) |
| `oklch()`, `color-mix()`, `color()`, `light-dark()`, `color-scheme` | Relative colours (2024-09-16) | Scroll-state queries (Chromium) |
| `clamp()`, `min()`, `max()`, `pow()`, `round()` | Popover (2025-01-27), view transitions (2025-10-14) | Customizable select (Chromium, Safari) |
| `svh`, `dvh`, `lvh`, `cap`, `lh` | `::details-content` (2025-09-16), `content-visibility` (2025-09-15) | `accent-color` (not on every core browser) |
| `<dialog>`, `:modal`, `prefers-reduced-motion`, `forced-colors`, `prefers-contrast` | `@scope` (2026-03-24), style queries (2026-05-19) | `corner-shape` (Chromium, Safari), gap decorations (Chromium), `if()` |
| `text-wrap: balance`, `font-display`, `font-variation-settings` | `field-sizing` (2026-06-16), `text-box` (2026-08-18) | `prefers-reduced-transparency` |
| Media query range syntax, `overflow: clip`, scroll snap | Scroll-driven animations (2026-10-27) | |
| | Anchor positioning, `background-clip: border-area`, cross-document view transitions (2026-12-08) | Transitions of `anchor()` (no Firefox) |
| | `closedby`, `popover="hint"`, font metric overrides (2026-12-14) | |
| | `backdrop-filter` (2024-09-16), `shape()` (2026-02-24), view transition types (2026-01-13) | |
