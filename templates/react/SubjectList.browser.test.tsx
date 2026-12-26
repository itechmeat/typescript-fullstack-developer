/**
 * Template: component tests of a region that loads data, in a real browser
 * (Vitest browser mode, the topic `vitest`). They stub `fetch`, not the
 * query hook: the query, the schema, Suspense and the error boundary all run
 * as in the app.
 *
 * Reading: references/react/testing.md
 */
import { QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import { createTestQueryClient } from "./query-client.ts";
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

test("the old list stays on screen while a search loads", async () => {
  const answer = Promise.withResolvers<Response>();
  const fetchMock = vi.fn(async (url: string) =>
    url.includes("filter=be") ? answer.promise : jsonResponse(200, [{ id: "s1", name: "Alpha" }]),
  );
  vi.stubGlobal("fetch", fetchMock);
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");

  await screen.getByRole("searchbox", { name: "Search" }).fill("be");
  await expect.poll(() => fetchMock.mock.calls.length).toBe(2);

  await expect.element(screen.getByRole("listitem")).toBeVisible();
  await expect.element(screen.getByText("Loading subjects")).not.toBeInTheDocument();
  answer.resolve(jsonResponse(200, [{ id: "s2", name: "Beta" }]));
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Beta");
});

test("after a failed search another search or another user loads again", async () => {
  const fetchMock = vi.fn(async (url: string) =>
    url.includes("filter=x") ? jsonResponse(403, {}) : jsonResponse(200, [{ id: "s1", name: "A" }]),
  );
  vi.stubGlobal("fetch", fetchMock);
  const client = createTestQueryClient();
  const region = (userId: string) => (
    <QueryClientProvider client={client}>
      <SubjectSearch userId={userId} />
    </QueryClientProvider>
  );
  const screen = await render(region("u1"));
  const search = screen.getByRole("searchbox", { name: "Search" });
  await expect.element(screen.getByRole("listitem")).toBeVisible();

  await search.fill("x");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  // The failed search was asked once, not once more by the boundary.
  expect(fetchMock).toHaveBeenCalledTimes(2);
  await search.fill("a");
  await expect.element(screen.getByRole("listitem")).toBeVisible();

  await search.fill("x");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  fetchMock.mockImplementation(async () => jsonResponse(200, [{ id: "s2", name: "Of u2" }]));
  await screen.rerender(region("u2"));
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Of u2");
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

test("an empty answer says so, the region is not left blank", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse(200, [])),
  );
  const screen = await renderWithProviders(<SubjectSearch userId="u1" />);

  await expect.element(screen.getByRole("status")).toHaveTextContent("No subjects yet.");

  await screen.getByRole("searchbox").fill("zz");
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("No subjects match this search.");
});
