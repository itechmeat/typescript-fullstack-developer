/**
 * Template: a form field. It keeps the shadcn part names (Field, FieldLabel,
 * FieldDescription, FieldError) and builds them on the Base UI Field parts,
 * not on plain elements.
 *
 * Why the Base UI parts: `Field.Root` ties the label to the control, puts
 * the description and the error into `aria-describedby`, sets
 * `aria-invalid`, runs native constraints (`required`, `minLength`, `type`)
 * and a `validate` function, takes server errors from `<Form errors>`, and
 * exposes `data-invalid`, `data-touched`, `data-dirty`, `data-focused` for the
 * CSS Module. Plain elements need all of that written by hand.
 *
 * SUBJECT: add parts the product needs (a fieldset with legend is
 * `Fieldset.Root` and `Fieldset.Legend`). Reading: references/shadcn-base-ui/forms.md
 * Checked against @base-ui/react 1.10.0, React 19.3.1, TypeScript 7.1.2.
 */
import { Field as FieldPrimitive } from "@base-ui/react/field";

import { withClass } from "../class-name.ts";

import styles from "./field.module.css";

export function Field({ className, ...props }: FieldPrimitive.Root.Props) {
  return (
    <FieldPrimitive.Root
      data-slot="field"
      className={withClass(styles.field, className)}
      {...props}
    />
  );
}

export function FieldLabel({ className, ...props }: FieldPrimitive.Label.Props) {
  return (
    <FieldPrimitive.Label
      data-slot="field-label"
      className={withClass(styles.label, className)}
      {...props}
    />
  );
}

/** The text input of a field. Native attributes (`type`, `required`, `minLength`) validate it. */
export function FieldControl({ className, ...props }: FieldPrimitive.Control.Props) {
  return (
    <FieldPrimitive.Control
      data-slot="field-control"
      className={withClass(styles.control, className)}
      {...props}
    />
  );
}

export function FieldDescription({ className, ...props }: FieldPrimitive.Description.Props) {
  return (
    <FieldPrimitive.Description
      data-slot="field-description"
      className={withClass(styles.description, className)}
      {...props}
    />
  );
}

/**
 * Shows the field's message while it is invalid. Without children it shows
 * the browser's message or the one from `validate` or `<Form errors>`. With
 * `match="valueMissing"` and children it shows that text for that case only.
 */
export function FieldError({ className, ...props }: FieldPrimitive.Error.Props) {
  return (
    <FieldPrimitive.Error
      data-slot="field-error"
      className={withClass(styles.error, className)}
      {...props}
    />
  );
}
