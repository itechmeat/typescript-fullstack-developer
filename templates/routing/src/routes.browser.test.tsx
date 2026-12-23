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
import { userEvent } from "vitest/browser";

import { privateKey } from "./private-queries.ts";
import { createTestQueryClient } from "./query-client.ts";
import { createAppRouter } from "./router.tsx";
import { sessionOptions, signIn } from "./session.ts";
import { subjectKeys, subjectOptions } from "./subject-queries.ts";
import { SUBJECTS_PER_PAGE } from "./subject-search.ts";
import { ADA, BOB, stubApi } from "./test/fake-api.ts";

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
    const { screen, router, queryClient } = await renderApp("/subjects");
    await screen.getByRole("button", { name: "Sign out" }).click();
    await expect.element(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    expect(router.state.location.search).toEqual({ redirect: "/subjects" });
    expect(queryClient.getQueriesData({ queryKey: privateKey("u1") })).toEqual([]);
  });

  test("an answer from before the sign-in does not replace the new session", async () => {
    stubApi({ signedIn: false });
    const { screen, router, queryClient } = await renderApp("/sign-in");
    await expect.element(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
    const server = globalThis.fetch;
    const late = Promise.withResolvers<Response>();
    // Only the first question is late: the session of the topic `auth` asks again after a sign-in.
    const answers = [late.promise];
    vi.stubGlobal("fetch", (input: string, init?: RequestInit) =>
      init?.method === "POST" ? server(input, init) : (answers.shift() ?? server(input, init)),
    );
    const guard = queryClient.query({ ...sessionOptions, staleTime: 0 }).catch(() => null);
    await signIn(queryClient, { email: "kim@app.test", password: "correct horse battery" });
    late.resolve(Response.json({ user: null }));
    await guard;
    vi.stubGlobal("fetch", server);
    await router.navigate({ to: "/subjects" });
    expect(router.state.location.href).toBe("/subjects");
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

  test("the title of a record is gone when the next answer is a 404", async () => {
    stubApi({ signedIn: true });
    const { screen, router, queryClient } = await renderApp("/subjects/s1");
    await expect.poll(() => document.title).toBe("Ada - Subjects app");
    await router.navigate({ to: "/subjects" });

    stubApi({ signedIn: true, subjects: [BOB] });
    await queryClient.invalidateQueries({ queryKey: subjectKeys.all("u1") });
    await router.navigate({ to: "/subjects/$subjectId", params: { subjectId: "s1" } });
    await expect.element(screen.getByRole("heading", { name: "Subject not found" })).toBeVisible();
    await expect.poll(() => document.title).toBe("Subject - Subjects app");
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
    await userEvent.keyboard("{Enter}");
    await expect.element(screen.getByRole("link", { name: "Ada" })).not.toBeInTheDocument();
    await expect.element(field).toHaveFocus();
    expect(router.state.location.href).toBe("/subjects?q=bo&sort=-name");

    await field.fill("draft");
    router.history.back();
    await expect.element(screen.getByRole("link", { name: "Ada" })).toBeVisible();
    await expect.element(field).toHaveValue("");
  });

  test("the last page keeps the focus on its link", async () => {
    const subjects = Array.from({ length: SUBJECTS_PER_PAGE + 1 }, (_, n) => ({
      id: `s${n}`,
      name: `Name ${n}`,
    }));
    stubApi({ signedIn: true, subjects });
    const { screen } = await renderApp("/subjects");
    const next = screen.getByRole("link", { name: "Next page" });
    await next.click();
    await expect.element(screen.getByText("Page 2 of 2")).toBeVisible();
    await expect.element(next).toHaveFocus();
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
