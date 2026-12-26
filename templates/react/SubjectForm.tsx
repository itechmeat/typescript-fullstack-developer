/**
 * Template: a form with a React 19 action, Zod validation, a TanStack Query
 * mutation and messages every user can perceive.
 *
 * The pattern:
 * 1. `<form action={formAction}>` with uncontrolled inputs. React runs the
 *    action in a Transition, passes `FormData`, tracks pending state and
 *    blocks nothing while it runs.
 * 2. `useActionState` keeps what the last submission produced: field errors,
 *    a form message, the values to keep. One state shape for every outcome.
 * 3. The schema is the one the server uses (topic `zod`); the server checks
 *    again, this check is for fast feedback only.
 * 4. React resets uncontrolled fields after an action that did not throw,
 *    also after a refused one. The refused values come back through
 *    `defaultValue`, so the user does not retype them. While the action runs
 *    the inputs are `readOnly`: the reset would delete what is typed then.
 * 5. Each input has a visible label; an error is tied to its input with
 *    `aria-describedby` and `aria-invalid`; the form message is a live region,
 *    an `<output>` (role `status`) that is rendered before it has text.
 * 6. The submit button reads the pending state with `useFormStatus` and
 *    stays focusable while pending (`aria-disabled`), so focus is not lost.
 *
 * SUBJECT: the fields. Reading: references/react/events-and-forms.md,
 * references/react/accessibility.md
 * Checked against React 19.3.1, @tanstack/react-query 5.108.10, Zod 4.6.7.
 */

import { useActionState, useId } from "react";
import { useFormStatus } from "react-dom";
import { z } from "zod";

import { HttpError } from "./fetch-json.ts";
import { NewSubject, useCreateSubject, type Subject } from "./subject-queries.ts";

// SUBJECT -------------------------------------------------------------------

interface FormState {
  readonly status: "idle" | "invalid" | "failed" | "saved";
  readonly message: string;
  readonly fieldErrors: { readonly name?: readonly string[] };
  readonly values: { readonly name: string };
}

const initialState: FormState = {
  status: "idle",
  message: "",
  fieldErrors: {},
  values: { name: "" },
};

function readValues(formData: FormData): FormState["values"] {
  const name = formData.get("name");
  return { name: typeof name === "string" ? name : "" };
}

/** Only a 4xx says that nothing was saved. After a lost answer or a 5xx a second try can save twice. */
function failureMessage(error: unknown): string {
  return error instanceof HttpError && error.status < 500
    ? "Saving failed. Try again."
    : "No clear answer came. It may be saved: check the list before you try again.";
}

// ----------------------------------------------------------------------------

function SubmitButton({ children }: { readonly children: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      aria-disabled={pending}
      onClick={(event) => pending && event.preventDefault()}
    >
      {pending ? "Saving" : children}
    </button>
  );
}

interface SubjectFormProps {
  readonly userId: string;
  readonly onCreated?: (subject: Subject) => void;
}

export function SubjectForm({ userId, onCreated }: SubjectFormProps) {
  const id = useId();
  const createSubject = useCreateSubject(userId);

  const [state, formAction, isPending] = useActionState(
    async (_previous: FormState, formData: FormData): Promise<FormState> => {
      const values = readValues(formData);
      const parsed = NewSubject.safeParse(values);
      if (!parsed.success) {
        return {
          status: "invalid",
          message: "Check the marked field.",
          fieldErrors: z.flattenError(parsed.error).fieldErrors,
          values,
        };
      }
      // `.catch` instead of try/catch: React Compiler 1.0.0 skips a component
      // whose try block holds `?.`, `??`, `&&` or a ternary.
      let message = "";
      const created = await createSubject.mutateAsync(parsed.data).catch((error: unknown) => {
        message = failureMessage(error);
        return null;
      });
      if (created === null) return { status: "failed", message, fieldErrors: {}, values };
      onCreated?.(created);
      return { ...initialState, status: "saved", message: `Saved ${created.name}.` };
    },
    initialState,
  );

  const nameError = state.fieldErrors.name?.[0];
  return (
    <form action={formAction} aria-labelledby={`${id}-title`} noValidate>
      <h2 id={`${id}-title`}>New subject</h2>
      <label htmlFor={`${id}-name`}>Name</label>
      <input
        id={`${id}-name`}
        name="name"
        autoComplete="off"
        defaultValue={state.values.name}
        readOnly={isPending}
        aria-invalid={nameError !== undefined}
        aria-describedby={nameError === undefined ? undefined : `${id}-name-error`}
      />
      {nameError !== undefined && <p id={`${id}-name-error`}>{nameError}</p>}
      <SubmitButton>Create</SubmitButton>
      <p>
        {/* Empty while saving: the same message a second time is then a change that is announced. */}
        <output>{isPending ? "" : state.message}</output>
      </p>
    </form>
  );
}
