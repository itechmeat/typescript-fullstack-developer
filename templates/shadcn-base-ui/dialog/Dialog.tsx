/**
 * Template: the overlay component. The shadcn Dialog anatomy and API (flat
 * named parts, `DialogContent` that brings its own portal, backdrop and
 * close button) on the Base UI Dialog parts, styled by a CSS Module.
 *
 * Base UI gives: the portal, a focus trap while open, focus to the first
 * tabbable element on open and back to the trigger on close, Escape and
 * outside press to close, scroll lock, `role="dialog"` named by the title
 * and described by the description, and the `data-starting-style` and
 * `data-ending-style` attributes that dialog.module.css animates.
 *
 * Every dialog needs a `DialogTitle`: it is the accessible name. Hide it
 * visually only with the `srOnly` prop, never by leaving it out.
 *
 * SUBJECT: the parts a product needs (drop DialogFooter if unused) and the
 * label of the close button. Reading: references/shadcn-base-ui/overlays.md
 * Checked against @base-ui/react 1.10.0, React 19.3.1, TypeScript 7.1.2.
 */
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import type { ComponentProps } from "react";

import { Button } from "../button/index.ts";
import { withClass } from "../class-name.ts";

import styles from "./dialog.module.css";

export type DialogProps = DialogPrimitive.Root.Props;
export type DialogOpenChangeHandler = NonNullable<DialogProps["onOpenChange"]>;

// The root renders no element, so it gets no data-slot and no class.
export function Dialog(props: DialogProps) {
  return <DialogPrimitive.Root {...props} />;
}

export function DialogTrigger(props: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export function DialogClose(props: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

/** For a layout DialogContent does not cover: portal, overlay and an own popup. */
export function DialogPortal(props: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal {...props} />;
}

export function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={withClass(styles.backdrop, className)}
      {...props}
    />
  );
}

export type DialogContentProps = DialogPrimitive.Popup.Props & {
  /** Renders the corner close button. Default true, as in shadcn. */
  readonly showCloseButton?: boolean | undefined;
};

export function DialogContent({
  className,
  children,
  showCloseButton = true,
  ...props
}: DialogContentProps) {
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={withClass(styles.popup, className)}
        {...props}
      >
        {children}
        {showCloseButton ? (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            className={styles.close}
            // SUBJECT: the label is the button's only name.
            aria-label="Close"
            render={<Button variant="ghost" size="icon" />}
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            >
              <path d="m4 4 8 8m-8 0 8-8" />
            </svg>
          </DialogPrimitive.Close>
        ) : null}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="dialog-header" className={withClass(styles.header, className)} {...props} />
  );
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="dialog-footer" className={withClass(styles.footer, className)} {...props} />
  );
}

export type DialogTitleProps = DialogPrimitive.Title.Props & {
  /** Keeps the title as the accessible name but hides it from sight. */
  readonly srOnly?: boolean | undefined;
};

export function DialogTitle({ className, srOnly = false, ...props }: DialogTitleProps) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={withClass(srOnly ? styles.srOnly : styles.title, className)}
      {...props}
    />
  );
}

export function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={withClass(styles.description, className)}
      {...props}
    />
  );
}
