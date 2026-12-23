/**
 * Tests of the session on the page: what the endpoints answer and what is
 * left in the browser afterwards. Only the network is replaced.
 *
 * The name ends in .tsx although nothing is rendered: the unit project of the
 * topic `vitest` takes every `*.test.ts`.
 *
 * SUBJECT: nothing. Reading: references/auth/testing.md
 */
import type { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { requirePermission, useCan } from "./permissions.ts";
import { privateKey } from "./private-queries.ts";
import { createTestQueryClient } from "./query-client.ts";
import { renderWithProviders } from "./render-with-providers.tsx";
import {
  onIdentityChange,
  type Session,
  sessionOptions,
  signIn,
  signInWithCode,
  signInWithPasskey,
  signOut,
} from "./session.ts";
import { onClearUserData } from "./user-data.ts";

const KIM: Session = {
  user: { id: "u1", name: "Kim" },
  memberships: [{ organizationId: "org-a", roles: ["member"] }],
  assurance: "one-factor",
};
const LEE: Session = { ...KIM, user: { id: "u2", name: "Lee" } };
const OUT: Session = { user: null, memberships: [], assurance: "one-factor" };
const credentials = { email: "kim@app.test", password: "correct horse battery" };

type Answer = readonly [status: number, body: unknown];

/** Answers by path. A path without an answer is a failure of the test. */
function stubFetch(answers: Readonly<Record<string, Answer>>): string[] {
  const requests: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input, location.origin);
    requests.push(pathname);
    const answer = answers[pathname];
    if (answer === undefined) throw new TypeError(`no answer for ${pathname}`);
    return Response.json(answer[1], { status: answer[0] });
  });
  return requests;
}

beforeEach(() => localStorage.clear());

test("signing in reads the session again", async () => {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(sessionOptions.queryKey, OUT);
  stubFetch({
    "/api/auth/sign-in/email": [200, { redirect: false, token: "t", user: KIM.user }],
    "/api/session": [200, KIM],
  });
  expect(await signIn(queryClient, credentials)).toBe("signed-in");
  expect(await queryClient.query(sessionOptions)).toEqual(KIM);
});

test.each([
  ["second-factor", 200, { twoFactorRedirect: true, twoFactorMethods: ["totp"] }],
  ["wrong", 401, { code: "INVALID_EMAIL_OR_PASSWORD" }],
  ["not-verified", 403, { code: "EMAIL_NOT_VERIFIED" }],
  ["too-many", 429, { message: "Too many requests" }],
  ["failed", 500, {}],
] as const)("%s is told apart and does not read a session", async (result, status, body) => {
  const requests = stubFetch({ "/api/auth/sign-in/email": [status, body] });
  expect(await signIn(createTestQueryClient(), credentials)).toBe(result);
  expect(requests).toEqual(["/api/auth/sign-in/email"]);
});

test.each([
  ["a password", (client: QueryClient) => signIn(client, credentials)],
  ["a code", (client: QueryClient) => signInWithCode(client, "123456")],
  ["a passkey", (client: QueryClient) => signInWithPasskey(client)],
])("offline, a sign-in with %s fails with a word and throws nothing", async (_, attempt) => {
  stubFetch({});
  expect(await attempt(createTestQueryClient())).toBe("failed");
});

test("the code of the user is what the server gets", async () => {
  const sent: unknown[] = [];
  vi.stubGlobal("fetch", async (_: unknown, init?: RequestInit) => {
    sent.push(init?.body);
    return Response.json({ token: "t", user: KIM.user });
  });
  expect(await signInWithCode(createTestQueryClient(), "123456")).toBe("signed-in");
  expect(sent).toEqual([JSON.stringify({ code: "123456" })]);
});

test("signing out empties the cache and the stores, here and in the other tabs", async () => {
  const clear = vi.fn(async () => {});
  const stop = onClearUserData(clear);
  const [here, otherTab] = [createTestQueryClient(), createTestQueryClient()];
  for (const client of [here, otherTab]) client.setQueryData(["subjects"], ["private"]);
  const reacted = vi.fn(async () => {});
  const close = onIdentityChange(otherTab, reacted);
  stubFetch({ "/api/auth/sign-out": [200, { success: true }] });

  expect(await signOut(here)).toBe("ended");
  await vi.waitFor(() => expect(reacted).toHaveBeenCalled());
  for (const client of [here, otherTab]) {
    expect(client.getQueryData(["subjects"])).toBeUndefined();
    expect(client.getQueryData(sessionOptions.queryKey)).toEqual(OUT);
  }
  expect(clear).toHaveBeenCalledTimes(2);
  close();
  stop();
});

test.each([
  ["not-ended", "the row was not deleted", [500, { code: "SESSION_NOT_ENDED" }]],
  ["not-ended", "the request was refused", [403, { code: "INVALID_ORIGIN" }]],
  ["unknown", "the session store did not answer", [503, { code: "SIGN_OUT_UNKNOWN" }]],
  ["unknown", "something in between failed", [502, "<html>"]],
  ["unknown", "no answer came", undefined],
] as const)("a sign-out is %s when %s, and nothing is deleted", async (result, _, answer) => {
  const queryClient = createTestQueryClient();
  queryClient.setQueryData(["subjects"], ["private"]);
  stubFetch(answer === undefined ? {} : { "/api/auth/sign-out": answer });
  expect(await signOut(queryClient)).toBe(result);
  expect(queryClient.getQueryData(["subjects"])).toEqual(["private"]);
});

