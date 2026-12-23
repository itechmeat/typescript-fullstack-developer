/**
 * Template: the error boundary shows its fallback, and resets when asked
 * or when a reset key changes. Reading: references/react/async-rendering.md
 */
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import { ErrorBoundary } from "./ErrorBoundary.tsx";

function Fails({ when }: { readonly when: boolean }) {
  if (when) throw new Error("render failed");
  return <p>Rendered</p>;
}

const fallback = ({ error, reset }: { error: unknown; reset: () => void }) => (
  <div role="alert">
    <p>{error instanceof Error ? error.message : "Unknown error"}</p>
    <button type="button" onClick={reset}>
      Try again
    </button>
  </div>
);

test("a render error shows the fallback instead of an empty page", async () => {
  const screen = await render(
    <ErrorBoundary fallback={fallback}>
      <Fails when />
    </ErrorBoundary>,
  );
  await expect.element(screen.getByRole("alert")).toMatchTextContent("render failed");
});

test("a changed reset key renders the children again", async () => {
  const screen = await render(
    <ErrorBoundary fallback={fallback} resetKeys={[1]}>
      <Fails when />
    </ErrorBoundary>,
  );
  await expect.element(screen.getByRole("alert")).toBeVisible();

  await screen.rerender(
    <ErrorBoundary fallback={fallback} resetKeys={[2]}>
      <Fails when={false} />
    </ErrorBoundary>,
  );
  await expect.element(screen.getByText("Rendered")).toBeVisible();
});

test("a failure that the new key brings is not tried a second time", async () => {
  const onReset = vi.fn();
  const region = (id: number) => (
    <ErrorBoundary fallback={fallback} resetKeys={[id]} onReset={onReset}>
      <Fails when={id === 2} />
    </ErrorBoundary>
  );
  const screen = await render(region(1));
  await screen.rerender(region(2));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(onReset).not.toHaveBeenCalled();
});
