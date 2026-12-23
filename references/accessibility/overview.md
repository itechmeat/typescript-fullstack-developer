# Accessibility

Read this first when a task builds, changes, checks or reviews something a
person sees or operates, or when somebody asks for WCAG, an accessibility
audit or a repair of one. It says which file owns what, which rules always
hold, and in which order to check.

Checked on 2026-12-23 against axe-core 4.14.1, Playwright 1.66.1 (Chromium
161), Vitest 5.1.2 and React 19.3.1. The criteria are from WCAG 2.2, read in
the W3C Recommendation on the same day.

## Contents

- The target
- Who owns what
- Rules that always hold
- Order of the work
- Criteria that are often forgotten
- Which file to read
- Tools of this topic
- Limits

## The target

WCAG 2.2, levels A and AA, for every page and every state of it, unless the
project names another target. AAA is not a goal for a whole site; W3C itself
advises against requiring it as a general policy.

## Who owns what

The duties lie where the work is done. This topic holds what crosses them:
the patterns no component library gives, and the checks.

| Subject | Home |
| --- | --- |
| Native elements, names, labels, errors, live regions, focus in a component | `references/react/accessibility.md` |
| Focus ring, contrast, target size, zoom, text spacing, forced colours, content on hover | `references/css/accessibility.md` |
| Motion | `references/css/motion.md` |
| Dialogs, menus, selects, fields on Base UI | `references/shadcn-base-ui/accessibility.md` |
| Focus, title and skip link after a navigation | `references/routing/focus-scroll-title.md` |
| Lists that change, dragging, tables, toggles, media, time limits | [patterns.md](patterns.md) |
| axe in component tests, what it finds and what it misses | [automated-checks.md](automated-checks.md) |
| The audit of a running page, the review by hand, the report | [page-audit.md](page-audit.md) |

## Rules that always hold

1. **A native element or a Base UI part before ARIA.** ARIA changes what is
   announced and adds no behaviour. `role="button"` on a `div` promises Enter
   and Space and delivers neither.
2. **A clean axe run is not an accessible page.** In the runs of this topic
   axe reported nothing for a `div` with a click handler, for a page without
   any focus ring and for an error that is not tied to its field. Never
   report "accessible" or "WCAG compliant" from a tool; report what was
   checked and what was not.
3. **Every state is checked, not only the first one:** open, invalid, empty,
   loading, dark. Most faults are in the states nobody opened.
4. **The focus is never lost.** Before an element with the focus is removed
   or disabled, the focus gets a new place. In Chromium both cases leave the
   focus on `body`, and the keyboard user starts at the top.
5. **What a drag, a hover, a swipe or a shortcut does, a plain button does
   too.**
6. **The name starts with the visible text.** Voice control users say what
   they read. `aria-label="Close"` on a button that shows "Save" is a fault
   (WCAG 2.5.3).
7. **Repair the cause.** `aria-hidden` on a control that axe complains
   about, a rule switched off or a smaller scope makes the report green and
   the page worse.
8. **A repair comes with the check that would have found it:** a test by
   role and name, a keyboard test, or axe on that state.

## Order of the work

```text
- [ ] 1. Markup: native elements and Base UI parts, names, headings
- [ ] 2. Lint: the jsx-a11y rules of templates/react/oxlintrc.react.json
- [ ] 3. Component test: queries by role and name, the keyboard path, focus after each action
- [ ] 4. The same test: checkAccessibility once per state that looks different
- [ ] 5. Running page: page-audit.ts, 0 wrong; read every "look" line
- [ ] 6. By hand, once per feature: page-audit.md, "What only a person can judge"
```

Steps 1 to 4 belong to every change of a component, step 5 to a new page or
a change of the layout or the tokens, step 6 to a new feature.

## Criteria that are often forgotten

| Criterion | Level | Asks | Where |
| --- | --- | --- | --- |
| 1.3.5 Identify Input Purpose | AA | `autocomplete` on fields about the user | `references/react/accessibility.md` |
| 2.1.4 Character Key Shortcuts | A | A shortcut of letters, digits or signs without Ctrl, Alt or Meta can be turned off or changed, or works only while its component has the focus | [patterns.md](patterns.md) |
| 2.2.1 Timing Adjustable | A | A time limit can be extended | [patterns.md](patterns.md) |
| 2.5.2 Pointer Cancellation | A | Act on click, not on pointer down | [patterns.md](patterns.md) |
| 2.5.7 Dragging Movements (new in 2.2) | AA | A way without dragging | [patterns.md](patterns.md) |
| 2.5.8 Target Size (new in 2.2) | AA | 24 by 24 CSS px or spacing | `references/css/accessibility.md` |
| 2.4.11 Focus Not Obscured (new in 2.2) | AA | A sticky bar does not cover the focus | `references/css/accessibility.md` |
| 3.2.6 Consistent Help (new in 2.2) | A | Help that repeats is in the same order on every page | The frame of the app |
| 3.3.4 Error Prevention | AA | Legal, financial and data changes can be undone, checked or confirmed | [patterns.md](patterns.md) |
| 3.3.7 Redundant Entry (new in 2.2) | A | Do not ask twice in one process | [patterns.md](patterns.md) |
| 3.3.8 Accessible Authentication (new in 2.2) | AA | No memory test without help: paste, password managers, passkeys | [patterns.md](patterns.md) |
| 4.1.3 Status Messages | AA | Results are announced without moving the focus | `references/react/accessibility.md` |

2.4.13 Focus Appearance is AAA. Lists that call it 2.4.11 or AA are written
from a draft of the standard.

## Which file to read

| Task | File |
| --- | --- |
| A list with removal, sorting, reordering; a table; a toggle; a carousel; media; a chart; a session that ends | [patterns.md](patterns.md) |
| Add axe to tests, read its result, decide about an exception | [automated-checks.md](automated-checks.md) |
| Audit or review a page, look into a finding, write the report | [page-audit.md](page-audit.md) |

## Tools of this topic

The templates pass as copied in a Vite and React project with
`templates/vitest/vitest.config.ts`:

```bash
bun add -d axe-core
bun run test
```

| Template | What it gives |
| --- | --- |
| `templates/accessibility/a11y-check.ts` | `checkAccessibility(element)`: axe with the rules of WCAG 2.2 A and AA, after transitions, never on nothing |
| `templates/accessibility/a11y-check.browser.test.tsx` | The check shown red on seeded faults |
| `templates/accessibility/SubjectOrder.tsx` | A list with reordering by buttons and removal that keeps the focus and announces the result |
| `templates/accessibility/SubjectOrder.browser.test.tsx` | The whole task by keyboard |

| Script | What it does | Exit codes |
| --- | --- | --- |
| `scripts/accessibility/page-audit.ts` | Opens pages of a running app in Chromium: axe in light and dark, the way of Tab with the focus ring at every stop, a window 320 px wide, wider text spacing | 0 nothing wrong, 1 wrong, 2 input |

## Limits

1. The tools ran in Chromium only. What a screen reader says was not run
   here; statements about it are from the specifications.
2. Legal requirements differ by country and product. This topic gives a
   technical target and no legal advice.
