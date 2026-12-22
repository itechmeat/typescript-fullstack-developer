# shadcn on Base UI: overview and workflow

Read this file first for any work on the building blocks of a user
interface: a button, a field, a dialog, a menu, a select, a toast, a
theme. It gives the rules that always hold and says which other file of
the folder a task needs.

Every fact in this folder was checked against `@base-ui/react` 1.10.0
(released 2026-12-18), the shadcn CLI 4.24.1, React 19.3.1, Vite 8.4.5,
Vitest 5.1.2 in browser mode with Playwright 1.66.1, Zod 4.6.7,
TypeScript 7.1.2 and Bun 1.5.0, on 2026-12-21. A fact that changed in a
1.x minor says so.

## Contents

- What "shadcn on Base UI" means here
- When this topic applies
- Rules that always apply
- The workflow
- Vocabulary
- Mistakes agents make
- Which file to read
- Tools of this topic

## What "shadcn on Base UI" means here

1. **Anatomy, API and behaviour from shadcn.** The part names
   (`DialogContent`, `SelectItem`), the props (`variant`, `size`,
   `showCloseButton`), `data-slot` on every part, flat named exports, and
   what each component does for the user.
2. **Behaviour and accessibility from Base UI.** Every interactive part is
   a part of `@base-ui/react`: focus, keyboard, ARIA, portals,
   positioning, form participation and the transition attributes come
   from it, not from code in the project.
3. **Styles in plain CSS.** One CSS Module per component over CSS custom
   properties (design tokens) defined once in the token file of the topic
   `css`. No utility-class framework, no CSS-in-JS runtime, no
   class-merging helper.
4. **The shadcn CLI is a reader.** Its output is reference code: read it
   for the anatomy and the props, then write the component in the style of
   this topic. Generated files are never committed as they are.

## When this topic applies

1. The project has `@base-ui/react` in its dependencies, or the task asks
   for a component "the shadcn way", a design system, a theme or dark mode.
2. A task adds, changes, restyles, tests or reviews such a component, or
   ports one from generated shadcn code or from Radix.

React itself (state, effects, the compiler) is the topic `react`. What
Vite does with CSS files is the topic `vite`. How component tests run is
the topic `vitest`. Schemas are the topic `zod`. Tokens, themes, dark mode,
layers and focus styles are the topic `css`, which these components
follow. This folder covers the components, their styles and the theme
switch.

## Rules that always apply

1. **Base UI does the behaviour.** A part that exists in `@base-ui/react`
   is used, not rebuilt from `div`s and handlers. A hand-made dialog
   misses the focus trap, the return of focus, Escape, scroll lock or the
   name; the Base UI one has all of them. See [overlays.md](overlays.md).
2. **No utility-class framework, in any form.** No framework package, no
   class-merging or variant helper, no utility strings in `className`, no
   framework at-rules in CSS. Styles live in the component's CSS Module.
   `scripts/shadcn-base-ui/component-audit.ts` reports every trace.
3. **Generated code is read, then rewritten.** Run the CLI in a scratch
   folder outside the project, never `add` into it. See [setup.md](setup.md)
   and [rewrite-walkthrough.md](rewrite-walkthrough.md).
4. **Style states through Base UI's hooks.** A state is a data attribute
   that Base UI sets (`[data-open]`, `[data-highlighted]`,
   `[data-invalid]`) and a measure is a CSS variable it sets
   (`--transform-origin`, `--available-height`). Never a Radix hook
   (`data-state`, `--radix-*`): Base UI does not set them and the rule
   silently never applies. Run `scripts/shadcn-base-ui/style-hooks-check.ts`.
   See [styling.md](styling.md).
5. **Every colour, radius, shadow and duration is a token.** Modules read
   `var(--token)`; only `templates/css/tokens.css` holds values. A literal
   colour in a module ignores the theme and dark mode. See
   [tokens-and-themes.md](tokens-and-themes.md).
6. **Compose with `render`, never `asChild`.** And never render a link
   through a Base UI button: the anchor gets `role="button"`. See
   [composition.md](composition.md).
7. **Uncontrolled by default.** Pass `open`, `value` or `checked` only when
   code outside the component must read or set it, and refuse a change with
   `eventDetails.cancel()` instead of an effect. See
   [state-and-events.md](state-and-events.md).
8. **Every control has a name.** A visible label through the field, a title
   on every dialog, an `aria-label` on every icon-only button and tooltip
   trigger. See [accessibility.md](accessibility.md).
9. **Popups are assembled whole.** Portal, positioner (for anchored
   popups), popup, in that order; the app root has `isolation: isolate`
   (in `templates/css/reset.css`), so no component needs a large
   `z-index`. See [overlays.md](overlays.md).
10. **Animate with transitions on the transition attributes.** Base UI
    keeps a closing popup mounted until its transition ends; motion tokens
    drop to zero for reduced motion. See [animation.md](animation.md).
