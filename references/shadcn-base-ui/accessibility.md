# Accessibility: what Base UI guarantees and how to keep it

Read this when building, styling, composing or reviewing a component, and
before reporting one as done. What every React component owes in general
(native elements, labels, announcing changes) is the topic `react`; this
file covers what Base UI gives and the ways a wrapper takes it away.
Checked against `@base-ui/react` 1.10.0 in Chromium.

## Contents

- What Base UI gives
- What the component must add
- Ways to break the guarantees
- Testing it
- Review checklist

## What Base UI gives

1. **Roles and states.** Checked in the DOM: a dialog popup has
   `role="dialog"` with `aria-labelledby` and `aria-describedby` from its
   title and description; a menu trigger has `aria-haspopup="menu"` and
   `aria-expanded`; a select trigger has `role="combobox"`; items have
   `role="menuitem"` or `role="option"` with `aria-selected`; an alert
   dialog has `role="alertdialog"`; the toast viewport is a polite live
   region named "Notifications".
2. **Keyboard**, following the WAI-ARIA Authoring Practices: arrow keys,
   Home, End, Enter, Space, Escape, and Tab where they apply.
3. **Focus management**: into a popup on open, back to the trigger on
   close, trapped in modal popups (overlays.md).
4. **Form wiring**: labels tied to controls, descriptions and errors in
   `aria-describedby`, `aria-invalid`, focus on the first invalid field
   (forms.md).
5. **The page behind a modal** is made inert for pointers and its scroll is
   locked.

## What the component must add

1. **A visible focus style.** Base UI moves focus but draws nothing. The
   ring comes from the base layer of the topic `css`, and no module removes
   it ([styling.md](styling.md)).
2. **A name for every control that has no text.** An icon-only button gets
   `aria-label`; its icon gets `aria-hidden="true"`. A tooltip is not a
   name: its popup has no role and the trigger gets no `aria-describedby`.
3. **A title for every dialog**, visible or visually hidden.
4. **A label for every form control**, through the field (forms.md).
5. **Colour contrast** between every foreground token and its surface, in
   both themes. The token pairs (`--primary` with `--primary-foreground`)
   exist so that a pair is checked once.
6. **A close button inside modal popups.** The 1.10.0 types state that
   touch screen readers have no other way out of a modal dialog or a
   focus-trapping popover.
7. **Motion that respects reduced motion**, through the duration tokens
   (animation.md).

## Ways to break the guarantees

| Change | What breaks |
| --- | --- |
| A `div` with handlers instead of the Base UI part | Role, keyboard, focus, everything above |
| `render={<a />}` with `nativeButton={false}` on a button or a trigger that opens on press | The link becomes `role="button"` |
| `render={<span />}` without `nativeButton={false}` | No role; Enter and Space do nothing |
| A wrapper that drops props before spreading | `aria-*`, handlers and `ref` from the part never reach the element |
| A trigger wrapped around another trigger as children | A button inside a button: invalid, two tab stops |
| `outline: none` with no replacement | Keyboard users lose their place |
| `:hover` on menu items | Two items look active; style `[data-highlighted]` |
| Removing `Dialog.Close` from a modal popup | Touch screen readers cannot leave |
| Positive `tabIndex` on parts | Breaks the tab order Base UI manages |
| No `isolation: isolate` on the app root | A sticky header can cover the open, focused popup |

## Testing it

Component tests run in a real browser (topic `vitest`, browser mode),
because positioning, focus and transitions need layout. Query as a user
would:

```tsx
await screen.getByRole("button", { name: "Rename" }).click();
const dialog = screen.getByRole("dialog", { name: "Rename project" });
await expect.element(dialog).toHaveAccessibleDescription("The new name shows on every page.");
await userEvent.keyboard("{Escape}");
await expect.element(screen.getByRole("button", { name: "Rename" })).toHaveFocus();
```

1. **One test per guarantee the component adds or configures**: the name,
   focus on open and on close, a refused close, the keyboard path of a
   menu or select. Base UI's own keyboard handling needs no re-test of
   every key; test the path the product depends on.
2. **Never select a CSS Module class.** Roles and names first; `data-slot`
   for an element without a role (a backdrop).
3. **Assert the link role** of anything that navigates, so a refactor to
   `render={<a />}` on a button fails a test.
4. **axe once per state of the component**, with `document.body` for a
   popup: `references/accessibility/automated-checks.md`.
5. The patterns are the templates' tests:
   `templates/shadcn-base-ui/button/Button.browser.test.tsx`,
   `templates/shadcn-base-ui/dialog/Dialog.browser.test.tsx` and
   `templates/shadcn-base-ui/field/Field.browser.test.tsx`.

## Review checklist

```
- [ ] Every interactive element is a Base UI part or a native element
- [ ] Every control has a name; icon buttons have aria-label, icons aria-hidden
- [ ] Every dialog has a title; modal popups have a close button inside
- [ ] Every interactive part shows the ring on :focus-visible; no module sets outline: none
- [ ] Links are links: no render={<a />} on buttons or on triggers that open on press
- [ ] Items style [data-highlighted], not :hover
- [ ] Tests query by role and name, and cover focus on open and close
- [ ] Both themes pass contrast for every token pair used
- [ ] With reduced motion on, nothing moves
```
