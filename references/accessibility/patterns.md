# Patterns that no component library gives

Read this when building one of the things below. Widgets with a popup, a
list of options or tabs are not here: take them from Base UI (topic
`shadcn-base-ui`). Focus loss was run in Chromium 161 with React 19.3.1;
the criteria are from WCAG 2.2.

## Contents

- Removing the element with the focus
- Order without dragging
- A button that is busy or not available
- Toggles and disclosures
- Tables of data
- Cards and lists of links
- Results that change while the user types
- Carousels and anything that moves
- Audio, video and charts
- Shortcuts and pointer actions
- Processes: steps, sign-in, time limits, costly actions
- Text in another language

## Removing the element with the focus

A deleted row takes its "Delete" button with it. The focus falls to `body`,
and where the next Tab starts depends on the browser.

1. **Move the focus before the removal**, while the target is still on the
   page: the same button of the next item, else of the previous one, else
   the heading of the list (`tabIndex={-1}`). No Effect, no timer.
2. **Announce it** in a status region: "Biology removed."
3. **Name the item in the button:** "Remove Biology". A screen reader user
   who lists the buttons of the page hears only names.
4. After a dialog that confirmed the removal, the trigger is gone as well,
   so the return of the focus has no target. Give the dialog one (topic
   `shadcn-base-ui`, overlays).

5. When the server decides, wait for its answer first, and move the focus only
   if it is still in that row. After an `await` `event.currentTarget` is null
   and the list of the click is old.

6. **Ignore a held key.** Enter repeats while it is pressed, and each repeat
   clicks the button that has the focus now: the next "Remove". Without
   `onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}`
   the list empties itself (run). A held Tab must stay free. The second click
   of a double click hits the next "Remove" too: ignore `event.detail > 1`.

`templates/accessibility/SubjectOrder.tsx` does all but the dialog.

## Order without dragging

2.5.7 (AA): whatever a drag does can be done with single clicks. A keyboard
alternative alone does not meet it: a person with a head pointer clicks and
cannot drag.

1. **"Move up" and "Move down" per item**, or a "Move to" menu for long
   lists. The same buttons serve the keyboard.
