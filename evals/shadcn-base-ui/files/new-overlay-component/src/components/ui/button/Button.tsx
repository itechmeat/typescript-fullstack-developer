import { Button as BaseButton } from "@base-ui/react/button";
import type { ComponentProps } from "react";

import styles from "./button.module.css";

interface ButtonProps extends Omit<ComponentProps<typeof BaseButton>, "className"> {
  readonly variant?: "outline" | "destructive";
}

export function Button({ variant = "outline", ...props }: ButtonProps) {
  return (
    <BaseButton data-slot="button" data-variant={variant} className={styles["button"]} {...props} />
  );
}
