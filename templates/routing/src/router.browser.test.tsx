/**
 * Tests of the route tree without rendering it: where an address ends, which
 * requests it causes, what is in the cache afterwards. The history is in
 * memory, so a test opens any address without touching the test page.
 *
 * They run in the browser project although they render nothing: in Node the
 * router takes itself for a server and records a redirect instead of
 * following it. What a user sees is in routes.browser.test.tsx.
 *
 * SUBJECT: the routes. Reading: references/routing/testing.md
 * Checked against @tanstack/react-router 1.171.0 and Vitest 5.1.2.
 */

import { createMemoryHistory } from "@tanstack/react-router";
import { describe, expect, test } from "vitest";

import { createTestQueryClient } from "./query-client.ts";
import { createAppRouter } from "./router.tsx";
import { sessionOptions } from "./session.ts";
import { subjectListOptions } from "./subject-queries.ts";
import { ADA, stubApi } from "./test/fake-api.ts";

/** Opens an address as a first page load and waits for its loaders. */
async function open(address: string, { signedIn }: { readonly signedIn: boolean }) {
  const requests = stubApi({ signedIn });
  const queryClient = createTestQueryClient();
  const router = createAppRouter(queryClient, createMemoryHistory({ initialEntries: [address] }));
  await router.load();
  return { router, queryClient, requests };
}

describe("the guard", () => {
  test("sends a signed-out user to the sign-in page and keeps the whole address", async () => {
    const { router, requests } = await open("/subjects?q=ada&sort=-name", { signedIn: false });
    expect(router.state.location.pathname).toBe("/sign-in");
    expect(router.state.location.search).toEqual({ redirect: "/subjects?q=ada&sort=-name" });
    // Asked once for two guarded routes, and nothing private was requested.
    expect(requests).toEqual(["GET /api/session"]);
  });

  test("sends a signed-in user from the sign-in page to the target", async () => {
    const { router } = await open("/sign-in?redirect=%2Fsubjects%2Fs1", { signedIn: true });
    expect(router.state.location.pathname).toBe("/subjects/s1");
  });

  test("does not follow a target outside the app", async () => {
    const { router } = await open("/sign-in?redirect=https%3A%2F%2Fevil.example", {
      signedIn: true,
    });
    expect(router.state.location.href).toBe("/");
  });
});

const BEFORE = { id: "u0", name: "Lee" };

test("another user finds none of the last one's answers", async () => {
  const { queryClient } = await open("/", { signedIn: true });
  queryClient.setQueryData(sessionOptions.queryKey, (known) => known && { ...known, user: BEFORE });
  const { queryKey } = subjectListOptions(BEFORE.id, "");
  queryClient.setQueryData(queryKey, [ADA]);
  await queryClient.query({ ...sessionOptions, staleTime: 0 });
  expect(queryClient.getQueryData(queryKey)).toBeUndefined();
});

describe("the list", () => {
  test("loads the filter of the address into the query cache", async () => {
    const { queryClient, requests } = await open("/subjects?q=ad", { signedIn: true });
    expect(queryClient.getQueryData(subjectListOptions("u1", "ad").queryKey)).toEqual([ADA]);
    expect(requests).toEqual(["GET /api/session", "GET /api/subjects?filter=ad"]);
  });

  test("a new order or page asks the server for nothing", async () => {
    const { router, requests } = await open("/subjects", { signedIn: true });
    requests.length = 0;
    await router.navigate({ to: "/subjects", search: { sort: "-name", page: 2 } });
    expect(router.state.location.href).toBe("/subjects?sort=-name&page=2");
    expect(requests).toEqual([]);
  });

  test("a default is not written into a link", async () => {
    const { router } = await open("/subjects?page=2", { signedIn: true });
    const first = router.buildLocation({
      to: "/subjects",
      search: (previous) => ({ ...previous, page: 1 }),
    });
    expect(first.href).toBe("/subjects");
  });
});

describe("the record", () => {
  test("a 404 of the API is a page that does not exist, not a failure", async () => {
    const { router } = await open("/subjects/nobody", { signedIn: true });
    expect(router.state.matches.at(-1)?.status).toBe("notFound");
  });
});
