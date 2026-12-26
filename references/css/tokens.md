# Tokens, themes and dark mode

Read this when adding or changing a colour, a size, a radius, a shadow or a
duration, when adding a theme or dark mode, or when a value is not what the
token file says. The file is `templates/css/tokens.css`, the one token
file of a project: the components of the topic `shadcn-base-ui` read it
too. Cascade behaviour below was run in Chromium 161 and Firefox 162 on
2026-12-21. The shadcn token names the components read and the theme
switch script are the topic `shadcn-base-ui`; tokens, themes and dark
mode themselves are this file.

## Contents

- Three levels
- Theming with light-dark() and color-scheme
- A theme for one region
- Custom properties are resolved where they are declared
- Registered custom properties
- Component tokens
- Rules for modules
- Errors and fixes

## Three levels

| Level | Holds | Example | Read by |
| --- | --- | --- | --- |
| Primitive | Raw values: a neutral ramp, brand hues, a red | `--gray-200`, `--brand-500` | The token file only |
| Semantic | Roles | `--background`, `--primary`, `--border`, `--radius`, `--duration-fast`, `--step-0`, `--space-m` | Every module |
| Component | Values of one component, from semantic tokens | `--card-padding: var(--space-m)` | That component, its variants, a caller's class |

1. **A raw value appears once, in a primitive.** A semantic token is a
   `var()` of a primitive, a `light-dark()` of two, or a `color-mix()`.
2. **Modules never read primitives.** A module that reads `--gray-200` does
   not follow a re-theme; `--border` does.
3. **A token keeps its meaning.** A new meaning is a new token. Changing
   what `--muted` means silently restyles every screen that reads it.
4. **Sizes for type and space are tokens too**, generated as one fluid
   scale (see [responsive.md](responsive.md)).

## Theming with light-dark() and color-scheme

Each colour token holds its light and its dark value. The theme only sets
`color-scheme`:

```css
@layer tokens {
  :root {
    --background: light-dark(var(--gray-0), var(--gray-950));
    color-scheme: light dark; /* follow the device */
  }
  :root.dark { color-scheme: dark; }
  :root.light { color-scheme: light; }
}
```

1. **`light-dark()` needs `color-scheme`.** It picks the light value unless
   the used colour scheme of the element is dark. `light dark` follows the
   device; `dark` forces dark.
2. **One block of tokens, not two.** A second block under `.dark` repeats
   every name, and the two drift.
3. **`color-scheme` also switches the browser's own parts**: scroll bars,
   form controls, the default canvas colour.
4. **The class is the user's choice; no class is the device's.** The theme
   switch of the topic `shadcn-base-ui` puts `dark` or `light` on `<html>`
   for a choice and no class for "system". With no class, `light dark`
   follows the device without a script: under an emulated dark device the
   page turned dark, and the class `light` turned it back (checked in
   `templates/css/styles.browser.test.tsx`). The class works in a lowered
   build too: with Vite 8.4.6's default target, under a light and under a
   dark device, no class followed the device and each class won over it.
   An inline `color-scheme` switches native `light-dark()` only (rule 6).
5. **`light-dark()` takes two colours**; two images only since 2026-09-14
   (newly available), never lengths. An image or a length that differs by
   theme is a token with its dark value set twice: under `:root.dark` and
   under `@media (prefers-color-scheme: dark) { :root:not(.light) { ... } }`.
6. **Keep `light-dark()` native in the build.** Vite 8.4.6 with its default
   target lowers it into variables switched by `prefers-color-scheme` and
   by rules that declare `color-scheme`. Then an inline `color-scheme` does
   nothing, and a region theme no longer works. Raise `build.cssTarget` as
   [tooling.md](tooling.md) says. `light-dark()` is Baseline widely
   available since 2026-11-13.

## A theme for one region

```css
.promo {
  color-scheme: dark;
  background-color: var(--background);
  color: var(--foreground);
}
```

