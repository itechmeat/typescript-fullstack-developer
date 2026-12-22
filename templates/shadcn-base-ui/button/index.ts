// Template: the public face of the component folder. Import the component
// from here, never from Button.tsx, so its files can change without edits
// elsewhere. Reading: references/shadcn-base-ui/component-anatomy.md
export { Button, ButtonLink, type ButtonLinkProps, type ButtonProps } from "./Button.tsx";
export {
  buttonSizes,
  buttonVariants,
  type ButtonSize,
  type ButtonVariant,
} from "./button-variants.ts";
