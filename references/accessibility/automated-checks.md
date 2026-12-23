# axe in tests: what it proves and what it does not

Read this when adding axe-core to a project, when a finding of it is
unclear, or when somebody wants to rely on it alone. Every line of the
tables below was run with axe-core 4.14.1 in Chromium 161.

## Contents

- Where each check belongs
- axe in component tests
- What axe finds
- What axe misses
- Undecided is not passed
- Mistakes in the set-up
- An exception

## Where each check belongs

| Check | Sees | Does not see |
| --- | --- | --- |
| Lint (`jsx-a11y`) | JSX as written: a click handler on a `div`, a missing `alt` | Names from props, contrast, order, behaviour |
| axe in a component test | The rendered state: names, roles, contrast, target size | The page around it, the keyboard, the meaning |
| Keyboard test by role and name | Behaviour: focus, Enter, Escape, announcements in the DOM | How it looks |
| `page-audit.ts` on the running page | The whole page: title, order of headings, focus ring, traps, reflow | States that need a click, frames of another origin |
| A person | Whether it makes sense | |

They do not replace each other. A check of the source with regular
expressions adds nothing to the lint rules, which read the syntax tree.

## axe in component tests

`templates/accessibility/a11y-check.ts`, in the browser project of Vitest
(topic `vitest`, browser mode):

```tsx
const { container } = await renderWithProviders(<SubjectForm userId="u1" />);
expect((await checkAccessibility(container)).problems).toEqual([]);
```

1. **Once per state that looks different**, after the test has reached that
   state: the form with its errors, the open dialog, the empty list. Not in
   every test: the fifth run on the same markup proves nothing new.
2. **Pass `document.body` for a popup.** Base UI renders it outside the
   container of the test, and a check of the container sees only the
   trigger.
3. **Load the real global stylesheet** in the setup of the browser project.
   Without the tokens axe measures the colours of the browser.
4. **Dark theme:** run the check again with the theme switched, for
   components with colours of their own. A pair that passes in one theme can
   fail in the other: this skill's own destructive button had 3.8:1 in the
   light theme and 6:1 in the dark one until the audit found it.

## What axe finds

| Seeded fault | Rule |
| --- | --- |
| Icon button without a name | `button-name` |
| Visible text missing in `aria-label` | `label-content-name-mismatch` |
| Text below 4.5:1, also through `opacity`, `oklch()` and `light-dark()` | `color-contrast` |
| Two 10 px buttons side by side | `target-size` (only when switched on) |
| A focusable element with `aria-hidden="true"` | `aria-hidden-focus` |
| A link inside a button | `nested-interactive` |
| A link in a text that differs only by colour | `link-in-text-block` |
| An unknown `autocomplete` or `role` value | `autocomplete-valid`, `aria-roles` |
| `user-scalable=no`, no title, no `lang` | `meta-viewport`, `document-title`, `html-has-lang` |

## What axe misses

Each of these gave no violation:

| Fault | What finds it |
| --- | --- |
| A `div` with a click handler | Lint; `page-audit.ts` lists it under `pointer` when its cursor is `pointer` |
| `outline: none` everywhere | `page-audit.ts`, `ring`; `scripts/css/css-audit.ts` |
| A field with only a placeholder, a button with only a `title` | A person: both count as a name for axe |
| An error text not tied to its field | Test: `toHaveAccessibleDescription` |
| "Saved" in a plain paragraph | Test: `getByRole("status")` |
| Radio buttons without a `fieldset` and `legend` | Test: `getByRole("group", { name })` |
| A tab list without arrow keys | Keyboard test; Base UI |
| `alt="IMG_1.png"`, a link "click here", a button inside a link | A person |
| A keyboard trap, focus lost after a removal | `page-audit.ts`, `trap`; keyboard test |

## Undecided is not passed

axe has a third answer, `incomplete`: it could not decide. Text over a
gradient, a video without a track and `aria-label` on a plain `div` end
there. The template returns them as `undecided`. Look at each once; when
the state is right, assert the list with its reason, so that a new entry
fails the test:

```tsx
const { problems, undecided } = await checkAccessibility(container);
expect(problems).toEqual([]);
// The title over the photo: measured by hand on the scrim, 7.2:1.
expect(undecided).toHaveLength(1);
```

## Mistakes in the set-up

1. **Running `axe.run()` with the defaults for WCAG 2.2.** `target-size` is
   off by default: two 10 px buttons gave no finding. It runs when the tag
   `wcag22aa` is named in `runOnly`, as the template does, or when the rule
   is enabled.
2. **Only the WCAG tags for a whole page.** Skipped heading levels and a
   positive `tabindex` are tagged `best-practice` and are silent then. The
   audit of the page lists them as advice.
3. **In the middle of a transition.** Black text at a third of its fade was
   reported as `color-contrast`. Wait for the animation; a retry only hides
   it.
4. **On nothing.** An empty container or a closed dialog has no violations.
   The template throws.
5. **In jsdom or happy-dom.** There is no layout, so contrast and target
   size cannot be measured (topic `vitest`, browser mode).
6. **`expect(violations.length).toBeLessThan(5)`** or only the "critical"
   ones. Impact is a guess about severity, not a level of WCAG: contrast
   and target size are "serious", and both are AA. The list is empty, or
   each entry is an exception with an owner.

## An exception

A finding that cannot be repaired now, such as one inside an embedded
widget, is an exception like any other of the gate: named, with a reason,
an owner and an end (`references/quality-gates/exceptions-and-ratchets.md`).
Exclude the one element, never the rule for the project.
