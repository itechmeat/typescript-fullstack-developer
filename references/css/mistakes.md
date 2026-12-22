# Mistakes agents make in CSS

Read this before writing styles from memory, and when reviewing styles an
agent wrote. Each entry gives the mistake, why it fails, and the rewrite.
The rules behind them are in the other files of this folder;
`scripts/css/css-audit.ts` finds most of them.

## Contents

- Breakpoint ladders
- Wrapper elements for spacing and centring
- Magic numbers
- !important
- Fixed heights
- Font sizes in px
- z-index wars
- Styles in scripts
- Utility classes
- Theme selectors in components
- Focus removed
- 100vh on phones

## Breakpoint ladders

```css
/* Mistake */
.grid { grid-template-columns: 1fr; }
@media (min-width: 640px) { .grid { grid-template-columns: repeat(2, 1fr); } }
@media (min-width: 1024px) { .grid { grid-template-columns: repeat(3, 1fr); } }
@media (min-width: 1280px) { .grid { grid-template-columns: repeat(4, 1fr); } }

/* Rewrite */
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: var(--space-m); }
```

The ladder knows the viewport, not the slot: in a sidebar the same grid
gets four columns of 60 px. It also needs a new step for every new screen.
The intrinsic grid fits as many columns as the room allows. Type sizes get
the same treatment with `clamp()` tokens, component structure with
container queries (see [responsive.md](responsive.md)).

## Wrapper elements for spacing and centring

```html
<!-- Mistake -->
<section><div class="container"><div class="inner"><h2>...</h2><div class="spacer"></div><p>...</p></div></div></section>

<!-- Rewrite -->
<section class="content-grid stack"><h2>...</h2><p>...</p></section>
```

Every wrapper is a box that must be named, styled and kept in step with the
markup, and a spacer breaks when a sibling is hidden. `gap` on the parent
spaces the children; the content grid centres the column and lets a child
break out. A wrapper is right when the layout needs a second box, such as
the container of a container query.

## Magic numbers

```css
/* Mistake */
.badge { top: -7px; right: -11px; margin-top: 3px; }

/* Rewrite */
.badge { inset-block-start: calc(var(--space-2xs) * -1); inset-inline-end: calc(var(--space-2xs) * -1); }
.row { align-items: center; }
```

A number found by trial fits one font, one zoom and one language. When the
value is a gap, take a space token; when it aligns things, let flex or grid
align them; when it depends on another element, compute it from that
element's token: `calc(var(--header-height) + var(--space-s))`.

## !important

```css
/* Mistake */
.button { background: var(--primary) !important; }

/* Rewrite: the rule lives in the components layer, which beats reset and base */
@layer components { .button { background: var(--primary); } }
```

`!important` wins today and starts a race: the next fix needs one too, and
in layers an important declaration of an earlier layer beats a later one,
so the reset ends up winning. CSS from a package goes into the `reset`
layer (see [architecture.md](architecture.md)).

## Fixed heights

```css
/* Mistake */
.card { height: 320px; }
.button { height: 40px; }

/* Rewrite */
.card { min-block-size: 20rem; }
.button { min-block-size: 2.5rem; padding-block: var(--space-2xs); }
```

A fixed height cuts off a long title, a German translation, 200% zoom and
the text spacing a reader sets. A minimum keeps the look and lets content
grow. Boxes of a fixed ratio use `aspect-ratio`.

## Font sizes in px

```css
/* Mistake */
.title { font-size: 28px; }

/* Rewrite */
.title { font-size: var(--step-3); }
```

A `px` size ignores the reader's default font size, which is how many
people with low vision read the web. `rem` and the fluid scale follow it.

## z-index wars

```css
/* Mistake */
.header { z-index: 1000; }
.dropdown { z-index: 9999; }
.modal { z-index: 99999; }

/* Rewrite */
.header { position: sticky; inset-block-start: 0; z-index: 1; }
/* The dropdown and the modal are a popover and a <dialog>: the top layer, no z-index */
.card { isolation: isolate; } /* its inner z-index values stay inside it */
```

A `z-index` only competes inside its stacking context, so a bigger number
often does nothing and the next agent adds a bigger one. Popups belong in
the top layer (see [native-elements.md](native-elements.md)), a component
that layers its own parts gets `isolation: isolate`, and the page keeps a
few small values. The audit reports values above 10.

## Styles in scripts

```tsx
// Mistake
<div style={{ color: isError ? "#d00" : "#333", marginTop: 12 }} />
el.style.width = `${percent}%`;

// Rewrite
<div className={styles.message} data-state={isError ? "error" : "normal"} />
el.style.setProperty("--progress", String(percent / 100));
```

```css
.message { color: var(--foreground); margin-block-start: var(--space-xs);
  &[data-state="error"] { color: var(--destructive); } }
.bar { scale: var(--progress, 0) 1; }
```

Styles in a script ignore the theme, the tokens, reduced motion and the
cascade, and nobody finds them when the design changes. A script sets a
state attribute or a custom property; CSS draws it. A CSS-in-JS runtime
moves every style into scripts and is not used (see
[architecture.md](architecture.md)).

## Utility classes

```html
<!-- Mistake -->
<button class="row center gap-8 pad-16 round bg-primary text-light">Save</button>

<!-- Rewrite -->
<button class={styles.button} data-variant="primary">Save</button>
```

Strings of utility classes repeat the design in every file, cannot use
layers or states cleanly, and make a re-theme a search and replace. No
utility-class framework and no home-made atomic classes: one module class
per part, variants as data attributes, values from tokens. The only global
classes are the layout primitives and two or three utilities in the
`utilities` layer. Generated component code with such strings is rewritten
(topic `shadcn-base-ui`).

## Theme selectors in components

```css
/* Mistake, in card.module.css */
.card { background: white; }
:global(.dark) .card { background: #1a1a1a; }

/* Rewrite */
.card { background: var(--card); }
```

The token already holds both values; a dark rule in a module doubles every
colour and misses the next theme. See [tokens.md](tokens.md).

## Focus removed

```css
/* Mistake */
button:focus { outline: none; }

/* Rewrite: keep the base ring; change it only if needed */
.button:focus-visible { outline-color: var(--primary-foreground); outline-offset: 3px; }
```

Without a ring, keyboard users do not know where they are. See
[accessibility.md](accessibility.md).

## 100vh on phones

```css
/* Mistake */
.hero { height: 100vh; }

/* Rewrite */
.hero { min-block-size: 100svh; }
```

`vh` is defined against the large viewport (CSS Values 4), the size with
the browser's toolbar retracted, so while the toolbar shows the bottom of
the hero hides behind it. `svh` is the small viewport, the area visible with
the toolbar shown. See [layout.md](layout.md).
