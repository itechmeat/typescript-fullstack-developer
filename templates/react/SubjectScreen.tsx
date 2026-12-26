/**
 * Template: a whole screen that shows data and cannot contradict itself. The
 * headline, the badge in the navigation, the status line and the body all read
 * one state and one summary (screen-state.ts).
 *
 * When to use it: parts outside of the list speak about the list. For a region
 * that stands alone, SubjectList.tsx with Suspense and a boundary is shorter.
 * Here it is `useQuery`, because the headline and the badge are on the page
 * before there is data, and stay when a refetch fails.
 *
 * What it does for people:
 * 1. One `<output>` is on the page from the start and only its text changes,
 *    so a screen reader announces loading, the number of results and "no
 *    matches". The filter follows a pause in the typing, not each key.
 * 2. A failure is an alert that says what happened and what to do. "Try again"
 *    and "Clear the search" go away when they work, so the focus moves first:
 *    to the headline, and to the search field.
 * 3. An empty screen offers the first step, a filtered one a way out.
 * 4. The skeleton is hidden from screen readers; the status line speaks.
 *
 * SUBJECT: the row, the links and the sentences. In an app with a router the
 * filter lives in the URL. Reading: references/react/screen-states.md,
 * references/react/accessibility.md
 * Checked against React 19.3.1 and @tanstack/react-query 5.108.10.
 */

import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";

import { HttpError } from "./fetch-json.ts";
import {
  screenState,
  summarize,
  toFilter,
  type ScreenState,
  type Summary,
} from "./screen-state.ts";
import { subjectPageOptions } from "./subject-page.ts";
import type { Subject } from "./subject-queries.ts";

import listStyles from "./subject-list.module.css";
import styles from "./subject-screen.module.css";

const TYPING_PAUSE_MS = 300;

// SUBJECT -------------------------------------------------------------------

/** What happened, and what the reader can do about it. */
function explain(error: Error): string {
  if (error instanceof HttpError && error.status === 403)
    return "Your account may not see these subjects. Ask the owner for access.";
  if (error instanceof HttpError)
    return "The server could not send the subjects. Try again in a minute.";
  if (error instanceof TypeError)
    return "The server could not be reached. Check your connection and try again.";
  return "The answer of the server could not be read. Reload the page.";
}

/** The same request gives the same answer: a retry would only disappoint. */
function isFinal(error: Error): boolean {
  return error instanceof HttpError && error.status === 403;
}

function SubjectNavLink({ badge }: Pick<Summary, "badge">) {
  return (
    <a href="/subjects" aria-current="page">
      Subjects
      {badge !== null && (
        <>
          {" "}
          <span className={styles.badge}>{badge}</span>
        </>
      )}
    </a>
  );
}

const SKELETON_ROWS = ["first", "second", "third"];

function Skeleton() {
  return (
    <ul className={listStyles.list} aria-hidden="true">
      {SKELETON_ROWS.map((row) => (
        <li key={row} className={styles.skeleton}>
          {"\u00A0"}
        </li>
      ))}
    </ul>
  );
}

// ----------------------------------------------------------------------------

interface ProblemProps {
  readonly error: Error;
  readonly retrying: boolean;
  readonly onRetry: () => void;
  /** Said first when rows are still on the screen. */
  readonly lead?: string;
}

function Problem({ error, retrying, onRetry, lead = "" }: ProblemProps) {
  return (
    <div role="alert">
      <p>{`${lead}${explain(error)}`}</p>
      {!isFinal(error) && (
        <button type="button" aria-disabled={retrying} onClick={() => !retrying && onRetry()}>
          Try again
        </button>
      )}
    </div>
  );
}

function ClearSearch({ onClear }: { readonly onClear: () => void }) {
  return (
    <button type="button" onClick={onClear}>
      Clear the search
    </button>
  );
}

interface ScreenBodyProps {
  readonly state: ScreenState<Subject>;
  /** The filter that was asked for; the rows may still belong to the last one. */
  readonly filter: string | null;
  readonly onRetry: () => void;
  readonly onClear: () => void;
}

function ScreenBody({ state, filter, onRetry, onClear }: ScreenBodyProps) {
  switch (state.kind) {
    case "loading":
      return <Skeleton />;
    case "failed":
      return <Problem error={state.error} retrying={state.retrying} onRetry={onRetry} />;
    case "empty":
      return <a href="/subjects/new">Create the first subject</a>;
    case "no-matches":
      return <ClearSearch onClear={onClear} />;
    case "partial":
    case "ready": {
      const { items, problem, refreshing } = state;
      const stale = state.filter !== filter;
      const partFailed = state.kind === "partial" && state.failedParts.length > 0;
      return (
        <>
          {problem !== null && (
            <Problem
              lead="The list may be out of date. "
              error={problem}
              retrying={refreshing}
              onRetry={onRetry}
            />
          )}
          {(partFailed || items.length === 0) && problem === null && (
            <button
              type="button"
              aria-disabled={refreshing}
              onClick={() => !refreshing && onRetry()}
            >
              {partFailed ? "Load the missing parts" : "Ask again"}
            </button>
          )}
          {items.length === 0 && state.filter !== null && <ClearSearch onClear={onClear} />}
          {items.length > 0 && (
            <ul
              className={stale ? `${listStyles.list} ${listStyles.stale}` : listStyles.list}
              aria-busy={stale}
            >
              {items.map((subject) => (
                <li key={subject.id}>{subject.name}</li>
              ))}
            </ul>
          )}
        </>
      );
    }
    default: {
      // `undefined` is a ReactNode: without this line a forgotten case shows nothing.
      const unhandled: never = state;
      return unhandled;
    }
  }
}

export function SubjectScreen({ userId }: { readonly userId: string }) {
  const id = useId();
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<string | null>(null);
  const headline = useRef<HTMLHeadingElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const pause = useRef<ReturnType<typeof setTimeout>>(undefined);

  const query = useQuery(subjectPageOptions(userId, filter));
  const state = screenState(query);
  const summary = summarize(state);

  function type(next: string) {
    setText(next);
    clearTimeout(pause.current);
    pause.current = setTimeout(() => setFilter(toFilter(next)), TYPING_PAUSE_MS);
  }

  function clear() {
    clearTimeout(pause.current);
    setText("");
    setFilter(null);
    search.current?.focus();
  }

  function retry() {
    headline.current?.focus();
    void query.refetch();
  }

  return (
    <>
      <nav aria-label="Main">
        <SubjectNavLink badge={summary.badge} />
      </nav>
      <main aria-labelledby={`${id}-headline`}>
        <h1 id={`${id}-headline`} ref={headline} tabIndex={-1}>
          {summary.headline}
        </h1>
        <label htmlFor={`${id}-search`}>Search</label>
        <input
          id={`${id}-search`}
          ref={search}
          type="search"
          value={text}
          onChange={(event) => type(event.target.value)}
        />
        <p>
          <output>{summary.status}</output>
        </p>
        <ScreenBody state={state} filter={filter} onRetry={retry} onClear={clear} />
      </main>
    </>
  );
}
