/**
 * Template: a component built the shadcn way on a Base UI part, styled with
 * a CSS Module. `SubjectToggle.browser.test.tsx` tests it in a real browser.
 *
 * How to adapt: SUBJECT is the component; keep the label tied to the
 * control, because the test finds the control by its role and name.
 *
 * Reading: references/vitest/browser-mode.md
 */
import { Switch } from "@base-ui/react/switch";
import { useId } from "react";

import styles from "./subject-toggle.module.css";

// SUBJECT -------------------------------------------------------------------

export interface SubjectToggleProps {
  readonly label: string;
  readonly defaultChecked?: boolean;
  readonly disabled?: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}

export function SubjectToggle({
  label,
  defaultChecked = false,
  disabled = false,
  onCheckedChange,
}: SubjectToggleProps) {
  const id = useId();
  return (
    <span className={styles.field}>
      <label htmlFor={id}>{label}</label>
      <Switch.Root
        id={id}
        className={styles.root}
        defaultChecked={defaultChecked}
        disabled={disabled}
        onCheckedChange={(checked) => onCheckedChange(checked)}
      >
        <Switch.Thumb className={styles.thumb} />
      </Switch.Root>
    </span>
  );
}