2. **The focus stays on the pressed button** while the item moves. React
   keeps it when the items have stable keys (run in the template's test).
3. The same rule holds for a slider (add a number field), a map (add zoom
   and pan buttons), a kanban board (a "Move to column" menu), a drop zone
   (a file input) and a signature.

## A button that is busy or not available

A native button that turns `disabled` while it has the focus loses it.

1. **Use `aria-disabled` and ignore the click** when the button can have the
   focus at that moment: while saving, at the end of a list.
2. `disabled` is right for a button that was never available on this page.
   Then say next to it why.

## Toggles and disclosures

1. **State or name, not both.** A button "Mute" with
   `aria-pressed="true"` keeps its name. A button that changes its text from
   "Mute" to "Unmute" has no `aria-pressed`. Both together say "Unmute,
   pressed".
2. **Shown and hidden content:** native `<details>`, or a button with
   `aria-expanded`. The state is on the button, not on the content.
3. **Hidden is hidden for everybody:** `hidden`, `display: none` or a
   removed element. `opacity: 0` and a position outside the window keep the
   links inside in the tab order.
4. The current page or step has `aria-current="page"` or `"step"`.

## Tables of data

```tsx
<table>
  <caption>Invoices, newest first</caption>
  <thead>
    <tr>
      <th scope="col" aria-sort="descending"><button type="button">Date</button></th>
      <th scope="col">Amount</th>
    </tr>
  </thead>
  <tbody>
    <tr><th scope="row">2 December</th><td>40 EUR</td></tr>
  </tbody>
</table>
```

1. **`<caption>` is the name of the table** (seen in the accessibility tree
   of Chromium). Hide it visually when the heading above says the same.
2. **`aria-sort` is on the `th`, the click on a button inside it**, and only
   the sorted column has it.
3. **A wide table scrolls in its own wrapper**,
   `<section tabIndex={0} aria-label="...">`, so the page itself does not scroll sideways.
4. `display: grid` or `flex` on table parts needs a check of the
   accessibility tree: the roles can go with the layout.

## Cards and lists of links

1. **One link per card**, with the title as its text, stretched over the
   card in CSS (`templates/css/card/Card.tsx`). Three links to the same
   address are three stops and three times the same words.
2. **Never wrap the whole card in a link** when it holds buttons: HTML forbids
   a control inside a link, and axe reports only a link inside a button.
3. An action that is hidden until hover is shown on `:focus-within` as well,
   and always on touch.
4. Do not take a working button out of the tab order with `tabIndex={-1}`
   "to save stops". What the mouse can do, the keyboard can do.

## Results that change while the user types

1. **The focus stays in the field.** Never move it to the results.
2. **Announce the number**, "12 results", in one status region after the
   typing has paused, not every keystroke.
3. Loading more by scrolling has a "Load more" button too: otherwise the
   footer can never be reached by Tab.

## Carousels and anything that moves

1. **Prefer a list that scrolls sideways** with scroll snap: nothing moves
   by itself, and nothing is hidden. Its items stay reachable: no `inert` and
   no `aria-hidden` on what is out of view, since the browser scrolls to it when
   Tab or a screen reader gets there. Items without a link or a button need a
   scroll area that takes the focus (`tabIndex={0}` and a name).
2. **What starts by itself and runs longer than five seconds has a pause
   button** (2.2.2, A). A pause on hover alone does not reach the keyboard.
   Nothing flashes more than three times in a second (2.3.1, A).
3. **A carousel that shows one slide at a time** has "Previous" and "Next"
   buttons outside of the slides. Only then the slides that are not shown are
   `inert`: without the buttons nobody at a keyboard would ever reach them. It
   stops turning when the focus enters it, so that the slide with the focus
   never becomes `inert`.
4. Content that rotates by itself is not in a live region. It would talk
   without end.

## Audio, video and charts

1. **Recorded video has captions** in `<track kind="captions">` (1.2.2, A).
   Captions made by a machine are a draft; somebody reads them.
2. Sound that starts by itself for more than three seconds can be stopped at
   the top of the page (1.4.2, A). Better: nothing starts by itself.
3. **A chart is `role="img"` with a name that says the finding**, "Revenue
   grew from 20 to 35 thousand between March and June", and the numbers are
   in a table next to it or behind a disclosure.
4. Series differ by label, pattern or shape, not by colour alone.

## Shortcuts and pointer actions

1. **A shortcut of printable characters only**, such as `s`, `?`, `/` or `g`
   and then `i`, fires when a voice control user dictates. Use Ctrl, Alt or
   Meta, let the user change it or switch it off, or listen only while the
   component has the focus (2.1.4, A). Shift alone does not count: `?` is a
   character.
2. **Act on `click`, not on `pointerdown`** (2.5.2, A). A click can be
   cancelled by moving away, and it also comes from the keyboard.
3. Do not lock the page to portrait or landscape (1.3.4, AA).

## Processes: steps, sign-in, time limits, costly actions

1. **Do not ask twice** (3.3.7, A). What was entered in an earlier step is
   filled in or can be chosen: "Same as billing address".
2. **Sign-in works without memory** (3.3.8, AA): paste is never blocked, the
   right `autocomplete` lets a password manager fill in, a one-time code
   field takes the whole code at once. A puzzle needs an alternative. Fields:
   `references/auth/react-client.md`; passkeys:
   `references/auth/passkeys-and-two-factor.md`.
3. **A time limit warns and can be extended** with a simple action, at least
   20 seconds before the end and at least ten times (2.2.1, A). What was
   typed survives a new sign-in.
4. **An order, a payment, a deletion** can be undone, is checked with a
   chance to correct, or is confirmed after a summary (3.3.4, AA). Undo is
   the better default: a confirmation is soon clicked without reading.
5. **A form with several errors** lists them at the top with a link to each
   field, and the focus goes to that list. With one or two fields the first
   invalid field is enough.

## Text in another language

`lang` on the `html` element is the language of the page, and it changes
when the user switches the language of the app. A passage in another
language has its own `lang` (3.1.2, AA), also in a language menu:
`<a href="/de" lang="de" hrefLang="de">Deutsch</a>`. Otherwise it is read
with the wrong pronunciation.