1. **The region must read the tokens itself.** `light-dark()` inside a
   token is resolved where a property uses it. A region that only sets
   `color-scheme` and inherits `color` from `body` keeps the light colour:
   `body` computed it. Checked: the region turned dark only with its own
   `color` and `background-color`.
2. **This works only with `light-dark()` kept native.** In the lowered build
   the region stayed light in both engines.

## Custom properties are resolved where they are declared

```css
:root { --a: red; --b: var(--a); }
.x { --a: blue; color: var(--b); } /* red, not blue */
```

The `var()` inside `--b` was substituted on `:root`; `.x` inherited the
result. Checked in both engines.

1. **A token that reads another token is fixed where it is declared.** To
   let a component change a derived value, declare the derived token on the
   component, or let the component set the input and compute the output in
   the same rule.
2. **`light-dark()` is the exception that helps.** An unregistered custom
   property keeps `light-dark(...)` as text, so the choice happens where the
   value is used.

## Registered custom properties

```css
@property --progress {
  syntax: "<number>";
  inherits: false;
  initial-value: 0;
}
```

1. **Register a property only to animate it or to type it for a script.**
   An unregistered property cannot transition; a registered `<number>`
   can.
2. **Never register a theme colour.** A registered `<color>` computes
   `light-dark()` once where it is declared. Checked: a region with
   `color-scheme: dark` kept the light value of a registered token and got
   the dark value of an unregistered one.
3. **Never register a length that uses container units.** It is computed
   where it is declared; on `:root` there is no container, so every slot
   gets the viewport's value. (Syntax `"*"` is not computed.)
4. **`initial-value` is required** for every syntax except `"*"`.
5. Registered properties are Baseline newly available (2024-07-09);
   without support the property is unregistered and only the animation is
   lost, which counts as an enhancement.

`scripts/css/css-audit.ts` reports a registered property that holds
`light-dark()` or a container unit (`registered-freezes`).

## Component tokens

```css
.root {
  --card-padding: var(--space-m);
  --card-border: var(--border);
}
.card { padding: var(--card-padding); border: 1px solid var(--card-border); }
.card[data-variant="quiet"] { --card-border: transparent; }
```

1. **Variants set component tokens**, not properties. The rule that draws
   the card is written once.
2. **A caller changes a component through its tokens** with a class in its
   own module, never by selecting the component's inner parts. It takes one
   more class, `.wide.wide { --card-padding: ... }`: both modules are in one
   layer, and the order of the files is no guarantee.
3. **Define component tokens on the component's root**, not on `:root`:
   they are then resolved per instance.

## Rules for modules

1. Every colour is a semantic token, a component token, or derived from one
   with `color-mix(in oklch, var(--primary) 12%, transparent)` or a relative
   colour (see [color-and-type.md](color-and-type.md)).
2. Every radius, shadow, duration, easing and font family is a token. A module reads
   `var(--font-sans)` or inherits; an icon font stays with its class.
3. **No theme selector in a module**: no `.dark .x`, no
   `@media (prefers-color-scheme)`. The tokens already switched.
4. **No fallback in `var()` for a token the project defines.**
   `var(--primay, blue)` hides the typo. Fallbacks are for settings with a
   default, such as `var(--auto-grid-min, 16rem)`.
   `templates/css/css-contract.test.ts` fails on a token nobody defines.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every colour stays light in dark mode | `light-dark()` without `color-scheme` | Declare it on `:root` and in the theme classes |
| Dark mode works in dev, not in the build | `light-dark()` lowered; the theme is set by inline style only | Raise `build.cssTarget`, or keep the `:root.dark` rule |
| A dark region shows light text | The region inherits `color` computed on `body` | Set `color` and `background-color` on the region |
| A component's override of an input token does nothing | The derived token was resolved on `:root` | Declare the derived token on the component |
| A registered colour ignores the theme | Registered properties compute where declared | Unregister it |
| A colour is missing, no error anywhere | `var()` of a token that does not exist | Fix the name; the contract test lists it |
