/**
 * Template: an error boundary. React 19.3 still has no function-component
 * form; this class is the whole of it.
 *
 * What it catches: errors thrown while rendering its children, in their
 * Effects, in a form action or the `startTransition` of `useTransition`, and
 * a rejected promise read with `use` or a suspense query. What it does not
 * catch: errors in event handlers, in `setTimeout`, in the `startTransition`
 * imported from `react`, and in itself.
 *
 * Reporting is not done here: `createRoot`'s `onCaughtError` receives every
 * caught error once (see `templates/react/app-root.tsx`).
 *
 * How to use: place one around a region that can fail on its own (a panel,
 * a route), not around every component. Pass `resetKeys` with the inputs of
 * the region (an id, a filter): when one changes after a failure, the
 * boundary tries again.
 * With TanStack Query, pass `onReset` from `useQueryErrorResetBoundary` so
 * the failed query refetches on retry instead of throwing the cached error.
 *
 * Reading: references/react/async-rendering.md
 * Checked against React 19.3.1 and @types/react 19.3.4.
 */

import { Component, type ReactNode } from "react";

export interface FallbackProps {
  readonly error: unknown;
  readonly reset: () => void;
}

export interface ErrorBoundaryProps {
  readonly children: ReactNode;
  readonly fallback: (props: FallbackProps) => ReactNode;
  readonly resetKeys?: readonly unknown[];
  readonly onReset?: () => void;
}

interface ErrorBoundaryState {
  readonly failed: boolean;
  readonly error: unknown;
}

function changed(previous: readonly unknown[] = [], next: readonly unknown[] = []): boolean {
  return (
    previous.length !== next.length ||
    previous.some((value, index) => !Object.is(value, next[index]))
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { failed: false, error: undefined };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    return { failed: true, error };
  }

  override componentDidUpdate(previous: ErrorBoundaryProps, before: ErrorBoundaryState): void {
    // `before.failed`: a failure that the new key itself brought is not tried a second time.
    if (before.failed && this.state.failed && changed(previous.resetKeys, this.props.resetKeys))
      this.reset();
  }

  reset = (): void => {
    this.props.onReset?.();
    this.setState({ failed: false, error: undefined });
  };

  override render(): ReactNode {
    if (this.state.failed)
      return this.props.fallback({ error: this.state.error, reset: this.reset });
    return this.props.children;
  }
}
