/**
 * Template: the screen in a real browser. The laws of the words are in
 * screen-state.test.ts; here the page is shown to print them, for generated
 * answers, and to keep the focus and the announcements that people need.
 *
 * SUBJECT: the answers. Reading: references/react/testing.md
 * Checked against fast-check 5.0.1, Vitest 5.1.2 and React 19.3.1.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import * as fc from "fast-check";
import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { userEvent } from "vitest/browser";

import { createTestQueryClient } from "./query-client.ts";
import { jsonResponse, renderWithProviders } from "./render-with-providers.tsx";
import { SubjectScreen } from "./SubjectScreen.tsx";

// SUBJECT -------------------------------------------------------------------

interface Page {
  readonly items: readonly { readonly id: string; readonly name: string }[];
  readonly total: number | null;
  readonly failedParts: readonly string[];
}

const ALPHA = { id: "s1", name: "Alpha" };
const BETA = { id: "s2", name: "Beta" };
const whole = (...items: Page["items"]): Page => ({ items, total: items.length, failedParts: [] });

/** Answers with `page` until the test sets another implementation. */
function stubFetch(page: Page) {
  const fetchMock = vi.fn(async (_url: string) => jsonResponse(200, page));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

// ----------------------------------------------------------------------------

test("for every answer the headline, the badge, the status and the list agree", async () => {
  const pages = fc
    .record({
      size: fc.integer({ min: 0, max: 4 }),
      more: fc.option(fc.constantFrom(0, 0, 96)),
      failedParts: fc.subarray(["Archive"]),
    })
    .map(({ size, more, failedParts }) => ({
      items: Array.from({ length: size }, (_, index) => ({ id: `s${index}`, name: "Subject" })),
      total: more === null ? null : size + more,
      failedParts,
    }));
  await fc.assert(
    fc.property(pages, async (page) => {
      stubFetch(page);
      const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
      const status = screen.getByRole("status");
      await expect.element(status).not.toHaveTextContent("Loading subjects.");

      const rows = screen.getByRole("listitem").elements().length;
      const [headline, badge, line] = [
        screen.getByRole("heading", { level: 1 }),
        screen.getByRole("link", { name: /^Subjects/ }),
        status,
      ].map((part) => /\d+/.exec(part.element().textContent)?.[0]);
      expect(rows).toBe(page.items.length);
      expect(badge).toBe(headline);
      // Zero can be a number that is not known: then no part names one.
      const allowed = rows > 0 ? [String(rows)] : ["0", undefined];
      expect(allowed).toContain(headline);
      expect(allowed).toContain(line);
      await screen.unmount();
    }),
    { numRuns: 30 },
  );
});

test("loading is announced in a region that stays, and never looks empty", async () => {
  const answer = Promise.withResolvers<Response>();
  vi.stubGlobal("fetch", () => answer.promise);
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  const status = screen.getByRole("status");
  const region = status.element();

  await expect.element(status).toHaveTextContent("Loading subjects.");
  await expect.element(screen.getByRole("link", { name: "Subjects", exact: true })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: /Create/ })).not.toBeInTheDocument();
  const placeholder = screen.getByRole("listitem", { includeHidden: true }).first().element();
  const { height } = placeholder.getBoundingClientRect();

  answer.resolve(jsonResponse(200, whole(ALPHA)));
  await expect.element(screen.getByText("Alpha")).toBeVisible();
  await expect.element(status).toHaveTextContent("Showing 1 subject.");
  await expect.poll(() => status.element()).toBe(region);
  // The skeleton has the geometry of the rows: nothing jumps.
  const row = screen.getByText("Alpha").element();
  expect(row.getBoundingClientRect().height).toBeCloseTo(height, 1);
});

test("an empty whole offers the first step", async () => {
  stubFetch(whole());
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);

  await expect.element(screen.getByRole("status")).toHaveTextContent("No subjects yet.");
  await expect.element(screen.getByRole("heading", { name: "0 subjects" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Create the first subject" }))
    .toBeVisible();
});

test("a filter that hides everything says so, and clearing it returns to the field", async () => {
  const fetchMock = stubFetch(whole(ALPHA));
  fetchMock.mockImplementation(async (url) =>
    jsonResponse(200, url.includes("filter=zz") ? whole() : whole(ALPHA)),
  );
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  const search = screen.getByRole("searchbox", { name: "Search" });
  await expect.element(screen.getByRole("listitem")).toBeVisible();

  await search.fill("zz");
  await expect.element(screen.getByRole("status")).toHaveTextContent('No subjects match "zz".');
  await expect.element(screen.getByRole("link", { name: /Create/ })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Clear the search" }).click();

  await expect.element(search).toHaveFocus();
  await expect.element(search).toHaveValue("");
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");
});

test("while the next answer loads, the words describe the rows on the screen", async () => {
  const next = Promise.withResolvers<Response>();
  const fetchMock = stubFetch(whole(ALPHA, BETA));
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByText("Beta")).toBeVisible();
  fetchMock.mockImplementation(async () => next.promise);

  await screen.getByRole("searchbox", { name: "Search" }).fill("be");
  await expect.element(screen.getByRole("list")).toHaveAttribute("aria-busy", "true");
  await expect.element(screen.getByRole("status")).toHaveTextContent("Showing 2 subjects.");

  next.resolve(jsonResponse(200, whole(BETA)));
  await expect.element(screen.getByRole("heading", { name: "1 subject found" })).toBeVisible();
  await expect.element(screen.getByRole("list")).toHaveAttribute("aria-busy", "false");
});

test("the filter follows a pause in the typing, not every key", async () => {
  const fetchMock = stubFetch(whole(ALPHA));
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByRole("listitem")).toBeVisible();

  await userEvent.type(screen.getByRole("searchbox", { name: "Search" }), "alp");
  await expect.element(screen.getByRole("heading", { name: "1 subject found" })).toBeVisible();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    "/api/subject-page?",
    "/api/subject-page?filter=alp",
  ]);
});

