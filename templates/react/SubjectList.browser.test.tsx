/**
 * Template: component tests of a region that loads data, in a real browser
 * (Vitest browser mode, the topic `vitest`). They stub `fetch`, not the
 * query hook: the query, the schema, Suspense and the error boundary all run
 * as in the app.
 *
 * Reading: references/react/testing.md
 */
import { afterEach, expect, test, vi } from "vitest";

import { jsonResponse, renderWithProviders } from "./render-with-providers.tsx";
import { SubjectSearch } from "./SubjectList.tsx";

afterEach(() => {
  vi.unstubAllGlobals();
});

// SUBJECT -------------------------------------------------------------------

test("shows the subjects after loading", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(200, [{ id: "s1", name: "First" }])),
  );
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);

  await expect.element(screen.getByRole("listitem")).toHaveTextContent("First");
});

test("searching asks the server with the typed text", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    jsonResponse(
      200,
      url.includes("filter=be") ? [{ id: "s2", name: "Beta" }] : [{ id: "s1", name: "Alpha" }],
    ),
  );
  vi.stubGlobal("fetch", fetchMock);
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");

  await screen.getByRole("searchbox", { name: "Search" }).fill("be");

  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Beta");
});

test("a failed load shows an alert, and retry loads again", async () => {
  const fetchMock = vi.fn(async () => jsonResponse(500, { message: "down" }));
  vi.stubGlobal("fetch", fetchMock);
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);

  await expect.element(screen.getByRole("alert")).toMatchTextContent("could not be loaded");

  fetchMock.mockImplementation(async () => jsonResponse(200, [{ id: "s1", name: "First" }]));
  await screen.getByRole("button", { name: "Try again" }).click();

  await expect.element(screen.getByRole("listitem")).toHaveTextContent("First");
});

test("an empty answer is announced, not left blank", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(200, [])),
  );
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);

  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("No subjects match this search.");
});
