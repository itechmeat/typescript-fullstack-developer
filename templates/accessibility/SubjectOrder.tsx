/**
 * Template: a list the user can put in order and remove from, without
 * dragging and without losing the focus.
 *
 * The pattern:
 * 1. Buttons move an item. WCAG 2.2 2.5.7 (AA) asks for a way without
 *    dragging; drag and drop may be added next to the buttons, not instead.
 * 2. The focus stays on the button that was pressed, so pressing it again
 *    moves the item further. At the end of the list the button turns
 *    `aria-disabled` and not `disabled`: a disabled button loses the focus.
 * 3. A removed item takes its focused button with it, and the focus falls to
 *    `body`. So the focus moves BEFORE the removal, to the
 *    "Remove" button of the next item, else of the previous one, else to
 *    the heading. No Effect and no timer: the target is on the page already.
 * 4. Every button names its item: "Remove Algebra", not three times "Remove".
 * 5. What happened is said in an `<output>` that is there before its text.
 *
 * 6. When the server decides about a removal, give `mayRemove`. Nothing moves
 *    until it has answered, and the focus is moved only when the removal would
 *    lose it: the user may have gone on in the meantime. The lists are changed
 *    by a function of the current list, since the one at the click is old.
 *
 * 7. A held Enter key repeats the click. With the focus on the next "Remove"
 *    it would empty the list, so the button ignores a repeated Enter, and
 *    the second click of a double click, which would hit the next item.
 *
 * SUBJECT: the item and the texts. Reading: references/accessibility/patterns.md
 * Checked against React 19.3.1 in Chromium.
 */

import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

// SUBJECT -------------------------------------------------------------------

export interface Subject {
  readonly id: string;
  readonly name: string;
}

interface SubjectOrderProps {
  readonly subjects: readonly Subject[];
  /** Gets the change as a function, as the setter of `useState` takes it. */
  readonly onChange: (change: (current: readonly Subject[]) => readonly Subject[]) => void;
  /** Asks the server. `false` and an error both keep the item. */
  readonly mayRemove?: (subject: Subject) => Promise<boolean>;
}

// ----------------------------------------------------------------------------

const removeButtonIn = (item: Element | null | undefined) =>
  item?.querySelector<HTMLButtonElement>("button[data-action=remove]");

export function SubjectOrder({ subjects, onChange, mayRemove }: SubjectOrderProps) {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [message, setMessage] = useState("");
  const [asking, setAsking] = useState<readonly string[]>([]);

  const move = (subject: Subject, from: number, to: number) => {
    if (to < 0 || to >= subjects.length) return;
    onChange((current) => {
      const at = current.findIndex(({ id }) => id === subject.id);
      const next = at + to - from;
      if (at === -1 || next < 0 || next >= current.length) return current;
      return current.toSpliced(at, 1).toSpliced(next, 0, subject);
    });
    setMessage(`${subject.name} is now ${to + 1} of ${subjects.length}.`);
  };

  const isAllowed = async (subject: Subject, ask: (subject: Subject) => Promise<boolean>) => {
    setAsking((ids) => [...ids, subject.id]);
    // The same text a second time would not be announced.
    setMessage("");
    let allowed = false;
    try {
      allowed = await ask(subject);
    } catch {
      // An error keeps the item.
    }
    setAsking((ids) => ids.filter((id) => id !== subject.id));
    return allowed;
  };

  // Takes the button and not the event: `event.currentTarget` is null after an `await`.
  const remove = async (button: HTMLButtonElement, subject: Subject) => {
    if (asking.includes(subject.id)) return;
    // Safari gives a clicked button no focus.
    button.focus();
    if (mayRemove !== undefined && !(await isAllowed(subject, mayRemove))) {
      setMessage(`${subject.name} could not be removed.`);
      return;
    }
    const item = button.closest("li");
    if (item?.contains(document.activeElement) === true) {
      const target =
        removeButtonIn(item?.nextElementSibling) ??
        removeButtonIn(item?.previousElementSibling) ??
        heading.current;
      target?.focus();
    }
    // At once: another removal of the same moment must not choose a button of this item.
    flushSync(() => onChange((current) => current.filter(({ id }) => id !== subject.id)));
    setMessage(`${subject.name} removed.`);
  };

  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} ref={heading} tabIndex={-1}>
        Order of subjects
      </h2>
      <ol>
        {subjects.map((subject, index) => (
          <li key={subject.id}>
            {subject.name}{" "}
            <button
              type="button"
              aria-label={`Move up ${subject.name}`}
              aria-disabled={index === 0}
              onClick={() => move(subject, index, index - 1)}
            >
              Move up
            </button>{" "}
            <button
              type="button"
              aria-label={`Move down ${subject.name}`}
              aria-disabled={index === subjects.length - 1}
              onClick={() => move(subject, index, index + 1)}
            >
              Move down
            </button>{" "}
            <button
              type="button"
              data-action="remove"
              aria-label={`Remove ${subject.name}`}
              aria-disabled={asking.includes(subject.id)}
              onKeyDown={(event) => event.repeat && event.key === "Enter" && event.preventDefault()}
              onClick={(event) => event.detail < 2 && void remove(event.currentTarget, subject)}
            >
              Remove
            </button>
          </li>
        ))}
      </ol>
      {subjects.length === 0 && <p>No subjects.</p>}
      <p>
        <output>{message}</output>
      </p>
    </section>
  );
}
