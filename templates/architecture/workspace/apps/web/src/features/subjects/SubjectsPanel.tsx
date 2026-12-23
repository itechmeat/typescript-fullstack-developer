/**
 * Template: one region of a page that owns its data. It reads through the
 * query module and renders; it builds no key and calls no `fetch`.
 *
 * How to adapt: replace SUBJECT and take the controls from the component
 * library of the project (the topic shadcn-base-ui).
 * Reading: references/react/data-fetching.md, references/react/events-and-forms.md
 */
import { useQueryErrorResetBoundary, useSuspenseQuery } from "@tanstack/react-query";
import { Suspense, useActionState, useId } from "react";

import { ErrorBoundary, type FallbackProps } from "../../shared/ErrorBoundary.tsx";
import { createFailureText, subjectListOptions, useCreateSubject } from "./subject-queries.ts";

// SUBJECT ----------------------------------------------------------------------

function SubjectItems() {
  const { data } = useSuspenseQuery(subjectListOptions());
  if (data.subjects.length === 0) return <p>No subjects yet.</p>;
  return (
    <ul>
      {data.subjects.map((subject) => (
        <li key={subject.id}>{subject.name}</li>
      ))}
    </ul>
  );
}

function NewSubjectForm() {
  const inputId = useId();
  const errorId = useId();
  const { mutateAsync } = useCreateSubject();
  // React resets the field after every action, so a refused name comes back as its default.
  const [state, submit, pending] = useActionState(
    async (_previous: { name: string; failure: string }, form: FormData) => {
      const entry = form.get("name");
      const name = typeof entry === "string" ? entry : "";
      try {
        await mutateAsync({ name });
        return { name: "", failure: "" };
      } catch (error) {
        return { name, failure: createFailureText(error) };
      }
    },
    { name: "", failure: "" },
  );
  return (
    <form action={submit}>
      <label htmlFor={inputId}>Name</label>
      <input
        id={inputId}
        name="name"
        required
        maxLength={80}
        defaultValue={state.name}
        readOnly={pending}
        aria-describedby={errorId}
      />
      <button
        type="submit"
        aria-disabled={pending}
        onClick={(event) => pending && event.preventDefault()}
      >
        Add
      </button>
      <p id={errorId} role="alert">
        {state.failure}
      </p>
    </form>
  );
}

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

export function SubjectsPanel() {
  const headingId = useId();
  const { reset } = useQueryErrorResetBoundary();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>Subjects</h2>
      <NewSubjectForm />
      <ErrorBoundary onReset={reset} fallback={loadFailed}>
        <Suspense fallback={<output>Loading subjects</output>}>
          <SubjectItems />
        </Suspense>
      </ErrorBoundary>
    </section>
  );
}