test("a deletion that fails is reported, and the sign-out holds", async () => {
  const failure = new Error("storage is blocked");
  const stop = onClearUserData(() => Promise.reject(failure));
  const report = vi.spyOn(window, "reportError").mockImplementation(() => {});
  const queryClient = createTestQueryClient();
  stubFetch({ "/api/auth/sign-out": [200, { success: true }] });
  await signOut(queryClient);
  expect(queryClient.getQueryData(sessionOptions.queryKey)).toEqual(OUT);
  expect(report).toHaveBeenCalledWith(expect.objectContaining({ errors: [failure] }));
  stop();
});

// Every way in which the page of one user becomes the page of another, or of nobody.
describe("the private answers of the last user are gone", () => {
  const key = privateKey("u1", "passkeys");
  const kimsPage = () => {
    const queryClient = createTestQueryClient();
    queryClient.setQueryData(sessionOptions.queryKey, KIM);
    queryClient.setQueryData(key, ["private"]);
    return queryClient;
  };
  const readAgain = (queryClient: QueryClient) =>
    queryClient.query({ ...sessionOptions, staleTime: 0 });
  /** The answers that are left at the moment the page can first see the new session. */
  const leftWhenSeen = (queryClient: QueryClient) => {
    const { promise, resolve } = Promise.withResolvers<unknown>();
    const stop = queryClient.getQueryCache().subscribe(() => {
      if (queryClient.getQueryData(sessionOptions.queryKey)?.user?.id === "u1") return;
      stop();
      resolve(queryClient.getQueryData(key));
    });
    return promise;
  };

  test.each([
    ["another user signed in", LEE],
    ["the session expired", OUT],
  ])("when the session is read again and %s", async (_, session) => {
    const queryClient = kimsPage();
    const react = vi.fn(async () => {});
    const close = onIdentityChange(queryClient, react);
    stubFetch({ "/api/session": [200, session] });
    const left = leftWhenSeen(queryClient);
    await readAgain(queryClient);
    expect(await left).toBeUndefined();
    await vi.waitFor(() => expect(react).toHaveBeenCalledTimes(1));
    close();
  });

  test("and what the browser stored for the last user, when another one is read", async () => {
    const clear = vi.fn(async () => {});
    const stop = onClearUserData(clear);
    const queryClient = createTestQueryClient();
    stubFetch({ "/api/session": [200, KIM] });
    await readAgain(queryClient);
    expect(clear).not.toHaveBeenCalled();
    stubFetch({ "/api/session": [200, LEE] });
    await readAgain(queryClient);
    expect(clear).toHaveBeenCalledTimes(1);
    stop();
  });

  test("when another user signs in on this page", async () => {
    const queryClient = kimsPage();
    stubFetch({
      "/api/auth/sign-in/email": [200, { redirect: false, token: "t", user: LEE.user }],
      "/api/session": [200, LEE],
    });
    await signIn(queryClient, credentials);
    expect(await queryClient.query(sessionOptions)).toEqual(LEE);
    expect(queryClient.getQueryData(key)).toBeUndefined();
  });

  test("when another tab reads a session of another user, before this tab asks", async () => {
    const [here, otherTab] = [kimsPage(), kimsPage()];
    // What is left at that moment. An `expect` in here would throw into nothing.
    const left: unknown[] = [];
    const react = vi.fn(async () => void left.push(here.getQueryData(key)));
    const close = onIdentityChange(here, react);
    const closeOther = onIdentityChange(otherTab, async () => {});
    stubFetch({ "/api/session": [200, LEE] });
    await readAgain(otherTab);
    await vi.waitFor(() => expect(react).toHaveBeenCalledTimes(1));
    expect(left).toEqual([undefined]);
    // The tab that told the others keeps what it has just read.
    expect(otherTab.getQueryData(sessionOptions.queryKey)).toEqual(LEE);
    close();
    closeOther();
  });

  test("and nothing is lost when the same user is read again", async () => {
    const queryClient = kimsPage();
    const react = vi.fn(async () => {});
    const close = onIdentityChange(queryClient, react);
    stubFetch({ "/api/session": [200, KIM] });
    await readAgain(queryClient);
    expect(queryClient.getQueryData(key)).toEqual(["private"]);
    expect(react).not.toHaveBeenCalled();
    close();
  });
});

test("the page asks the same policy as the API", async () => {
  const queryClient = createTestQueryClient();
  stubFetch({ "/api/session": [200, KIM] });
  await requirePermission(queryClient, "document.list", { organizationId: "org-a" });
  await expect(
    requirePermission(queryClient, "document.list", { organizationId: "org-b" }),
  ).rejects.toMatchObject({ isNotFound: true });
});

test("a control waits for the session, and stays when only the second factor is missing", async () => {
  const shown: boolean[] = [];
  function Delete() {
    const can = useCan("document.delete", { organizationId: "org-a", authorId: "u9" });
    shown.push(can);
    return can && <button type="button">Delete</button>;
  }
  const owner = { ...KIM, memberships: [{ organizationId: "org-a", roles: ["owner"] }] };
  stubFetch({ "/api/session": [200, owner] });
  const screen = await renderWithProviders(<Delete />);
  await expect.element(screen.getByRole("button", { name: "Delete" })).toBeVisible();
  expect(shown[0]).toBe(false);
});
