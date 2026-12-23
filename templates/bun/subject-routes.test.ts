/**
 * Template: tests of a route module through a real server.
 *
 * The server starts on port 0 (a free port) and on 127.0.0.1, requests go
 * through `fetch`, and `stop(true)` ends it. `server.fetch()` is not used
 * because it skips `routes` (references/bun/http-server.md).
 *
 * How to adapt: rename SUBJECT (here: notes) and replace the cases with the
 * contract of the real resource: each rule with the request that must pass
 * and the near miss that must be refused.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type { Server } from "bun";

import { startServer } from "./server.ts";
import { createMemoryNoteStore, parseNoteInput } from "./subject-routes.ts";

let server: Server<undefined>;
const url = (path: string): URL => new URL(path, server.url);
const postJson = (path: string, body: unknown): Promise<Response> =>
  fetch(url(path), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** The id in a response body. The body is outside data for the test too, so it is checked, not cast. */
const idOf = (body: unknown): string => {
  if (typeof body === "object" && body !== null && "id" in body && typeof body.id === "string")
    return body.id;
  throw new Error(`no string id in ${JSON.stringify(body)}`);
};

beforeAll(() => {
  server = startServer({ port: 0, hostname: "127.0.0.1" });
});

afterAll(async () => {
  await server.stop(true);
});

describe("parseNoteInput", () => {
  test("accepts a title and a body, trimming the title", () => {
    expect(parseNoteInput({ title: "  Hello ", body: "World" })).toEqual({
      title: "Hello",
      body: "World",
    });
  });

  test("refuses a blank title and lists every problem", () => {
    expect(() => parseNoteInput({ title: " ", body: 1 })).toThrow("Invalid note");
  });
});

describe("notes API", () => {
  test("creates a note and reads it back", async () => {
    const created = await postJson("/api/notes", { title: "First", body: "Text" });
    expect(created.status).toBe(201);
    const note: unknown = await created.json();
    expect(note).toMatchObject({ title: "First" });
    const id = idOf(note);
    expect(created.headers.get("location")).toBe(`/api/notes/${id}`);

    const read = await fetch(url(`/api/notes/${id}`));
    expect(read.status).toBe(200);
    expect(idOf(await read.json())).toBe(id);
  });

  test("answers 400 with the details for invalid input", async () => {
    const response = await postJson("/api/notes", { title: "", body: 5 });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: {
        code: "invalid_input",
        message: "Invalid note",
        details: [
          { path: "/title", code: "too_small", message: "must not be empty" },
          { path: "/body", code: "invalid_type", message: "must be a string" },
        ],
      },
    });
  });

  test("answers 400, not 500, for a body that is not JSON", async () => {
    const response = await fetch(url("/api/notes"), { method: "POST", body: "{" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "bad_request" } });
  });

  test("answers JSON 404 for an unknown note and an unknown API path", async () => {
    expect((await fetch(url("/api/notes/missing"))).status).toBe(404);
    for (const path of ["/api/nothing-here", "/api"]) {
      const unknown = await fetch(url(path));
      expect(unknown.status).toBe(404);
      expect(unknown.headers.get("content-type")).toContain("application/json");
    }
  });

  test("answers a generic 500 for an unexpected error", async () => {
    const list = (): never => {
      throw new Error("secret detail");
    };
    const failing = startServer({
      port: 0,
      hostname: "127.0.0.1",
      store: { ...createMemoryNoteStore(), list },
    });
    try {
      const response = await fetch(new URL("/api/notes", failing.url));
      expect(response.status).toBe(500);
      expect(await response.text()).not.toContain("secret detail");
    } finally {
      await failing.stop(true);
    }
  });

  test("deletes a note once", async () => {
    const id = idOf(await (await postJson("/api/notes", { title: "Gone", body: "" })).json());
    expect((await fetch(url(`/api/notes/${id}`), { method: "DELETE" })).status).toBe(204);
    expect((await fetch(url(`/api/notes/${id}`), { method: "DELETE" })).status).toBe(404);
  });

  test("serves the page for other paths", async () => {
    const page = await fetch(url("/some/page"));
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
  });
});
