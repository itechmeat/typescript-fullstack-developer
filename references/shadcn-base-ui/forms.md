# Forms, fields and validation

Read this when building a form from Base UI parts: labels, descriptions,
native and custom validation, schema errors, server errors, and how
selects, checkboxes and radios take part. Checked against
`@base-ui/react` 1.10.0 and Zod 4.6.7 in Chromium. Schemas themselves are
the topic `zod`; React actions are the topic `react`.

## Contents

- The parts
- Naming every control
- Values and submission
- Validation, in order
- Showing errors
- Schema errors with Zod
- Server errors
- Groups: fieldsets, checkboxes, radios
- Mistakes

## The parts

| Part | Job |
| --- | --- |
| `Form` | A `<form>` that collects values, takes external `errors`, focuses the first invalid field on submit |
| `Field.Root` | One field: its `name`, `validate`, `validationMode`, and the state its parts share |
| `Field.Label` | The label, tied to the control |
| `Field.Control` | A text input; other controls (`Select`, `Checkbox`, `Switch`, `NumberField`) sit in the root instead |
| `Field.Description` | Help text, added to the control's description |
| `Field.Error` | The message while the field is invalid |
| `Fieldset.Root`, `Fieldset.Legend` | A group with a legend |
| `Field.Item` | One option of a checkbox or radio group, with its own label |

`templates/shadcn-base-ui/field/Field.tsx` wraps them with shadcn names
(`Field`, `FieldLabel`, `FieldControl`, `FieldDescription`, `FieldError`).
The shadcn `field` registry item renders plain elements and expects errors
passed in by hand; the Base UI parts do the wiring, so the rewrite keeps
the names and replaces the insides.

## Naming every control

1. **Text, number, password, OTP, autocomplete, combobox input, checkbox,
   radio, switch:** `Field.Label`, or a native `<label>`. A checkbox,
   radio or switch may sit inside its `Field.Label`.
2. **Select:** a `Field.Label` in the same `Field.Root` was checked to name
   the trigger (`aria-labelledby`), and `Select.Label` does the same
   without a field. Use `FieldLabel` in forms, so every control is labelled
   the same way.
3. **Slider:** `Slider.Label`; a range slider also needs an `aria-label`
   on each thumb.
4. **No visible label:** `aria-label` on the control itself.

`Field.Description` and the shown `Field.Error` become the control's
accessible description; the test in the template checks both.

## Values and submission

1. **`name` goes on `Field.Root`.** The control inside, including a select
   or a checkbox that renders a hidden input, then submits under that name.
   A select's chosen value was checked to arrive as `{ fruit: "pear" }`.
2. **`onFormSubmit(values, details)`** gets the values as an object and
   calls `preventDefault()` itself. It runs only after native constraints
   and synchronous `validate` functions have passed. Use it with a schema.
3. **`onSubmit`** is the native event, for sending `FormData` as it is;
   call `event.preventDefault()` yourself.
4. **`action`** takes a React action; with `useActionState` the returned
   errors go to `errors` (Server errors).
5. **Submit buttons need `type="submit"`.** The Base UI `Button` renders
   `type="button"` by default, unlike a bare `<button>`.

## Validation, in order

1. **Native constraints first**: `required`, `minLength`, `maxLength`,
   `pattern`, `type="email"`, `min`, `max`, `step` on the control. The
   browser writes the message, in the user's language.
2. **`validate(value, formValues)` on `Field.Root`** runs on submit also when
   a native constraint fails, so it must accept an empty or malformed value;
   its message replaces the browser's. Return a message, an array of messages,
   or `null` for valid. It may be async, but the submit does not wait for it:
   repeat that check in `onFormSubmit` or on the server.
   `validationDebounceTime` debounces it.
3. **When**: `validationMode` on `Form` or `Field.Root`. The default
   `onSubmit` validates on submit and then re-validates an invalid field on
   every change; `onBlur` and `onChange` validate earlier. A field's mode
   wins over the form's.
4. **Focus moves to the first invalid field** on submit (checked), so the
   form needs no code for it.

