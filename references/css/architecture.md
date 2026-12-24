# Architecture: layers, files and scope

Read this when starting the styles of a project, adding a stylesheet or a
module, bringing in CSS from a package, or when two rules fight. Cascade
behaviour below was run in Chromium 161 and Firefox 162; build behaviour
in Vite 8.4.6 with Lightning CSS 1.33.0, on 2026-12-21.

## Contents

- The layer order
- What the layers do, and three facts that bite
- CSS from a package
- Where styles live
- CSS Modules
- Nesting
- Scoping with @scope
- Naming
- Keeping global styles small
- Specificity without fights

## The layer order

```css
@layer reset, tokens, base, components, utilities;
```

| Layer | Holds | Example |
| --- | --- | --- |
| `reset` | Browser defaults undone, CSS from packages | `box-sizing`, margins, a library's stylesheet |
| `tokens` | Custom properties only | `--primary`, `--space-m`, the theme classes |
| `base` | Element defaults and layout primitives | `body`, `h1`, `:focus-visible`, `.stack` |
| `components` | Every CSS Module | `.root`, `.title` of a card |
| `utilities` | The few helpers that must win | `.visually-hidden` |

1. **The global stylesheet starts with the order statement, and every CSS
   Module repeats it on its first line.** The first statement the browser
   reads fixes the order. This is the one rule for every topic; the topics
   `vite` and `shadcn-base-ui` follow it. The build that decided it (Vite
   8.4.6, two modules `a` and `b`, each `@layer components { ... }`, and
   the global stylesheet with the statement and a `reset` and `tokens`
   block):

   | Modules | Imported | Built CSS |
   | --- | --- | --- |
   | Without the statement | Before the global stylesheet | `@layer components{...}@layer reset{...}@layer tokens{...}@layer base,utilities;` |
   | With it on line 1 | Before the global stylesheet | `@layer reset{...}@layer tokens{...}@layer base;@layer components{...}@layer utilities;` |
   | With it on line 1 | After the global stylesheet | the same order |

   Without the statement, `components` became the lowest layer and the
   reset beat every component. Import sorting by the formatter moves
   side-effect imports (Oxfmt 0.84.0 with `sortImports` moved a CSS import
   past a component import), so import order is not a guarantee.
2. **Every rule sits in a layer.** `templates/css/css-contract.test.ts`
   checks that each module wraps its rules in `@layer components` and
   repeats the order.

## What the layers do, and three facts that bite

A rule in a later layer wins over a rule in an earlier one whatever their
specificity: `.probe` in `components` beat `div#probe.stack` in `base`.

1. **A misspelt layer name creates a new last layer.** `@layer componets {}`
   is not an error: it adds a layer after `utilities` that beats every other
   layer. `scripts/css/css-audit.ts` reports it (`undeclared-layer`).
2. **Unlayered rules beat every layer**, even an id selector inside a
   layer. A stylesheet without `@layer` (one from a package, one an agent
   forgot to wrap) overrides the whole design.
3. **`!important` reverses the order.** An important declaration in an
   earlier layer beats an important one in a later layer. Two rules that
   escalate with `!important` end with the reset winning.

## CSS from a package

Put it into a layer from the global stylesheet, never import it bare from
a script:

```css
@layer reset, tokens, base, components, utilities;
@import "some-package/styles.css" layer(reset);
```

Vite 8.4.6 resolved the package path and inlined the file as
`@layer reset{...}`. A bare `import "some-package/styles.css"` in a script
stays unlayered and beats everything.

## Where styles live

```
src/
  styles/
    global.css      order, imports, utilities; imported first by main.tsx
    reset.css       reset and base
    tokens.css      every token
    fluid.css       generated type and space scale
    layouts.css     layout primitives
  components/
    card/
      Card.tsx
      card.module.css
      card.module.d.css.ts   generated class names
```

1. **A rule that only one component needs lives in its module.** A global
   rule that targets one component (`.card h3`) breaks when the markup
   changes and nobody finds it.
2. **Tokens live in one file.** Two token files drift; a value then differs
   between screens.

## CSS Modules

1. **One module per component, next to it, with short local names**
   (`.root`, `.title`). The build makes them unique.
2. **`:global(...)` only for a hook on an element the module owns**, such as
   a state attribute a library sets. A global selector in a module styles
   other components.
3. **No `composes` across files.** Share a value through a token, a
   structure through a layout primitive class.
4. **Never select a generated class name** in a test or another stylesheet:
   it changes with the build. Select by role or by a data attribute.
5. **Types**: `scripts/css/module-types.ts --write` keeps a
   `*.module.d.css.ts` with the exact names (see [tooling.md](tooling.md)).

What Vite does with modules (hashing, `localsConvention`, the transformer)
is the topic `vite`.

## Nesting

Native nesting is Baseline widely available since 2026-06-11.

```css
.item {
  padding-block: var(--space-xs);

  &[data-selected] {
    font-weight: 600;
  }

  .list:has(&) {
    gap: 0;
  }
}
```

1. **A nested selector has the specificity of `:is()` of its parents.**
   Under `.a, #b { & .c {} }` the rule `.c` gets an id's specificity:
   it beat `.wrap .c.d`, checked in both engines. Do not nest under a
   selector list that contains an id or a long selector.
2. **Nest one level, two at most.** Deeper nesting writes long selectors
   nobody reads, and they tie the style to the markup.
3. Vite's default target flattens nesting in the build (`.a:hover`); a
   raised target keeps it. Both are correct (see [tooling.md](tooling.md)).

## Scoping with @scope

`@scope (.card) to (.content) { p { ... } }` styles `p` inside `.card` but
not inside `.content`; both engines applied it so. It is Baseline newly
available only since 2026-03-24, and a browser without it drops every rule
inside, so a page loses those styles entirely.

1. **CSS Modules are the default for scoping.** They work everywhere and
   the build checks the names.
2. **Do not use `@scope` until it is Baseline widely available** (expected
   from 2028-09-24, 30 months after the newly available date), unless the
   project's supported browsers all have it.

## Naming

1. **Module classes name the part**, not the look: `.title`, not `.bold`.
2. **Variants and states are data attributes**: `data-variant="outline"`,
   `data-size="sm"`, `aria-expanded="true"`. One class per part, attributes
   for everything that changes (see
   [selectors-and-state.md](selectors-and-state.md)).
3. **Global classes are few and plain**: the layout primitives (`.stack`,
   `.auto-grid`) and the utilities. No prefix scheme, no block-element-
   modifier names: modules already scope the names.
4. **Custom properties are named by role and owner**: `--primary`,
   `--card-padding`, `--auto-grid-min`. A setting of a primitive is named
   after the primitive.

## Keeping global styles small

The global layers hold only what applies to every page: the reset, the
tokens, element defaults, layout primitives and two or three utilities.
`templates/css/reset.css` is about 100 lines. Before adding a global rule,
ask whether a second component needs it today; if not, it belongs in a
module.

## Specificity without fights

1. **Defaults at zero specificity.** The reset and element defaults use
   `:where()`, so any class wins over them: `:where(ul, ol)[role="list"]`.
2. **One class per element in a module**, plus attributes for states. A
   caller's class in the same layer can then override with one more class.
3. **No ids in selectors.** An id outweighs any number of classes.
4. **`:is()` takes the specificity of its strongest argument**:
   `:is(#x, .y)` counts as an id even when `.y` matched (checked). Use
   `:where()` when a list should not raise specificity.
5. **No `!important`.** A later layer wins without it. The one exception is
   inside a user-preference rule that must beat inline styles, and the audit
   then needs a reason in an ignore marker.
