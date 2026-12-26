# Events, forms and actions

Read this when handling user events, building a form, submitting data,
showing pending or optimistic state, or reviewing form code. Checked
against React 19.3.1, `@types/react` 19.3.4, TanStack Query 5.108.10 and
Zod 4.6.7. The full pattern is `templates/react/SubjectForm.tsx` with its
test.

## Contents

- Event handlers
- Typing events
- The default form
- Validation and errors
- Pending, reset and optimistic state
- Actions outside forms
- Controlled inputs

## Event handlers

1. **Side effects of a user action live in its handler.** Send the
   request, show the toast, move focus, write the analytics event in the
   handler of the click or the submit, not in an effect that watches a
   flag.
2. **Pass the function, do not call it.** `onClick={save}` or
   `onClick={() => save(id)}`. `onClick={save()}` runs during render.
3. **Name props `on...` and handlers `handle...` only when it helps
   reading.** A prop says what happened (`onRemove`); the parent decides
   what to do.
4. **Events bubble through the React tree**, including out of portals.
   Call `event.stopPropagation()` only with a reason in a comment: it also
   hides the event from analytics and outside-click handlers.
5. **Read the latest state in the handler, not a copy.** A handler sees
   the state of the render it was created in. When it must use a value
   that changes later (in a timeout), compute the next value with an
   updater, or keep the latest in a ref set from an effect.

## Typing events

Type the parameter when the handler is defined apart from the JSX;
inline handlers get the type from the prop.

| Handler | Type in `@types/react` 19.3 |
| --- | --- |
| `onChange` of an input | `ChangeEvent<HTMLInputElement>`; `event.target.value` is a string |
| `onSubmit` of a form | `SubmitEvent<HTMLFormElement>`; `event.submitter` names the button |
| `onClick` | `MouseEvent<HTMLButtonElement>` |
| `onKeyDown` | `KeyboardEvent<HTMLElement>`; compare `event.key` |

The event types are imported from `react`, not the DOM globals of the
same names. 19.3 added the submitter to submit events.

## The default form

`<form action={fn}>` with uncontrolled inputs and `useActionState`.

```tsx
const [state, formAction, isPending] = useActionState(
  async (previous: FormState, formData: FormData): Promise<FormState> => {
    const parsed = NewSubject.safeParse({ name: formData.get("name") });
    if (!parsed.success) return { ...previous, errors: z.flattenError(parsed.error).fieldErrors };
    await createSubject.mutateAsync(parsed.data);
    return initialState;
  },
  initialState,
);
return <form action={formAction}>...</form>;
```

1. **React runs the action in a transition.** It passes the `FormData`,
   tracks pending state, keeps the page interactive and queues several
   submissions in order; each call receives the result of the previous.
2. **`useActionState` returns `[state, dispatch, isPending]`.** The state
   is whatever the action returned last: field errors, a message, the
   values to show again. One state type for every outcome.
3. **Inputs are uncontrolled.** Give each a `name` and read it from
   `FormData`. No `useState` per field and no render per key press.
4. **No `onSubmit` with `preventDefault` and `fetch`** for a plain
   submit. The action prop does the same with pending state and reset.
5. **A thrown error inside the action** cancels the queued actions and
   goes to the nearest error boundary. Turn expected failures (refused
   input, a 409, a 503) into returned state; let only bugs throw.
6. **The parsing schema is shared with the server** (the topic `zod`).
   The client check is for fast feedback; the server checks again.

## Validation and errors

1. Validate in the action, on submit. Showing an error on every key press
   before the first submit tells the user they are wrong while they type.
2. Return field errors keyed by field name, plus one message for the
   form.
3. Tie each error to its input with `aria-describedby` and set
   `aria-invalid`; put the form message in an `<output>` (role `status`) that
   exists before the message appears. See
   [accessibility.md](accessibility.md).
4. `noValidate` on the form when the schema is the validator, so the
   browser's bubbles do not compete with the messages. Keep `type`,
   `required` and `autoComplete` on inputs for the keyboard and autofill.
   Which attributes a field needs on a phone:
   `references/css/touch-and-scroll.md`; why a number field hides what it
   cannot read: [locale-and-formatting.md](locale-and-formatting.md).

## Pending, reset and optimistic state

1. **Pending inside the form:** `useFormStatus()` from `react-dom`, called
   in a component rendered inside the `<form>`. Called in the component
   that renders the form, it reports nothing. The submit button of the
   template is that component.
2. **Keep the button focusable while pending.** `aria-disabled` and a
   guard in `onClick` instead of `disabled`: a focused button that
   becomes disabled loses focus, and a keyboard user starts over.
3. **Reset.** After an action that completes without throwing, React
   resets the uncontrolled fields of the form, also when the action
   returned errors. To keep what the user typed, return the values in the
   state and pass them to `defaultValue`; React applies the new defaults
   before the reset. Text typed while the action runs is deleted by the
   reset as well, so the inputs are `readOnly` for that time (`isPending`, the
   third value of `useActionState`). Two exceptions (run with 19.3.1): a
   `<select defaultValue>` falls back to its first option, so give it
   `key={state.value}` too; `readOnly` holds neither a checkbox nor a select, so a
   change made while the action runs is lost. `requestFormReset(form)` from `react-dom` asks for the same reset from
   a custom action.
4. **Optimistic UI:** `useOptimistic(value)` shows a temporary value while
   an action runs and drops it when the action ends; the real value comes
   from the query after invalidation. The setter must be called inside an
   action or transition, otherwise React warns and the optimistic value
   only flashes.
5. **With TanStack Query**, a mutation's own `isPending` is enough for a
   button outside a form. Do not keep both a mutation and a separate
   pending `useState`.

## Actions outside forms

1. A button that changes data without a form calls
   `startTransition(async () => { await mutation.mutateAsync(input); })`
   from `useTransition`, or just `mutation.mutate(input)` and reads
   `mutation.isPending`. Pick the mutation for server writes; use
   transitions for the UI update around them (see
   [async-rendering.md](async-rendering.md)).
2. `useFormState` from `react-dom` is the old name of `useActionState`.
   React 19.3 still exports it and warns in development that it was
   renamed.

## Controlled inputs

Make an input controlled (`value` plus `onChange`) only when the UI must
react to every change: a live search, a character counter, formatting as
the user types, a field that enables another.

1. A controlled input updates synchronously. Do not put its state
   update in a transition, or typing lags; defer the expensive part with
   `useDeferredValue` instead (see `templates/react/SubjectList.tsx`).
2. `value` without `onChange` makes a read-only field and a warning. Use
   `defaultValue` for an initial value of an uncontrolled field.
3. `value={undefined}` switches the input to uncontrolled. Keep the value
   a string; use `""` for empty.
4. For many controlled fields with cross-field rules, a reducer holds the
   draft (see [state.md](state.md)); for plain data entry, stay
   uncontrolled.
