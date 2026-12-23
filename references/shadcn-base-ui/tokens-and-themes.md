# Tokens, themes and dark mode for the components

Read this when the components need a colour, a radius, a size or a
duration, when pasting a theme made with shadcn's tools, or when wiring
the light, dark and system switch. Tokens, `light-dark()`, the theme
classes and the layers are the topic `css`: its token file
`templates/css/tokens.css` is the one token file of the project, and
[tokens.md](../css/tokens.md) is the home of how theming works. This file
covers what the components read from it and the theme switch,
`templates/shadcn-base-ui/theme.ts` and
`templates/shadcn-base-ui/theme-script.html`. Token names follow shadcn's
theming page as of CLI 4.24.1.

## Contents

- What the components read
- The shadcn token names
- Pasting a shadcn theme
- The theme switch without a flash
- Several themes
- Errors and fixes

## What the components read

| Level | Where | Example | Who may change it |
| --- | --- | --- | --- |
| Semantic token | `templates/css/tokens.css` and the generated `templates/css/fluid.css` | `--primary`, `--radius-md`, `--step--1`, `--duration-fast` | The theme |
| Component token | The root class of a component's module | `--button-bg: var(--primary)` | The component's variants, and a caller's class |

1. **Modules read semantic tokens through component tokens.** The rules of
   `.root` use `var(--button-bg)`; a variant sets `--button-bg`; a caller
   that needs one special button sets `--button-bg` in its own class. No
   rule is copied to change a colour.
2. **Sizes of type are the steps of the fluid scale**: `--step--1` for the
   text of controls, `--step-0` for body text, `--step-1` for a dialog
   title. The shadcn theme has no type tokens (its utility classes set
   sizes), so no second scale is added for the components.
3. **The rules for modules are the ones of the topic `css`**
   ([tokens.md](../css/tokens.md), "Rules for modules"): every colour,
   radius, shadow and duration is a token, no theme selector in a module,
   no fallback in `var()` for a token the project defines.
4. **The page rules Base UI needs** (a positioned body, an isolated app
   root) are in `templates/css/reset.css`; why they are needed is in
   [setup.md](setup.md).

## The shadcn token names

Surface and foreground pairs, the surface named without a suffix:

| Pair or token | Used for |
| --- | --- |
| `--background` / `--foreground` | The page and its text |
| `--card` / `--card-foreground` | Raised surfaces |
| `--popover` / `--popover-foreground` | Popups: menus, selects, popovers, dialogs |
| `--primary` / `--primary-foreground` | The main action |
| `--secondary` / `--secondary-foreground` | Lower-emphasis filled actions |
| `--muted` / `--muted-foreground` | Quiet surfaces, helper text, placeholders |
| `--accent` / `--accent-foreground` | Highlighted items, hover surfaces |
| `--destructive` | Destructive actions and errors (no foreground token in the current theme) |
| `--border`, `--input`, `--ring` | Borders, control borders, focus rings |
| `--radius` | The base radius; the token file derives `--radius-sm` to `--radius-xl` from it |

1. **Keep these names.** The components of this topic and their
   templates read them; a renamed token leaves a module with a missing
   value and no error (`templates/css/css-contract.test.ts` lists it).
2. **Add tokens in pairs** (`--warning`, `--warning-foreground`). The
   token file adds `--overlay` and `--shadow-popup`, which the shadcn
   theme leaves to its utility classes.

## Pasting a shadcn theme

A theme made with shadcn's tools is two blocks of the names above,
`:root` and `.dark`. It does not go into the project as two blocks: each
pair of values becomes one `light-dark()` in the semantic level of
`templates/css/tokens.css`, the light value first.

```css
/* From the theme: :root { --primary: oklch(0.205 0 0); }
                   .dark { --primary: oklch(0.922 0 0); } */
--primary: light-dark(oklch(0.205 0 0), oklch(0.922 0 0));
```

1. **One block, not two.** A `.dark` block repeats every name and drifts
   from the light one; the reason is in
   [tokens.md](../css/tokens.md).
2. **A value used twice becomes a primitive** of the token file
   (`--gray-900`), and the semantic token reads it.

## The theme switch without a flash

The user's choice is light, dark or system. A choice of light or dark puts
the class `light` or `dark` on `<html>`; system puts none. The token file
maps the class to `color-scheme`, and with no class `color-scheme: light
dark` follows the device without a script. Portaled popups render into
`<body>`, inside `<html>`, so they switch too; a class on the app root
would not reach them.

A provider that sets the class in an effect runs after the first paint,
so a dark page flashes light on every load. Two pieces avoid it:

1. **`theme-script.html` in `<head>`**, before the stylesheet and the
   module script, sets the class from storage before anything is painted.
   A Content-Security-Policy that forbids inline scripts needs the
   script's hash or a nonce.
2. **`theme.ts` keeps it in step at run time.** `setThemeChoice("dark")`
   stores the choice and sets the class; `useTheme()` reads the choice and
   the resolved theme with `useSyncExternalStore` and listens to the
   device setting while any component uses it, so a label such as
   "system (dark)" follows a change of the device without a reload.

The rule is the same in both files: a stored `"light"` or `"dark"` wins,
anything else (nothing stored, an unknown value, blocked storage) means
"system". Keep the key equal in both files.
`templates/shadcn-base-ui/theme.browser.test.tsx` checks the class and the
`color-scheme` it gives with the token file loaded.

## Several themes

A brand theme, a high-contrast theme or a density setting is another
block of the same variables under an attribute, in the `tokens` layer:

```css
@layer tokens {
  [data-theme="contrast"] {
    --border: light-dark(oklch(0.3 0 none), oklch(0.85 0 none));
    --ring: light-dark(oklch(0.45 0.2 260), oklch(0.8 0.15 260));
  }
}
```

1. Put it on `<html>` for the whole app, or on a region element to theme
   a part of the page. A region theme does not reach portaled popups of
   that region; give the theme to `<html>` when popups must follow it. A
   region block repeats the tokens derived from the ones it changes
   (`--radius-sm` to `--radius-xl` for `--radius`): `:root` has already
   calculated them.
2. Each value is a `light-dark()` again, so the block works in both
   schemes and needs no `.dark` variant.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| Dark page flashes light on load | Class set in an effect | `theme-script.html` in `<head>` |
| A popup keeps light colours in dark mode | Theme class on the app root, popup portaled to body | Put the class on `<html>` |
| Light choice ignored on a dark device | The switch removes `dark` but sets no `light` | `applyTheme` of `theme.ts` sets the class of the choice |
| One component ignores the theme | Literal colour in its module | A token; run `component-audit.ts` and `css-audit.ts` |
| Pasted theme changes nothing | Pasted as a `.dark` block, or token names differ from the modules' | One `light-dark()` per token; keep the shadcn names; `style-hooks-check.ts` lists unset variables |
