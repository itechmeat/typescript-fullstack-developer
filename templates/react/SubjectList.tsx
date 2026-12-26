/**
 * Template: a screen region that loads server data, the default way.
 *
 * The pattern:
 * 1. `useSuspenseQuery` reads the data; `data` is never undefined, so the
 *    component has no loading or error branches.
 * 2. `Suspense` above it shows the loading state; `ErrorBoundary` above that
 *    shows the failure with a retry. Both sit where the region starts.
 * 3. The search box stays responsive with `useDeferredValue`: typing
 *    updates the input at once, the list re-renders with the deferred value,
 *    and the old list stays on screen (dimmed) while the new one loads,
 *    instead of the fallback replacing it on every keystroke.
 * 4. Keys are the ids from the data. The loading and empty states are text in
 *    an `<output>` (role `status`), the failure is an alert. An `<output>` that
 *    enters the page with its text is often not announced: where the user must
 *    hear it, keep an empty one outside the boundary and fill it.
 *
 * SUBJECT: the region. Reading: references/react/data-fetching.md,
 * references/react/async-rendering.md, references/react/accessibility.md
 * Checked against React 19.3.1 and @tanstack/react-query 5.108.10.
 */

import { useQueryErrorResetBoundary, useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useDeferredValue, useId, useState } from "react";

import { ErrorBoundary, type FallbackProps } from "./ErrorBoundary.tsx";
import { subjectListOptions } from "./subject-queries.ts";

import styles from "./subject-list.module.css";

// SUBJECT -------------------------------------------------------------------

interface SubjectListProps {
  /** Whose subjects: a part of the key in the cache. */
  readonly userId: string;
  readonly filter: string;
}

export function SubjectList({ userId, filter }: SubjectListProps) {
  const { data: subjects } = useSuspenseQuery(subjectListOptions(userId, filter));
  if (subjects.length === 0)
    return (
      <p>
        <output>
          {filter.trim() === "" ? "No subjects yet." : "No subjects match this search."}
        </output>
      </p>
    );
  return (
    <ul className={styles.list}>
      {subjects.map((subject) => (
        <li key={subject.id}>{subject.name}</li>
      ))}
    </ul>
  );
}

// The fallback of the error boundary, a render prop. It uses nothing from
// SubjectSearch, so it is declared outside it.
function loadFailed({ reset }: FallbackProps) {
  return (
    <div role="alert">
      <p>The subjects could not be loaded.</p>
      <button type="button" onClick={reset}>
        Try again
      </button>
    </div>
  );
}

export function SubjectSearch({ userId }: Pick<SubjectListProps, "userId">) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const { reset } = useQueryErrorResetBoundary();
  const stale = query !== deferredQuery;

  return (
    <section aria-labelledby={`${inputId}-heading`}>
      <h2 id={`${inputId}-heading`}>Subjects</h2>
      <label htmlFor={inputId}>Search</label>
      <input
        id={inputId}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <ErrorBoundary resetKeys={[userId, deferredQuery]} onReset={reset} fallback={loadFailed}>
        <Suspense
          fallback={
            <p>
              <output>Loading subjects</output>
            </p>
          }
        >
          <div className={stale ? styles.stale : undefined} aria-busy={stale}>
            <SubjectList userId={userId} filter={deferredQuery} />
          </div>
        </Suspense>
      </ErrorBoundary>
    </section>
  );
}
