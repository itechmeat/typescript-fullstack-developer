/**
 * Template: tests of the data layer without a browser. They run the real
 * query functions against a stubbed `fetch`, through a real QueryClient.
 *
 * Name the file `*.test.ts` so the `unit` project of the Vitest config runs
 * it on Node. Reading: references/react/testing.md
 */
import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { HttpError } from "./fetch-json.ts";
import { forgetPrivate } from "./private-queries.ts";
import { createQueryClient, createTestQueryClient, isRetryable } from "./query-client.ts";
import { subjectKeys, subjectListOptions } from "./subject-queries.ts";

function answer(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

// SUBJECT -------------------------------------------------------------------

describe("subject list query", () => {
  test("parses the list and caches it under the key of its filter", async () => {
    const fetchMock = vi.fn(async () => answer(200, [{ id: "s1", name: "First" }]));
    vi.stubGlobal("fetch", fetchMock);
    const client = createTestQueryClient();

    const list = await client.query(subjectListOptions("u1", "fir"));

    expect(list).toEqual([{ id: "s1", name: "First" }]);
    expect(String(fetchMock.mock.calls[0]?.at(0))).toBe("/api/subjects?filter=fir");
    expect(client.getQueryData(subjectKeys.list("u1", "fir"))).toEqual(list);
    expect(client.getQueryData(subjectKeys.list("u1", "other"))).toBeUndefined();
    // Another user finds nothing, however fresh the answer is.
    expect(client.getQueryData(subjectKeys.list("u2", "fir"))).toBeUndefined();
  });

  test("an error answer rejects with its status instead of becoming data", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer(404, { message: "not found" })),
    );
    const client = createTestQueryClient();

    const failure = await client
      .query(subjectListOptions("u1", ""))
      .catch((error: unknown) => error);

    assert.instanceOf(failure, HttpError);
    expect(failure.status).toBe(404);
    expect(client.getQueryData(subjectKeys.list("u1", ""))).toBeUndefined();
  });

  test("a body of another shape is refused at the border", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => answer(200, [{ id: 7 }])),
    );
    const client = createTestQueryClient();

    await expect(client.query(subjectListOptions("u1", ""))).rejects.toThrow();
  });
});

describe("retry policy", () => {
  test("retries network failures and server errors, not client errors", () => {
    expect(isRetryable(new TypeError("Failed to fetch"))).toBe(true);
    expect(isRetryable(new HttpError(503, undefined, "/x"))).toBe(true);
    expect(isRetryable(new HttpError(422, undefined, "/x"))).toBe(false);
    expect(isRetryable(new Error("schema"))).toBe(false);
  });

  test("the client of the app asks once after a client error and keeps a fresh answer", async () => {
    const fetchMock = vi.fn(async () => answer(404, {}));
    vi.stubGlobal("fetch", fetchMock);
    const client = createQueryClient();
    const load = () => client.query(subjectListOptions("u1", ""));

    await expect(load()).rejects.toThrow("HTTP 404");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockImplementation(async () => answer(200, []));
    await load();
    await load();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

test("forgetPrivate stops the running request and removes the answers of the user", async () => {
  const signals: (AbortSignal | null | undefined)[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init?: RequestInit) => {
      signals.push(init?.signal);
      return answer(200, []);
    }),
  );
  const client = createTestQueryClient();
  const { queryKey } = subjectListOptions("u1", "");
  await client.query(subjectListOptions("u1", ""));
  expect(client.getQueryData(queryKey)).toEqual([]);

  const running = client.query(subjectListOptions("u1", "x")).catch(() => "stopped");
  await forgetPrivate(client);

  expect(await running).toBe("stopped");
  expect(signals.at(-1)?.aborted).toBe(true);
  expect(client.getQueryData(queryKey)).toBeUndefined();
});
