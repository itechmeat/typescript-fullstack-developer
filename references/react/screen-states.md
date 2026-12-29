# States of a screen that shows data

Read this when a screen shows loaded data in more than one place (a list, its
count, a badge), when it has a filter or pages, when it must say that something is
empty, missing or failed, or when a review finds a screen that contradicts
itself. Checked against React 19.3.1 and TanStack Query 5.109.0 in Chromium
161. The full pattern is `templates/react/screen-state.ts` (the state and the
words, as pure functions), `templates/react/subject-page.ts` (the query) and
`templates/react/SubjectScreen.tsx`, with their tests.

## Contents

- One state, one summary
- The six states
- What a screen may claim
- What the query reports
- What each state shows
- Buttons that wait or refuse
- What the laws check

## One state, one summary

The usual fault: the headline prints `data.total`, the badge
`items.length`, the list `items.filter(...)` and the empty text tests
`!data?.length`. Each is right alone. Together the screen says "12 subjects",
shows a badge with 3 and "No subjects yet".

1. **One pure function turns the query into one tagged union,** and one more
   turns the union into every number and sentence. Components print them and
   count nothing.
2. **What a state cannot have, its type does not have.** `ready` holds at least
   one item, `empty` has no error field, `no-matches` needs a filter. Then a
   contradiction does not compile.
3. **End the `switch` of a component with a `never` check.** `undefined` is a
   `ReactNode`, so a forgotten state compiles without it and shows nothing.
4. **Use this for a screen whose parts stand apart.** A region that stands alone
   takes Suspense and an error boundary ([async-rendering.md](async-rendering.md)):
   a boundary replaces the region, and cannot tell a badge outside of it.

## The six states

| State | When | It must not say |
| --- | --- | --- |
| `loading` | No answer and no error | "0", "nothing here" |
| `failed` | An error and no rows to keep | "nothing here" |
| `empty` | A whole answer without a filter has no items | "no matches" |
| `no-matches` | A whole answer for a filter has no items | "nothing yet" |
| `partial` | One page of more, a total that is not known, a source that failed | A total it does not know |
| `ready` | Every item that fits is on the screen | |

`partial` and `ready` also carry a `problem`: the last refetch failed, and the
rows stay.

## What a screen may claim

1. **Absence needs a whole answer.** "No subjects yet" is true only without a
   filter, without an error and with every source heard. `data ?? []` breaks
   this: a request that has not answered looks like an empty list.
2. **The answer says what it covers.** `total` (or `null`) and the names of the
   sources that failed belong in the response. A client that gets a bare array of
   20 cannot know whether there are 21.
3. **A part says that it is a part:** "20 of 120", "20+", "Not loaded: Archive".
   With a failed source the total is not known either, whatever the server sent.
4. **Zero is "0", unknown is no number.** `count ?? 0` turns "not known" into a
   false zero. In a table an unknown value is a dash with a text for screen
   readers.
5. **A count under a filter says so:** "3 found". A badge in the navigation that
   must keep the number of all needs that number in the answer.

## What the query reports

Run with TanStack Query 5.109.0:

| Moment | `status` | `data` | `error` |
| --- | --- | --- | --- |
| A refetch failed | `"error"` | The old answer | The error |
| The retry after it runs | `"error"` | The old answer | The error |
| Another key loads, with `placeholderData` | `"success"` | The answer of the **last** key | `null` |
| That key failed | `"error"` | `undefined` | The error |

1. **`if (isError) return <Failed />` before `data` throws good rows away.** Ask
   for rows first.
2. **Placeholder rows belong to the last filter.** Words made from the search
   field describe rows that are not there yet. Store the filter in the answer,
   and make the words from it.
3. **`keepPreviousData` keeps the rows of another user too.** Compare the user in
   the key of the previous query, as `subject-page.ts` does.
4. **Offline, a first load waits without an end.** `fetchStatus` is `"paused"`: say
   that there is no connection.

## What each state shows

1. **Loading: a skeleton with the geometry of the content,** or the page jumps. A row
   that holds a no-break space is as high as a real row in every font size;
   a height in pixels is not. It is `aria-hidden`; the status line says "Loading".
2. **Empty: what will be here, and the one action that starts it.** No table
   header over nothing, no counts of examples.
3. **No matches: the filter in words, and a button that clears it.** An offer to
   create the first item is wrong here: there may be hundreds.
4. **An error says what happened and what to do:** "The server could not be reached.
   Check your connection and try again." Not "Something went wrong", no
   apology, no status code alone. A 403 does not go away by trying again: name who
   can help.
5. **Old rows after a failed refetch: the rows, and an alert** that they may be out of
   date.
6. **The status line is one `<output>` that is always on the page.** It is the
   visible sentence and the announcement, after a pause in the typing
   ([../accessibility/patterns.md](../accessibility/patterns.md), "Results that
   change while the user types").
7. **Move the focus before a button removes itself.** "Try again" and "Clear the
   search" disappear when they work: the focus goes to the headline and to the
   search field.

## Buttons that wait or refuse

1. **A loading button keeps its width.** A label that changes from "Save" to
   "Saving" moves its neighbours, and a second click hits another button. Put
   both labels into one grid cell; the hidden one keeps the room and is not part of
   the name:

   ```css
   .swap { display: inline-grid; }
   .swap > * { grid-area: 1 / 1; }
   .swap > [data-shown="false"] { visibility: hidden; }
   ```

   ```tsx
   <button type="submit" className={styles.swap} aria-disabled={pending}>
     <span data-shown={!pending}>Save</span>
     <span data-shown={pending}>Saving</span>
   </button>
   ```

   `aria-disabled` stops neither a click nor Enter: the handler returns at once while
   `pending` is true, or a double click saves twice.

2. **A control that is not available says why,** in a sentence next to it that
   `aria-describedby` names. A tooltip on a `disabled` button never opens for the
   keyboard. When `disabled` and when `aria-disabled`:
   [../accessibility/patterns.md](../accessibility/patterns.md), "A button that is
   busy or not available".

## What the laws check

`templates/react/screen-state.test.ts` runs for every answer and every state of the
request, each law with the fault it catches: all parts name one number, no
row is lost, absence is said exactly when it is known, a filter is named, a part never
passes as the whole, an error is always shown. Keep them when the words change. A new
state starts in the type, and the compiler lists the places that must answer.

To see the states in the running page, with a slow, a failed and an empty answer and without
a server, run one command: [../methodology/page-check.md](../methodology/page-check.md).
