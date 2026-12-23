import type { ReactNode } from "react";

/** date-picker 4.2.0, copied from the package. `footer` is rendered inside the panel. */
export function DatePicker({ footer }: { footer?: ReactNode }) {
  return (
    <div className="dp-root">
      <div className="dp-panel">
        <button type="button">1</button>
        <button type="button">2</button>
        <button type="button" disabled>
          3
        </button>
        {footer}
      </div>
    </div>
  );
}