test("a failed first load says what to do, and the keyboard reaches the retry", async () => {
  const fetchMock = stubFetch(whole(ALPHA));
  fetchMock.mockImplementation(async () => jsonResponse(500, {}));
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByRole("alert")).toMatchTextContent("Try again in a minute.");
  await expect
    .element(screen.getByRole("heading", { name: "Subjects", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByRole("status")).toBeEmptyDOMElement();

  fetchMock.mockImplementation(async () => jsonResponse(200, whole(ALPHA)));
  await screen.getByRole("searchbox", { name: "Search" }).click();
  await userEvent.tab();
  await expect.element(screen.getByRole("button", { name: "Try again" })).toHaveFocus();
  await userEvent.keyboard("{Enter}");

  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");
  // The button is gone; the focus is not lost with it.
  await expect.element(screen.getByRole("heading", { level: 1 })).toHaveFocus();
});

test("a failed refetch keeps the rows and says that they may be old", async () => {
  const fetchMock = stubFetch(whole(ALPHA));
  const { client, ...screen } = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByRole("listitem")).toBeVisible();

  fetchMock.mockImplementation(async () => {
    throw new TypeError("Failed to fetch");
  });
  await client.invalidateQueries();

  await expect
    .element(screen.getByRole("alert"))
    .toMatchTextContent("The list may be out of date.");
  await expect.element(screen.getByRole("alert")).toMatchTextContent("Check your connection");
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");
  await expect.element(screen.getByRole("heading", { name: "1 subject" })).toBeVisible();
});

test("a part that did not answer is named, and can be asked for again", async () => {
  const fetchMock = stubFetch({ items: [ALPHA], total: 1, failedParts: ["Archive"] });
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByRole("status")).toMatchTextContent("Not loaded: Archive");
  await expect.element(screen.getByRole("heading", { name: "1+ subjects" })).toBeVisible();

  fetchMock.mockImplementation(async () => jsonResponse(200, whole(ALPHA, BETA)));
  await screen.getByRole("button", { name: "Load the missing parts" }).click();
  await expect.element(screen.getByRole("heading", { name: "2 subjects" })).toHaveFocus();
});

test("an answer that forbids the list names who can help and offers no retry", async () => {
  vi.stubGlobal("fetch", async () => jsonResponse(403, {}));
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await expect.element(screen.getByRole("alert")).toMatchTextContent("Ask the owner for access.");
  await expect.element(screen.getByRole("button")).not.toBeInTheDocument();
});

test("after no matches the next filter is a load that is announced", async () => {
  const fetchMock = stubFetch(whole());
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  const search = screen.getByRole("searchbox", { name: "Search" });
  await search.fill("zz");
  await expect.element(screen.getByRole("status")).toHaveTextContent('No subjects match "zz".');

  fetchMock.mockImplementation(async () => Promise.race<Response>([]));
  await search.fill("al");
  await expect.element(screen.getByRole("status")).toHaveTextContent("Loading subjects.");
});

test("an answer without rows that may not be whole leaves two ways on", async () => {
  const fetchMock = stubFetch({ items: [], total: null, failedParts: [] });
  const screen = await renderWithProviders(<SubjectScreen userId="u1" />);
  await screen.getByRole("searchbox", { name: "Search" }).fill("al");
  await expect.element(screen.getByRole("status")).toMatchTextContent('for "al"');
  await expect.element(screen.getByRole("button", { name: "Clear the search" })).toBeVisible();

  fetchMock.mockImplementation(async () => jsonResponse(200, whole(ALPHA)));
  await screen.getByRole("button", { name: "Ask again" }).click();
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");
});

test("the rows of one user are never shown to the next", async () => {
  const fetchMock = stubFetch(whole(ALPHA));
  const client = createTestQueryClient();
  const page = (userId: string) => (
    <QueryClientProvider client={client}>
      <SubjectScreen userId={userId} />
    </QueryClientProvider>
  );
  const screen = await render(page("u1"));
  await expect.element(screen.getByRole("listitem")).toHaveTextContent("Alpha");

  fetchMock.mockImplementation(async () => Promise.race<Response>([]));
  await screen.rerender(page("u2"));
  await expect.element(screen.getByRole("status")).toHaveTextContent("Loading subjects.");
  await expect.element(screen.getByText("Alpha")).not.toBeInTheDocument();
});
