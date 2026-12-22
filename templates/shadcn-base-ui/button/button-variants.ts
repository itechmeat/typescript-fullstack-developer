/**
 * Template: the variant and size lists of Button, apart from the component
 * file. Fast refresh updates a module in place only when every export is a
 * component or kept its value; an array is a new value after each edit, so
 * an edit to a component file that exports one reloads the page. Button.tsx
 * exports only components (react/only-export-components); index.ts
 * re-exports both files.
 *
 * SUBJECT: the lists, and the matching blocks in button.module.css.
 * Reading: references/shadcn-base-ui/component-anatomy.md
 * Checked against TypeScript 7.1.2.
 */

export const buttonVariants = [
  "default",
  "outline",
  "secondary",
  "ghost",
  "destructive",
  "link",
] as const;
export const buttonSizes = ["default", "sm", "lg", "icon"] as const;

export type ButtonVariant = (typeof buttonVariants)[number];
export type ButtonSize = (typeof buttonSizes)[number];