11. **Test by role in a real browser.** Base UI measures layout and
    focus; a simulated DOM does not. Tests query by role and name, never by
    a generated class. See [accessibility.md](accessibility.md).

## The workflow

```
- [ ] 1. Find the Base UI component and read its page in node_modules/@base-ui/react/docs (installed version)
- [ ] 2. Read the shadcn reference: `shadcn view <item>` in a scratch project initialised with --base base
- [ ] 3. Copy the nearest template (button, dialog, field); edit the blocks marked SUBJECT
- [ ] 4. Write the behaviour test first (role, name, keyboard, focus); run it and see it fail
- [ ] 5. Write the parts with Base UI, the shadcn names and data-slot; styles in the CSS Module over tokens
- [ ] 6. bun run typecheck ; bun run test
- [ ] 7. bun <skill>/scripts/shadcn-base-ui/component-audit.ts ; bun <skill>/scripts/shadcn-base-ui/style-hooks-check.ts
- [ ] 8. Use it in the browser by keyboard only, in light and dark, with reduced motion on
- [ ] 9. Report: the Base UI parts used, what differs from the shadcn reference and why, what the scripts said
```

## Vocabulary

- **Part**: one export of a Base UI component namespace (`Dialog.Popup`).
  **Component**: the project's wrapper around one or more parts.
- **Primitive**: the Base UI namespace imported under an alias
  (`Dialog as DialogPrimitive`) inside a wrapper file.
- **Reference code**: what the shadcn CLI prints or writes. Read only.
- **Token**: a CSS custom property defined in the token file of the topic
  `css` (`--primary`). **Component token**: one defined on a component's root
  class from tokens (`--button-bg: var(--primary)`).
- **Hook** (in CSS): a data attribute or CSS variable Base UI sets on a part.
- **Slot**: the `data-slot` attribute naming the shadcn part.
- **Controlled**: the state lives in the caller's `useState` and goes in
  through `open`, `value` or `checked`. **Uncontrolled**: the part keeps it.

## Mistakes agents make

| Mistake | Why it is wrong | File |
| --- | --- | --- |
| `shadcn add` into the project, files committed | Utility classes, `cn`, Radix leftovers enter the code | [setup.md](setup.md) |
| `<Trigger asChild>` | Radix API; Base UI passes it on and renders a button inside a button | [composition.md](composition.md) |
| `<Button render={<a href />} nativeButton={false}>` | The link is announced as a button | [composition.md](composition.md) |
| `.popup[data-state="open"]` | Base UI sets `data-open`; the rule never applies | [styling.md](styling.md) |
| `${styles.root} ${className}` in a wrapper | A caller's function `className` becomes text | [component-anatomy.md](component-anatomy.md) |
| Popup without `Portal` or `Positioner` | Base UI throws when the popup opens; a test that never opens it passes | [overlays.md](overlays.md) |
| `z-index: 9999` on popups | Not needed with an isolated app root; fights other layers | [overlays.md](overlays.md) |
| Select without `items` | The trigger shows the raw value (`pear`), not the label | [overlays.md](overlays.md) |
| Tooltip as the only name of an icon button | Tooltips are not announced and do not open on touch | [accessibility.md](accessibility.md) |
| `useEffect` to keep a dialog open while saving | `cancel()` or a controlled `open` does it without a frame of drift | [state-and-events.md](state-and-events.md) |
| Keyframe animation for open and close | Jumps when closed halfway; transitions reverse | [animation.md](animation.md) |
| `match="customError"` to show server errors | It does not show `<Form errors>`; a `FieldError` without `match` does | [forms.md](forms.md) |
| Typing a `render` function's props as `Part.Props` | They are HTML props; the annotation does not compile | [typing.md](typing.md) |

## Which file to read

| Task | File |
| --- | --- |
| Installing, global CSS, the folder layout, the shadcn CLI and registries | [setup.md](setup.md) |
| The files of a component, parts and wrappers, variants, `data-slot`, the class helper | [component-anatomy.md](component-anatomy.md) |
| Styling parts through data attributes and CSS variables, layers, focus rings | [styling.md](styling.md) |
| Tokens, themes, dark mode, the theme switch | [tokens-and-themes.md](tokens-and-themes.md) |
| The `render` prop, nesting triggers, `mergeProps`, `useRender` | [composition.md](composition.md) |
| Controlled and uncontrolled use, change events, `cancel`, `actionsRef` | [state-and-events.md](state-and-events.md) |
| `Form`, `Field`, `Fieldset`, validation, server and schema errors | [forms.md](forms.md) |
| Dialog, alert dialog, popover, menu, select, combobox, tooltip, toast | [overlays.md](overlays.md) |
| Transitions, keyframes, reduced motion, JavaScript animation, tests | [animation.md](animation.md) |
| What Base UI guarantees, what the component must add, testing it | [accessibility.md](accessibility.md) |
| Prop types of wrappers, generics, event detail types | [typing.md](typing.md) |
| Rewriting a generated shadcn component onto Base UI with a CSS Module | [rewrite-walkthrough.md](rewrite-walkthrough.md) |
| Upgrading Base UI, following both projects' releases | [releases.md](releases.md) |

