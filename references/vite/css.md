# CSS: plain CSS, CSS Modules and modern features

Read this when writing or importing styles, choosing between a global
stylesheet and a CSS Module, using a modern CSS feature, or when the
built CSS differs from the source. Checked against Vite 8.4.5 and
Lightning CSS 1.33.0, which Vite 8 installs as its own dependency.

## Contents

- The default
- Global CSS
- CSS Modules
- Modern features and the browser target
- The CSS pipeline
- Ordering and code splitting
- Pre-processors
- Errors and fixes

## The default

Plain CSS files, global for tokens and resets, CSS Modules for
components, over CSS custom properties. No pre-processor and no CSS-in-JS
runtime: native nesting, custom properties, `@layer`, container queries
and `light-dark()` cover what those were used for, and every extra
transform slows the dev server (performance.md). How components are
styled on Base UI is the topic `shadcn-base-ui`; this file covers what
Vite does with the CSS.

## Global CSS

```ts
import "./styles/global.css";
```

1. Import global stylesheets once, from the entry (`main.tsx`). In dev
   the CSS is injected with a `<style>` tag and hot-replaced; in the
   build it becomes a hashed file linked from the HTML.
2. `@import` is inlined at build time, and `url()` paths in imported files
   are rebased to stay correct.
3. Start the global stylesheet with the layer order,
   `@layer reset, tokens, base, components, utilities;`, and repeat the
   same statement on the first line of every CSS Module. The first
   statement the browser reads fixes the order; a module imported before
   the global stylesheet made `components` the lowest layer in the build.
   The rule and the build that decided it:
   [architecture.md](../css/architecture.md).

## CSS Modules

A file named `*.module.css` is a CSS Module: its class names are local.

```tsx
import styles from "./button.module.css";

export const Button = () => <button className={styles.root} type="button" />;
```

1. One module per component, next to it. Class names in the module are
   short and local (`.root`, `.icon`), not prefixed.
2. **The generated names differ between engines.** The default PostCSS
   pipeline made `_title_tkbm1_3`; `css.transformer: "lightningcss"` made
   `WXqopW_title` (checked). Never select a generated name in a test or
   in global CSS; select by role or a `data-` attribute.
3. **A misspelt class is not an error.** The type from `vite/client` is a
   record of strings, so `styles.rot` compiles and renders no class.
   Review new class names against the module.
4. `styles["save-button"]` reads a dashed name. `css.modules.localsConvention:
   "camelCaseOnly"` allows `styles.saveButton` and named imports; it
   configures the PostCSS pipeline only. Keep the default unless the
   whole project agrees.
5. Global selectors inside a module need `:global(...)`. Use them only
   for state set by a library on an element the module owns.
6. Share values through custom properties (`var(--primary)`) defined
   in the token file (topic `css`), not through `composes` across files.

## Modern features and the browser target

Vite minifies CSS with Lightning CSS and lowers syntax the targets lack; with
`build.minify: false` or `build.cssMinify: false` nothing is lowered.
The CSS target is `build.cssTarget`, which defaults to `build.target`
(Chrome 111, Edge 111, Firefox 114, Safari 16.4 in Vite 8).

Checked with the default target:

| Source | Output | Note |
| --- | --- | --- |
| Nesting `.a { &:hover {} }` | Flattened to `.a:hover` | Safe |
| `oklch(...)`, `@container`, `@layer`, `inset` | Unchanged | Safe |
| `light-dark(#111, #eee)` | Custom properties switched by `prefers-color-scheme` | Works only where a stylesheet declares `color-scheme` |

1. **`light-dark()` needs `color-scheme`.** The lowered form reads
   variables that Lightning CSS sets only on rules that declare
   `color-scheme`. Without the declaration both fallbacks apply, the value
   becomes `#111 #eee`, which is not a colour, and the declaration is
   dropped. Declare `:root { color-scheme: light dark; }` in the global
   CSS: the `<meta name="color-scheme">` tag and an inline
   `style.colorScheme` do not set those variables.
2. **Raise `build.cssTarget` when the product supports newer browsers
   only.** With `["chrome123", "firefox120", "safari17.5"]` the build kept
   native nesting and `light-dark()` (checked). The value is a decision
   about supported browsers: take it from the product, not from a wish
   for smaller CSS.
3. Vite lowers syntax; it adds no polyfills. A feature with no syntax
   equivalent (anchor positioning, a new pseudo-class) needs an `@supports`
   fallback written by hand.

## The CSS pipeline

| Setting | Default in 8.4.5 | Use |
| --- | --- | --- |
| `css.transformer` | `"postcss"` | `"lightningcss"` is experimental; it is faster and needs `css.lightningcss.cssModules` instead of `css.modules` |
| `build.cssMinify` | `"lightningcss"` | Keep |
| PostCSS config file | Applied when present | Only for a plugin the targets really need |

Keep the default pipeline. Switch to `css.transformer: "lightningcss"`
only when CSS processing is measured to be slow, and run the visual checks
afterwards: class names and some output change.

## Ordering and code splitting

1. CSS imported by a lazy chunk is split into its own file and loaded
   before that chunk runs (`build.cssCodeSplit`, default `true`).
2. Two modules that style the same element with equal specificity win by
   load order, and load order differs between dev and build and between
   routes. Do not rely on it: give the component's own module the rule,
   or use `@layer`.
3. In library mode all CSS is one file and the JavaScript does not import
   it (library-mode.md).

## Pre-processors

Sass, Less and Stylus work when their package is installed (`sass-embedded`
for Sass). Choose one only for an existing codebase that uses it. In new
code, nesting, variables and mixin-like reuse are native CSS or custom
properties, and each pre-processor adds a slow step to every CSS request.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Colours missing in production, fine in dev | `light-dark()` lowered without `color-scheme` in a stylesheet | `:root { color-scheme: light dark; }` |
| A style wins in dev and loses in the build | Load order between CSS files | Layers or higher specificity in the owning module |
| `styles.x` is `undefined` at run time | Class missing or misspelt in the module | Fix the name; the type does not catch it |
| `css.modules` options ignored | `css.transformer: "lightningcss"` | `css.lightningcss.cssModules` |
| Test selects `._title_abc12_3` and breaks | Generated name changed | Select by role or `data-` attribute |
| `[MISSING_EXPORT] "default" is not exported by "src/a.css"` in the build, while the type check passes | Default import from plain CSS | Name it `a.module.css`, or `?inline` for a string |