While a field is invalid the control has `aria-invalid="true"` and the
field parts have `[data-invalid]`; `[data-touched]`, `[data-dirty]`,
`[data-filled]`, `[data-focused]` describe the interaction. Style errors
from `[data-invalid]` (styling.md).

## Showing errors

Checked in 1.10.0:

| Error parts in the field | Native error shown | `validate` or `errors` message shown |
| --- | --- | --- |
| `<Field.Error />` | Yes, the browser's text | Yes |
| `<Field.Error match="valueMissing">Own text</Field.Error>` | Own text, only for that case | No |
| `<Field.Error match="customError" />` | No | A message of `validate`: yes. `errors` from `Form`: no, it is not a custom error |
| `<Field.Error match />` | Yes, for every invalid case | Yes |

The default: **one `FieldError` without `match` per field.** It shows
whatever made the field invalid. To replace the browser's text for one
constraint, move that rule into the schema or `validate` and drop the
native attribute; adding a `match` part next to the plain one shows both
messages for that case.

## Schema errors with Zod

Parse in `onFormSubmit`, map the issues to field names, and give them to
`errors`:

```tsx
const [errors, setErrors] = useState<FormErrors>({});

<Form
  errors={errors}
  onFormSubmit={(values) => {
    const parsed = invite.safeParse(values);
    if (!parsed.success) {
      setErrors(toFormErrors(parsed.error).fieldErrors);
      return;
    }
    setErrors({});
    onInvite(parsed.data);
  }}
>
```

1. **`toFormErrors`** (`templates/shadcn-base-ui/form-errors.ts`) joins
   each issue's path with dots, so a field named `address.city` gets its
   message. `z.flattenError(error).fieldErrors`, which the Base UI page
   shows, keeps only the first key of a path, and nested fields get none.
   **The values arrive flat**, `{ "address.city": "Oslo" }`: build the object a
   nested schema expects before the parse,
   `safeParse({ address: { city: values["address.city"] } })`. Otherwise it
   refuses every value, and the issue lands on `address`, which no field shows.
2. **Issues without a path** (a refinement on the whole object without
   `path`) come back as `formErrors`; show them above the submit button in
   a `role="alert"` element.
3. **Values arrive as strings** from text inputs. Coercion belongs to the
   schema (topic `zod`), not to the form.
4. A message from `errors` is cleared as soon as that field's value
   changes (checked). Until then the form refuses every submit: when the
   message depends on another field, or the same values may pass on a retry,
   clear it yourself with `setErrors({})`.

## Server errors

The same `errors` prop takes the answer of the server, keyed by field
name: `{ promoCode: "This code has expired" }`. With a React action:

```tsx
const [state, formAction] = useActionState(submit, { errors: {} });
<Form action={formAction} errors={state.errors}>...</Form>
```

React resets uncontrolled fields after the action, also on an error: return the
submitted values in the state and pass them as `defaultValue`.

Map the server's error shape to field names in one place, next to the API
client, so the form receives the same `FormErrors` type from both sources.

## Groups: fieldsets, checkboxes, radios

```tsx
<Field name="storage">
  <Fieldset.Root render={<RadioGroup />}>
    <Fieldset.Legend>Storage type</Fieldset.Legend>
    <Field.Item>
      <Field.Label><Radio.Root value="ssd" /> SSD</Field.Label>
    </Field.Item>
    <Field.Item>
      <Field.Label><Radio.Root value="hdd" /> HDD</Field.Label>
    </Field.Item>
  </Fieldset.Root>
</Field>
```

1. The group's label is the `Fieldset.Legend`; `Fieldset.Root` renders the
   group component through `render`.
2. Each option is a `Field.Item` with its own label (and description).
3. `name` stays on the outer `Field.Root`.

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| A select labelled by a loose text next to it | The trigger has no accessible name | `FieldLabel` in the same field |
| `match="customError"` for schema messages | Nothing shows | `FieldError` without `match` |
| `z.flattenError` for nested names, or flat values into a nested schema | Nested fields get no message | `toFormErrors`; build the nested object first |
| `useEffect` to focus the first error | Base UI already does it | Nothing |
| `<Button>` as submit without `type` | It renders `type="button"`; nothing submits | `type="submit"` |
