# Tooling: build target, formatting, checks, typed modules, review

Read this when setting up the CSS side of a project, when the built CSS
differs from the source, when a class name or a property is wrong and
nothing complained, or before reviewing a stylesheet. Checked with Vite
8.4.5 (Lightning CSS 1.33.0), Oxfmt 0.84.0, Oxlint 1.99.0, TypeScript
7.1.2, browserslist 4.30.0 and Bun 1.5.0 on 2026-12-21. The Vite CSS
pipeline itself (modules, the transformer, ordering) is the topic `vite`;
the formatter and linter setup is the topic `lint-format`.

## Contents

- The build target
- Dev and build differ
- What the build does not catch
- Formatting
- The CSS checks
- Type-safe class names for CSS Modules
- Custom properties and native attributes in React types
- Reviewing a stylesheet

## The build target

Vite 8's default target is a fixed list (Chrome and Edge 111, Firefox 114,
Safari 16.4), older than today's Baseline widely available set. With it the
build lowered `light-dark()` into `--lightningcss-light` and
`--lightningcss-dark` variables and flattened nesting. Lowered
`light-dark()` resolves tokens once on `:root`, so an inline `color-scheme`
and a region theme stop working (see [tokens.md](tokens.md)).

Set the CSS target to the Baseline widely available browsers of the day,
which follows the rule of [progressive-enhancement.md](progressive-enhancement.md):

```ts
// vite.config.ts, inside defineConfig({ ... })
build: {
  // Baseline widely available on 2026-12-21 (browserslist "baseline widely available").
  cssTarget: ["chrome125", "edge125", "firefox127", "safari17.5", "ios17.5"],
},
```

1. With this target the build kept `light-dark()` and nesting native.
2. **Update the list when the floor moves**: run
   `bunx browserslist "baseline widely available"` and take the lowest
   version of each browser.
3. **A product with older browsers keeps a lower target** and then must not
   rely on inline `color-scheme` or region themes; keep the theme classes of
   `templates/css/tokens.css`, which the lowered form understands.

## Dev and build differ

1. **The dev server does not lower CSS.** It served `light-dark()` and
   nesting unchanged; only the build rewrote them. A theme bug that only
   the build has shows in `bun run build && bunx vite preview`, not in dev.
2. **Lowering happens in the CSS minifier.** With `build.minify: false` and
   no `build.cssMinify`, the build output kept `light-dark()` even with the
   default target. Do not turn minification off to "fix" a lowering bug;
   raise the target.
3. **Imported layers keep their order**: the minifier merged the layers of
   all files and kept the order of the statement, also when the imports in
   `global.css` were listed in another order.

## What the build does not catch

1. **An unknown property or a bad value passes.** `colr: red` and a margin
   with five values built without a message. `css-audit.ts` reports unknown
   property names (`unknown-property`, from the property list of the browser
   compatibility data).
2. **An extra `}` fails the build; a missing `}` does not**: the rules after
   it are nested in the open block without a message. `css-audit.ts` reports
   both (`unbalanced`).
3. **A misspelt class or token** is not an error anywhere: the typed
   modules below catch classes, the contract test catches tokens.

## Formatting

Oxfmt formats CSS files: `bunx oxfmt --check .` reported unformatted CSS
and `bunx oxfmt .` rewrote it, nesting included. Use the project's Oxfmt
configuration (topic `lint-format`); CSS needs no extra setting. Oxlint
does not read CSS: given only a `.css` file it found nothing to lint.

## The CSS checks

| Check | Catches | Run |
| --- | --- | --- |
| `scripts/css/css-audit.ts` | The rules of this topic: layers, tokens, focus, motion, logical properties, unknown properties, styles in scripts | Every change, in the gate |
| `scripts/css/baseline-check.ts` | Features below the floor without a guard | Every change, in the gate |
| `scripts/css/module-types.ts` | Missing or stale class declarations | Every change; `--write` to fix |
| `templates/css/css-contract.test.ts` | Undefined tokens, undeclared layers, modules outside their layer | With the tests |
| Browser tests (`*.browser.test.tsx`) | Layout, theme, focus, motion as computed by a browser | With the tests |

```bash
bun <skill>/scripts/css/css-audit.ts src
bun <skill>/scripts/css/baseline-check.ts src
bun <skill>/scripts/css/module-types.ts src
```

1. **Each exits 1 on a finding and 2 on an input error**, so they fit the
   gate of the topic `quality-gates`.
2. **The audit scans the whole style folder at once**: project rules
   (reduced motion, `color-scheme`, layer order) look at all files
   together.
3. **An accepted finding gets a reason** on its line or, alone, on the line above:
   `/* css-audit-ignore transition-layout: height animates only with interpolate-size */`.
   A marker that silences nothing is the error `ignore-unused`.
4. **Tests are not audited**: a test may set styles to build its case.

## Type-safe class names for CSS Modules

The type `vite/client` gives every module is a record of strings. Under
`noUncheckedIndexedAccess` every `styles.x` is `string | undefined`, and a
misspelt `styles.rot` is not an error.

1. **Turn on `"allowArbitraryExtensions": true`** in the tsconfig that
   checks the components. TypeScript then reads `card.module.d.css.ts` for
   `import styles from "./card.module.css"`.
2. **Generate the declarations**:
   `bun <skill>/scripts/css/module-types.ts src --write`. Each file lists the
   module's classes:

   ```ts
   declare const styles: {
     readonly root: string;
     readonly title: string;
   };
   export default styles;
   ```

3. Checked with TypeScript 7.1.2: with the file and the option, `styles.bdy`
   failed with "Property 'bdy' does not exist ... Did you mean 'body'?";
   without the option the file was ignored and the loose type applied.
4. **Commit the declaration files** and run `module-types.ts` without
   `--write` in the gate: it exits 1 when a module changed and its
   declaration did not.
5. Class names are kept as written; with Vite's default `localsConvention`
   a dashed class is read as `styles["card-title"]`.

## Custom properties and native attributes in React types

`@types/react` 19.3.4 rejects `style={{ "--progress": 0.4 }}` and the
`commandfor` and `command` attributes. `templates/css/react-css.d.ts`
widens `CSSProperties` to accept `--*` keys and adds the two attributes;
copy it into the project.

## Reviewing a stylesheet

```
- [ ] The module starts with the order statement and keeps its rules in @layer components
- [ ] No literal colour, radius, shadow or duration; tokens or component tokens only
- [ ] No viewport query in a module; no ladder of width queries anywhere
- [ ] Logical properties; no fixed heights on text; rem for type
- [ ] One class per part; states by data or ARIA attributes; no ids
- [ ] :focus-visible ring kept; :hover inside (hover: hover); :user-invalid for errors
- [ ] Transitions name their properties and read duration tokens; scroll-driven motion in the no-preference query
- [ ] Features below Baseline widely available have a fallback (baseline-check passes)
- [ ] css-audit, baseline-check and module-types pass; the browser tests cover the new behaviour
- [ ] Seen narrow and wide, light and dark, by keyboard, with reduced motion and forced colours
```

A finding in review names the rule and the reference file, the way the
audit does, so the author can read why.
