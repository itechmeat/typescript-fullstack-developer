/**
 * Template: turns a Zod error into the `errors` object of the Base UI
 * `<Form>`, so a schema that refuses a value shows its message under the
 * field that holds the value.
 *
 * Base UI matches each key to the `name` of a `<Field.Root>` and clears the
 * message once that field's value changes; until then the form refuses every
 * submit. A field whose name is a path ("address.city") gets the issues of
 * that path. `onFormSubmit` gives flat values, so build the nested object
 * before the parse: `{ address: { city: values["address.city"] } }`. An issue
 * with an empty path belongs to no field: it comes back in `formErrors` for a
 * message above the form.
 *
 * `z.flattenError(error).fieldErrors` keeps only the first key of a path, so
 * a nested field would get no message.
 *
 * Reading: references/shadcn-base-ui/forms.md
 * Checked against zod 4.6.7 and @base-ui/react 1.10.0.
 */
import type { z } from "zod";

/** The shape of the `errors` prop of Base UI's `<Form>`. */
export type FormErrors = Record<string, string | string[]>;

export interface MappedErrors {
  readonly fieldErrors: FormErrors;
  readonly formErrors: readonly string[];
}

export function toFormErrors(error: z.ZodError): MappedErrors {
  // A Map, because a path such as "constructor" is an inherited member of an object.
  const fieldErrors = new Map<string, string[]>();
  const formErrors: string[] = [];
  for (const issue of error.issues) {
    if (issue.path.length === 0) {
      formErrors.push(issue.message);
      continue;
    }
    const name = issue.path.map(String).join(".");
    fieldErrors.set(name, [...(fieldErrors.get(name) ?? []), issue.message]);
  }
  return { fieldErrors: Object.fromEntries(fieldErrors), formErrors };
}
