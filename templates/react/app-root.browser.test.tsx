/**
 * Template: an error that a boundary caught still reaches the error tracker,
 * once. Reading: references/react/async-rendering.md
 */
import { expect, onTestFinished, test, vi } from "vitest";

import { renderApp } from "./app-root.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

function Fails(): never {
  throw new Error("render failed");
}

test("a caught error is reported once", async () => {
  const container = document.body.appendChild(document.createElement("div"));
  const report = vi.fn();
  const root = renderApp(
    container,
    <ErrorBoundary fallback={() => <p>Failed</p>}>
      <Fails />
    </ErrorBoundary>,
    report,
  );
  onTestFinished(() => {
    root.unmount();
    container.remove();
  });

  await expect.poll(() => container.textContent).toBe("Failed");
  expect(report.mock.calls.map(([kind, error]: unknown[]) => [kind, String(error)])).toEqual([
    ["caught", "Error: render failed"],
  ]);
});
