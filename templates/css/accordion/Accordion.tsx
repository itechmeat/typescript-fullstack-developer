/**
 * Template: an accordion of native <details>. All items share one `name`,
 * so opening one closes the others without a line of state. For items that
 * may be open together, render them without the shared name.
 *
 * SUBJECT: the item shape and the content markup.
 * Reading: references/css/native-elements.md
 */
import { useId, useState } from "react";
import type { ReactNode } from "react";

import styles from "./accordion.module.css";

export interface AccordionItem {
  readonly id: string;
  readonly summary: string;
  readonly content: ReactNode;
}

export interface AccordionProps {
  readonly items: readonly AccordionItem[];
  /** The item open on the first render. */
  readonly defaultOpenId?: string;
  /** false lets several items be open at once. */
  readonly exclusive?: boolean;
}

export function Accordion({ items, defaultOpenId, exclusive = true }: AccordionProps) {
  const name = useId();
  // `open` follows a changed prop and would undo what the reader opened.
  const [initialOpenId] = useState(defaultOpenId);
  return (
    <div className={styles.root} data-slot="accordion">
      {items.map((item) => (
        <details
          key={item.id}
          className={styles.item}
          name={exclusive ? name : undefined}
          open={item.id === initialOpenId}
        >
          <summary className={styles.summary}>{item.summary}</summary>
          <div className={styles.content}>{item.content}</div>
        </details>
      ))}
    </div>
  );
}
