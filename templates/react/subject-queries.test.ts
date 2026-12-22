/**
 * Template: tests of the data layer without a browser. They run the real
 * query functions against a stubbed `fetch`, through a real QueryClient.
 *
 * Name the file `*.test.ts` so the `unit` project of the Vitest config runs
 * it on Node. Reading: references/react/testing.md
 */
import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { HttpError } from "./fetch-json.ts";
import { createTestQueryClient, isRetryable } from "./query-client.ts";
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
});
