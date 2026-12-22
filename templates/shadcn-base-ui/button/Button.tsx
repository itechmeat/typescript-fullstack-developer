/**
 * Template: the simple component. The shadcn Button anatomy, API and
 * behaviour on the Base UI Button part, styled by a CSS Module over tokens.
 *
 * What it keeps from shadcn: the variants (default, outline, secondary,
 * ghost, destructive, link), the sizes, `data-slot="button"`, and a link
 * that looks like a button. What it changes: variants are `data-variant`
 * and `data-size` attributes that the CSS Module selects, not generated
 * class strings.
 *
 * A link is `ButtonLink`, a plain `<a>` with the same look. Never
 * `<Button render={<a />} nativeButton={false}>`: Base UI's Button always
 * sets `role="button"`, and the link is then announced as a button.
 *
 * Base UI gives: a native `<button type="button">`, `data-disabled`,
 * `focusableWhenDisabled` for a disabled button that stays in the tab order
 * (a busy submit button), and button keyboard behaviour when `render` swaps
 * the element for another non-link tag (`nativeButton={false}`).
 *
 * SUBJECT: the variant and size lists in button-variants.ts, and the
 * matching blocks in button.module.css.
 * Reading: references/shadcn-base-ui/component-anatomy.md
 * Checked against @base-ui/react 1.10.0, React 19.3.1, TypeScript 7.1.2.
 */
import { Button as ButtonPrimitive } from "@base-ui/react/button";
import type { ComponentProps } from "react";

import { withClass } from "../class-name.ts";
import type { ButtonSize, ButtonVariant } from "./button-variants.ts";

import styles from "./button.module.css";

export type ButtonProps = ButtonPrimitive.Props & {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
};

export function Button({
  variant = "default",
  size = "default",
  className,
  ...props
}: ButtonProps) {
  return (
    <ButtonPrimitive
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={withClass(styles.root, className)}
      {...props}
    />
  );
}

export type ButtonLinkProps = ComponentProps<"a"> & {
  readonly variant?: ButtonVariant | undefined;
  readonly size?: ButtonSize | undefined;
};

/** A link with the look of a button. It keeps the link role, `href` and middle click. */
export function ButtonLink({
  variant = "default",
  size = "default",
  className,
  children,
  ...props
}: ButtonLinkProps) {
  return (
    <a
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={withClass(styles.root, className)}
      {...props}
    >
      {children}
    </a>
  );
}
