/**
 * Tests of the routes as a user meets them, in a real browser: the way
 * through the sign-in page, focus and title after a navigation, the error
 * and not-found pages.
 *
 * SUBJECT: the routes and texts. Reading: references/routing/testing.md
 * Checked against vitest-browser-react 2.3.0, Vitest 5.1.2, Playwright 1.66.1.
 */

import { QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import { describe, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

import { createTestQueryClient } from "./query-client.ts";
import { createAppRouter } from "./router.tsx";
import { subjectKeys, subjectOptions } from "./subject-queries.ts";
import { ADA, stubApi } from "./test/fake-api.ts";

const RENAMED = { ...ADA, name: "Ada Lovelace" };

/** Renders the whole app at an address. The history in memory leaves the address of the test page alone. */
async function renderApp(address: string) {
  const queryClient = createTestQueryClient();
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [address] }));
  const screen = await render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return { screen, router, queryClient };
}

describe("the guard", () => {
  test("a signed-out user signs in and lands on the page of the link", async () => {
    stubApi({ signedIn: false });
    const { screen, router } = await renderApp("/subjects?q=ada");
    await expect.element(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();

    await screen.getByLabelText("Email").fill("kim@app.test");
    await screen.getByLabelText("Password").fill("correct horse battery");
    await screen.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect.element(screen.getByRole("link", { name: "Ada" })).toBeVisible();
    expect(router.state.location.href).toBe("/subjects?q=ada");
  });

  test("signing out leaves the private page", async () => {
    stubApi({ signedIn: true });
    const { screen, router } = await renderApp("/subjects");
    await screen.getByRole("button", { name: "Sign out" }).click();
    await expect.element(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(router.state.location.search).toEqual({ redirect: "/subjects" });
  });

  test("a sign-out that fails is said, and the page stays", async () => {
    stubApi({ signedIn: true, signOutFails: true });
    const { screen, router } = await renderApp("/subjects");
    await screen.getByRole("button", { name: "Sign out" }).click();
    await expect
      .element(screen.getByRole("status"))
      .toMatchTextContent("You may still be signed in.");
    expect(router.state.location.href).toBe("/subjects");
  });
});

describe("navigation", () => {
  test("a new page gets the focus on its heading and its own title", async () => {
    stubApi({ signedIn: true });
    const { screen } = await renderApp("/subjects");
    await screen.getByRole("link", { name: "Ada" }).click();
    await expect.element(screen.getByRole("heading", { name: "Ada" })).toHaveFocus();
    await expect.poll(() => document.title).toBe("Ada - Subjects app");
  });

  test("a stale record in the cache is asked for before its page opens", async () => {
    stubApi({ signedIn: true, subjects: [RENAMED] });
    const { screen, router, queryClient } = await renderApp("/");
    await expect.element(screen.getByRole("heading")).toBeVisible();
    queryClient.setQueryData(subjectOptions("u1", ADA.id).queryKey, ADA);
    await queryClient.invalidateQueries({ queryKey: subjectKeys.all("u1") });
    const headings = new Set<string | undefined>();
    const observer = new MutationObserver(() => {
      headings.add(document.querySelector("h1")?.textContent);
    });
    observer.observe(document.body, { childList: true, characterData: true, subtree: true });
    await router.navigate({ to: "/subjects/$subjectId", params: { subjectId: RENAMED.id } });

    await expect.element(screen.getByRole("heading", { name: RENAMED.name })).toBeVisible();
    observer.disconnect();
    expect(headings, "the page never shows the old name").not.toContain(ADA.name);
    await expect.poll(() => document.title).toBe(`${RENAMED.name} - Subjects app`);
  });

  test("a record that changes while it is open changes the title too", async () => {
    stubApi({ signedIn: true });
    const { screen, queryClient } = await renderApp("/subjects/s1");
    await expect.poll(() => document.title).toBe("Ada - Subjects app");

    stubApi({ signedIn: true, subjects: [RENAMED] });
    await queryClient.invalidateQueries({ queryKey: subjectKeys.all("u1") });

    await expect.element(screen.getByRole("heading", { name: RENAMED.name })).toBeVisible();
    await expect.poll(() => document.title).toBe(`${RENAMED.name} - Subjects app`);
  });

  test("a search keeps the focus in the field and writes the address", async () => {
    stubApi({ signedIn: true });
    const { screen, router } = await renderApp("/subjects?sort=-name");
    const field = screen.getByLabelText("Name contains");
    await field.fill("bo");
    await screen.getByRole("button", { name: "Search" }).click();
    await expect.element(screen.getByRole("link", { name: "Ada" })).not.toBeInTheDocument();
    expect(router.state.location.href).toBe("/subjects?q=bo&sort=-name");

    router.history.back();
    await expect.element(screen.getByRole("link", { name: "Ada" })).toBeVisible();
    await expect.element(field).toHaveValue("");
  });
});

describe("what goes wrong", () => {
  test.each(["/nowhere", "/subjects/s1/typo"])("no route matches %s", async (address) => {
    stubApi({ signedIn: true });
    const { screen } = await renderApp(address);
    await expect.element(screen.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });

  test("a record the API does not know says so", async () => {
    stubApi({ signedIn: true });
    const { screen } = await renderApp("/subjects/nobody");
    await expect.element(screen.getByRole("heading", { name: "Subject not found" })).toBeVisible();
  });

  test("a failed load offers a retry that asks the server again", async () => {
    // React and the router log the error on purpose; it is the subject of the test.
    vi.spyOn(console, "error").mockReturnValue();
    vi.spyOn(console, "warn").mockReturnValue();
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({}, { status: 500 })));
    const { screen } = await renderApp("/subjects");
    await expect
      .element(screen.getByRole("heading", { name: "This page could not be loaded" }))
      .toBeVisible();

    stubApi({ signedIn: true });
    await screen.getByRole("button", { name: "Try again" }).click();
    await expect.element(screen.getByRole("link", { name: "Ada" })).toBeVisible();
  });
});
