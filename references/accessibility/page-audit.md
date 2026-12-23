# Auditing and reviewing a page

Read this when asked to audit a page or an app, when a finding of the audit
script is unclear, or before saying that a feature is accessible. The script
was run with Playwright 1.66.1 on 43 small pages, each with one seeded
fault or one trap for false alarms, and on the templates of the topics
`css`, `react`, `routing` and `shadcn-base-ui`.

## Contents

- The audit script
- What each line means
- What only a person can judge
- Looking into one element
- The report

## The audit script

```bash
bun add -d playwright axe-core
bunx playwright install --only-shell chromium
bun <skill>/scripts/accessibility/page-audit.ts http://127.0.0.1:5173/ http://127.0.0.1:5173/subjects
```

1. **Name every kind of page**: a list, a record, a form, the sign-in page,
   the error page. The start page alone says little. A page that the server
   sends with an error status needs a run of its own with `--status 404`.
2. **Pages behind a sign-in:** save a storage state with Playwright after a
   sign-in and pass it with `--state`. The file holds a live session: keep it
   out of Git and delete it. When the session has ended, the page leads to the
   sign-in page; the script stops there, also when that happens during the audit. An
   app that shows the sign-in form under the same address needs a `--ready`
   that only the real page has.
3. **`--ready`** names an element of the finished page (default `h1`). A
   page that never shows it is an error, not a clean page.
4. **An open state with an address**, such as a dialog in a search param, is
   one more address. Other states belong to component tests.
5. It activates nothing and sends no form. It is still a visitor: give it a
   test server.
6. **The dark run switches the setting of the system.** An app whose theme
   depends on a stored choice shows the same theme twice; pass a storage
   state with the other choice.

In CI run it against the preview server of the build, in the job of the
browser tests. Exit code 1 fails the job.

## What each line means

| Line | What it says | Usual cause and repair |
| --- | --- | --- |
| `wrong axe` | A WCAG rule is broken; the message names it | [automated-checks.md](automated-checks.md) |
| `wrong ring` | The window looks the same with and without the focus | `outline: none`, or a ring cut off by `overflow: hidden`. The base ring of the topic `css` |
| `wrong obscured` | The element with the focus is covered or outside the window | A sticky header: `scroll-padding-block-start`. A skip link that does not come into view on focus. A closed menu that is only moved out of view: `hidden` or `inert` |
| `wrong trap` | Tab stays on one element, or goes round outside a dialog | A key handler that catches Tab. An editor that uses Tab needs a way out, written next to it |
| `wrong keyboard` | Tab reaches nothing, and something looks operable | Everything is a `div` |
| `wrong reflow` | The page, or the scroller around its content, scrolls sideways at 320 px | A fixed width, a long word, a table without a wrapper, a turned pseudo-element. The line names the innermost element |
| `look frame` | axe cannot look into a frame of another origin | Audit the address of the frame on its own |
| `look undecided` | axe could not decide | Measure it by hand |
| `look advice` | Good practice, not WCAG: order of headings, landmarks | Repair it unless there is a reason |
| `look pointer` | Looks clickable and Tab does not reach it | A `div` with a handler: make it a button. Only a cursor: remove the cursor |
| `look trap` | Tab stays on the only control of a dialog | Right for a dialog with one button |
| `look ring` | The control keeps changing by itself, or a text field shows its focus by the text cursor alone | Look at its focus by hand. Give the field a ring: the cursor alone is easy to miss |
| `look keyboard` | Tab reaches nothing, and nothing looks operable | Right for a page with only text |
| `look reflow` | Content outside a window of 320 px, on a page that cannot scroll there | Text or a control that is cut off. Decoration is fine |
| `look limit` | The walk of Tab stopped after 300 presses | What follows was not checked: do it by hand |
| `look spacing` | Text is cut when the spacing grows | A fixed height: `min-block-size` |

Where it can be wrong:

1. An element that opens something on focus looks different, so a missing ring
   is not seen.
2. `pointer`, `reflow` and `spacing` do not look into frames.
3. The ring is judged by "something changes visibly", not by 3:1. Contrast of the ring
   is a check of the token (`references/css/accessibility.md`).

## What only a person can judge

An agent does the first five with a browser tool and says so. It cannot do
the last one and must not claim it.

```text
- [ ] The task by keyboard only: every step can be done, the order makes sense, Escape closes what opened
- [ ] After each action: where is the focus, and what was announced
- [ ] Names: read the list of links, buttons and fields without the page around them. Is each clear?
- [ ] Pictures: does the alternative say what the picture is there for
- [ ] Errors: submit it empty and wrong. Does the text say how to repair it
- [ ] With a screen reader: the main task, from start to end
```

For the last one: VoiceOver with Safari, NVDA with Firefox or Chrome,
TalkBack with Chrome on a phone. One pass with one of them finds more than
another automatic tool.

## Looking into one element

1. **Read the accessibility tree, not the DOM.** It is what assistive
   technology gets. Browser tools for agents return it as a snapshot; in
   Playwright it is `await page.locator("main").ariaSnapshot()`, in Vitest an
   ARIA snapshot (topic `vitest`).
2. **Compare the tree with a screenshot.** In the picture and not in the
   tree: a screen reader user misses it. In the tree and not in the picture:
   something hidden is still read. Another order: the layout reorders what
   the markup says.
3. **Where a name comes from:** the "Accessibility" pane of the browser's
   developer tools lists the sources. `aria-labelledby` wins over
   `aria-label`, which wins over the content; a `title` or a placeholder is
   the last resort.
4. **Do not measure contrast with a few lines of script of your own.** The
   usual snippet reads the element's own `background-color`, which is
   transparent for most text, and takes it for black or white. axe walks up
   to the surface that is really behind the text.

## The report

One line per cause, not per element: twenty buttons without a name are one
missing prop in one component.

```text
[blocks the task] 2.1.1 Keyboard (A): the date cells are divs.
  Where: src/Calendar.tsx:41, /bookings
  Who: nobody without a mouse can choose a date.
  Repair: <button type="button"> per day; keyboard test added.
```

1. **Order by what it does to a person**: blocks a task, makes it hard,
   annoys. The impact that axe prints does not know the task.
2. **Say what was not checked**: pages, states, browsers, no screen reader.
3. **Do not write "compliant".** Conformance is a claim about whole pages
   and complete processes against every criterion of the level. An audit by
   tools supports it and never proves it.
