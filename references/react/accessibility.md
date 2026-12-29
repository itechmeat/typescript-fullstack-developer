# Accessibility every component owes

Read this when writing any interactive component, a form, a dialog, a
list that loads, or when reviewing UI code. These are the duties a React
component has to keyboard and screen reader users; the widgets
themselves (menus, dialogs, comboboxes, tabs) come from Base UI, the
topic `shadcn-base-ui`. Checked with the `jsx-a11y` rules of Oxlint
1.100.0 and the tests of `templates/react/` in Chromium through Vitest
browser mode.

## Contents

- Native elements first
- Names and labels
- Forms and errors
- Announcing changes
- Focus
- Images, icons and motion
- Checking it

## Native elements first

1. **A click target is a `<button type="button">`**, a navigation is an
   `<a href>`. A `div` or `span` with `onClick` is not focusable, not
   announced as a control and ignores Enter and Space. Adding `role`,
   `tabIndex` and key handlers to a `div` rebuilds a button badly.
2. **Structure with landmarks and headings:** one `main`, `nav` for
   navigation, `h1` to `h3` in order. Screen reader users jump by them.
3. **Lists are `ul`/`ol` with `li`, tables of data are `table`** with
   `th`. A grid of `div`s announces nothing.
4. **A widget the platform lacks** (combobox, menu, tabs, dialog) comes
   from Base UI, which implements keyboard movement, focus management and
   ARIA. Do not hand-write one with ARIA attributes.

## Names and labels

1. **Every input has a visible label** tied by `htmlFor` and `id`, with
   the id from `useId` so two instances never collide. A placeholder is
   not a label: it disappears on typing and is often not read.
2. **Every button and link has an accessible name.** An icon-only button
   gets `aria-label`; the icon gets `aria-hidden="true"`.
3. **Link and button text says what happens** out of context: "Delete
   invoice 42", not "Click here".
4. **A region with a heading** gets `aria-labelledby` pointing at it, so
   the landmark has a name (see `templates/react/SubjectList.tsx`).

## Forms and errors

1. An error message is tied to its field with `aria-describedby`, and
   the field gets `aria-invalid="true"`. The message says how to fix it,
   not only that it is wrong.
2. Use `type`, `autoComplete` and `inputMode` on inputs: they give the
   right keyboard on phones and autofill for addresses and passwords.
3. Do not disable the submit button to signal invalid input: the user
   cannot find out why. Let submit show the errors.
4. While submitting, keep the button focusable with `aria-disabled` and
   ignore clicks, as `templates/react/SubjectForm.tsx` does.
5. After a refused submit, focus the first invalid field or announce the
   form message.

## Announcing changes

1. **Status messages** (saved, no results, loading done) go into an
   `<output>` element, whose role is `status`; **errors that need
   attention now** into `role="alert"`. Screen readers read changes of
   these regions. The linter reports `role="status"` on another element
   (`jsx-a11y/prefer-tag-over-role`, Oxlint 1.100.0).
2. **The status region exists before its text changes.** Render it empty
   and fill it later. A region inserted together with its text is often
   not announced. The form template renders its `<output>` always.
3. **Loading states are text,** not only a spinner, as in the fallbacks of the
   templates. A fallback brings its region and the text together, so rule 2 is
   not met: where loading must be heard, keep an empty `<output>` outside the
   boundary and fill it.
4. **Mark a region busy** while it shows stale content
   (`aria-busy={stale}`), as the deferred search of the list template
   does.

## Focus

1. **Focus is always visible.** Never remove the outline without a
   replacement; style `:focus-visible`.
2. **When content replaces the current view** (a route change, the next
   step of a wizard), move focus to its heading (with `tabIndex={-1}`) or
   first field, in an effect that runs when it appears: in the handler the
   new element does not exist yet. Otherwise focus falls to `body` and the
   user starts from the top.
3. **Dialogs** trap focus while open and return it to the trigger on
   close. Base UI's dialog does both; a hand-made modal usually does
   neither.
4. **Do not move focus on page load** (`autoFocus` on a field of a page)
   unless the page has one purpose, such as a search page. Oxlint's
   `jsx-a11y/no-autofocus` is an error in the template.
5. **Tab order follows DOM order.** Never use a positive `tabIndex`; fix
   the order of the markup instead.

## Images, icons and motion

1. An informative image has `alt` text that says what it shows; a
   decorative one has `alt=""`.
2. Colour is never the only signal: an error is red and has text or an
   icon with a name.
3. Animations, including view transitions, respect
   `prefers-reduced-motion: reduce` in CSS.
4. Text contrast meets WCAG AA (4.5:1 for body text); that is a token of
   the design system, not a per-component choice.

## Checking it

1. **Tests find elements by role and name** (`getByRole("button", { name:
   "Create" })`). A test that cannot find a control by role has found an
   accessibility bug. See [testing.md](testing.md).
2. **Lint:** the `jsx-a11y` plugin of Oxlint runs in the template config.
   It sees missing `alt`, labels and roles in JSX, not runtime behaviour.
3. **Once per feature, use it by keyboard only:** Tab through, operate
   every control with Enter, Space and arrows, open and close every
   dialog, submit with errors. Then with a screen reader on the main path.
4. **axe in the component test, the audit of a running page, and patterns**
   for lists that change, tables, toggles and media: the topic
   `accessibility` (`references/accessibility/overview.md`).
