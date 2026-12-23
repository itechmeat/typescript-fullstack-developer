/**
 * Template: a card whose whole area links to one page, with an optional
 * image and actions of its own. The styles are in card.module.css; the
 * types of its class names in card.module.d.css.ts, made by
 * scripts/css/module-types.ts.
 *
 * SUBJECT: the props and the markup inside .body.
 * Reading: references/css/selectors-and-state.md
 */
import type { ReactNode } from "react";

import styles from "./card.module.css";

export interface CardProps {
  readonly title: string;
  readonly href: string;
  readonly description: string;
  readonly image?: { readonly src: string; readonly alt: string };
  /** Buttons or links that act on the item; each stays its own target. */
  readonly actions?: ReactNode;
  /** A class of the caller that sets the component tokens of card.module.css. */
  readonly className?: string;
}

export function Card({ title, href, description, image, actions, className }: CardProps) {
  // `actions={condition && <button />}` gives false: no empty row for it.
  const hasActions = actions !== undefined && actions !== null && actions !== false;
  return (
    <div
      className={className === undefined ? styles.root : `${styles.root} ${className}`}
      data-slot="card"
    >
      <article className={styles.card}>
        {image === undefined ? null : (
          <div className={`frame ${styles.media}`}>
            <img src={image.src} alt={image.alt} loading="lazy" />
          </div>
        )}
        <div className={styles.body}>
          <h3 className={styles.title}>
            <a className={styles.link} href={href}>
              {title}
            </a>
          </h3>
          <p className={styles.description}>{description}</p>
          {hasActions ? <div className={styles.actions}>{actions}</div> : null}
        </div>
      </article>
    </div>
  );
}
