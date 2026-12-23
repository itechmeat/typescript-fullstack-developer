# shadcn on Base UI: the order of the work and the vocabulary

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic, and for a word that is not clear. A small change does not need it.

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
