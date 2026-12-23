/**
 * Template: two gaps in the React types, closed for a project that styles
 * with custom properties and native HTML. Checked against @types/react
 * 19.3.4 and TypeScript 7.1.2.
 *
 * 1. `style={{ "--progress": 0.4 }}` does not compile: CSSProperties has no
 *    key for custom properties. Passing a run-time value as a custom
 *    property is the one inline style this topic allows.
 * 2. The invoker attributes `commandfor` and `command` (a button that opens
 *    a <dialog> or a popover without a script) are not in the types.
 *
 * Put the file anywhere the tsconfig includes. The compiler does not say
 * when the React types gain a block: after an update of @types/react delete
 * the file, and keep it deleted when the type check passes.
 * Reading: references/css/native-elements.md
 */
export {};

declare module "react" {
  interface CSSProperties {
    [name: `--${string}`]: string | number | undefined;
  }

  interface ButtonHTMLAttributes<T> {
    /** The id of the <dialog> or popover the button controls. */
    commandfor?: string | undefined;
    /** show-modal, close, request-close, show-popover, hide-popover, toggle-popover, or --custom. */
    command?: string | undefined;
  }
}