## Tools of this topic

Templates (copy, then edit the blocks marked `SUBJECT`). They pass as
copied in one Vite and React project with `@base-ui/react`, `react`,
`react-dom`, `zod`, the Vitest browser setup of the topic `vitest`
(`templates/vitest/vitest.config.ts`) and the templates of the topic `css`
in `src/styles/`, with these in `src/components/ui/`: `bun run typecheck`
(the command: `references/typescript/compiler-config.md`, "The type check
command") and `bun run test`, the browser tests in Chromium. Component
tests need the browser, so `bun test` is not their runner. Keep the folders
as they are: the components import `../class-name.ts` and
`../button/index.ts`, and the browser tests import
`../../../styles/global.css` (a `SUBJECT` line).

| Template | What it gives |
| --- | --- |
| `templates/shadcn-base-ui/theme.ts` | Light, dark and system theme: parse, resolve, the class on `<html>`, `useTheme` with `useSyncExternalStore` |
| `templates/shadcn-base-ui/theme.test.ts` | Its rule tested on Node |
| `templates/shadcn-base-ui/theme.browser.test.tsx` | The switch in a browser with the token file of `css`: class, colour scheme, storage, re-render |
| `templates/shadcn-base-ui/theme-script.html` | The inline script that sets the theme before the first paint |
| `templates/shadcn-base-ui/class-name.ts` | `withClass`: joins a module class with a string or function `className` |
| `templates/shadcn-base-ui/class-name.test.ts` | Its tests on Node |
| `templates/shadcn-base-ui/form-errors.ts` | `toFormErrors`: a Zod error as the `errors` of Base UI's `Form`, nested paths included |
| `templates/shadcn-base-ui/form-errors.test.ts` | Its tests on Node |
| `templates/shadcn-base-ui/button/Button.tsx` | The simple component: Button with variants and sizes as data attributes, and `ButtonLink` |
| `templates/shadcn-base-ui/button/button-variants.ts` | The variant and size lists and their types, apart from the component file so that it exports components only |
| `templates/shadcn-base-ui/button/button.module.css` | Its CSS Module with component tokens |
| `templates/shadcn-base-ui/button/index.ts` | The public face of the folder |
| `templates/shadcn-base-ui/button/Button.browser.test.tsx` | Role, type, variants, busy state, link role, icon name |
| `templates/shadcn-base-ui/dialog/Dialog.tsx` | The overlay component: the shadcn Dialog parts on Base UI |
| `templates/shadcn-base-ui/dialog/dialog.module.css` | Backdrop and popup with transitions, iOS backdrop, nested dialogs |
| `templates/shadcn-base-ui/dialog/index.ts` | The public face of the folder |
| `templates/shadcn-base-ui/dialog/Dialog.browser.test.tsx` | Name, description, focus in and back, Tab trap, refusing one close reason |
| `templates/shadcn-base-ui/field/Field.tsx` | Field parts with shadcn names on Base UI `Field` |
| `templates/shadcn-base-ui/field/field.module.css` | Field states from data attributes |
| `templates/shadcn-base-ui/field/index.ts` | The public face of the folder |
| `templates/shadcn-base-ui/field/Field.browser.test.tsx` | A `Form` with native constraints, a Zod schema and server-style errors |

Scripts (run with Bun, read the output, not the source):

| Script | What it does |
| --- | --- |
| `scripts/shadcn-base-ui/component-audit.ts` | Radix, utility classes, CLI leftovers, popups without portal or positioner, dialogs without title, links through buttons, literal colours, banned packages. Exit 1 on errors |
| `scripts/shadcn-base-ui/style-hooks-check.ts` | Every `[data-*]` and `var(--*)` in CSS checked against the hooks of the installed Base UI and the project's own. `--dump` prints the hook list. Exit 1 on errors |
| `scripts/shadcn-base-ui/upgrade-check.ts` | Installed against newest Base UI, and the release-note lines for the components the project imports. Exit 1 when behind |

Assets:

| Asset | What it is |
| --- | --- |
| `assets/shadcn-base-ui/audit-rules.json` | The rules `component-audit.ts` reads: pattern, severity, message, fix, reference; banned packages |
| `assets/shadcn-base-ui/style-hooks.json` | The data attributes and CSS variables of every Base UI 1.10.0 part, made with `style-hooks-check.ts --dump`; used when the package is not installed |

An accepted finding of the audit carries a comment on its line or the line
above: `component-audit-ignore <rule-id>: <reason>`. A marker without a
reason is an error. A marker that silences nothing is the error `ignore-unused`. When an
ignore is acceptable: `references/quality-gates/exceptions-and-ratchets.md`
"The scope of each mechanism".
