/**
 * Template: tests of a route module through the whole app, without a server.
 *
 * - `createApp` gets a test config and an in-memory store; requests go
 *   through `testClient`, which is typed by the routes, so a renamed path
 *   or a changed body fails the type check before the test runs.
 * - Each rule has the request that must pass and the near miss that must
 *   be refused, and every refusal is checked for the one error shape.
 * - Raw `app.request` is used where the typed client cannot send the bad
 *   request (no Content-Type, malformed JSON).
 *
 * How to adapt: rename SUBJECT (here: notes) and replace the cases with the
 * contract of the real resource.
 *
 * Reading: references/hono/testing.md
 */
import { describe, expect, test } from "bun:test";

import { testClient } from "hono/testing";

import { createApp } from "./app.ts";
import { type AuthOptions, issueToken } from "./auth.ts";
import type { ErrorBody } from "./error-body.ts";
import { ErrorBodySchema } from "./openapi.ts";
import { createMemoryNoteStore } from "./subject-routes.ts";

const auth: AuthOptions = {
  secret: "test-secret-test-secret-test-secret!",
  issuer: "test",
  audience: "api",
};
const config = {
  CORS_ORIGINS: ["https://app.example"],
  JWT_SECRET: auth.secret,
  JWT_ISSUER: auth.issuer,
  JWT_AUDIENCE: auth.audience,
  BODY_LIMIT: 64 * 1024,
  REQUEST_TIMEOUT_MS: 2000,
};

function setup() {
  const app = createApp({ config, notes: createMemoryNoteStore() });
  return { app, client: testClient(app) };
}

const bearer = async (id: string, role: "reader" | "editor" = "editor") => ({
  headers: { Authorization: `Bearer ${await issueToken(auth, { id, role })}` },
});

/** What a fetch Response and a typed client response share. Bun's Response type has more members. */
interface AnyResponse {
  readonly status: number;
  readonly headers: Headers;
  json(): Promise<unknown>;
}

const expectError = async (
  res: AnyResponse,
  status: number,
  code: string,
): Promise<ErrorBody["error"]> => {
  expect(res.status).toBe(status);
  expect(res.headers.get("content-type")).toStartWith("application/json");
  const body = ErrorBodySchema.parse(await res.json());
  expect(body.error.code).toBe(code);
  return body.error;
};

// SUBJECT: the contract of the resource ----------------------------------------

describe("POST /api/notes", () => {
  test("an editor creates a note: 201, Location, the stored note", async () => {
    const { client } = setup();
    const res = await client.api.notes.$post(
      { json: { text: "  buy milk ", tags: ["home"] } },
      await bearer("u1"),
    );
    expect(res.status).toBe(201);
    if (res.status !== 201) throw new Error("unreachable");
    const note = await res.json();
    expect(note).toMatchObject({ ownerId: "u1", text: "buy milk", tags: ["home"] });
    expect(res.headers.get("Location")).toBe(`/api/notes/${note.id}`);
  });

  test("without a token: 401 with a challenge", async () => {
    const { client } = setup();
    const res = await client.api.notes.$post({ json: { text: "x" } });
    await expectError(res, 401, "unauthorized");
    expect(res.headers.get("WWW-Authenticate")).toStartWith("Bearer");
  });

  test("a reader may not create: 403", async () => {
    const { client } = setup();
    const res = await client.api.notes.$post({ json: { text: "x" } }, await bearer("u1", "reader"));
    await expectError(res, 403, "forbidden");
  });

  test("an invalid body: 400 with the details and without the input", async () => {
    const { app } = setup();
    const res = await app.request("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await bearer("u1")).headers },
      body: JSON.stringify({ text: "", tags: ["a".repeat(40)], secret: "do-not-echo" }),
    });
    const error = await expectError(res, 400, "invalid_input");
    expect(error.details?.map((detail) => detail.path)).toEqual(["/text", "/tags/0", "/secret"]);
    expect(JSON.stringify(error)).not.toContain("do-not-echo");
  });

  test("a misspelled key: 400, not a note without its tags", async () => {
    const { app } = setup();
    const res = await app.request("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await bearer("u1")).headers },
      body: JSON.stringify({ text: "Milk", tag: ["shop"] }),
    });
    await expectError(res, 400, "invalid_input");
  });

  test("a JSON body without Content-Type is read as {} and refused", async () => {
    const { app } = setup();
    const res = await app.request("/api/notes", {
      method: "POST",
      headers: (await bearer("u1")).headers,
      body: JSON.stringify({ text: "x" }),
    });
    await expectError(res, 400, "invalid_input");
  });

  test("malformed JSON: 400 in the same shape", async () => {
    const { app } = setup();
    const res = await app.request("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(await bearer("u1")).headers },
      body: "{not json",
    });
    await expectError(res, 400, "bad_request");
  });
});

describe("GET /api/notes", () => {
  test("one tag arrives as a string, two as an array; both filter", async () => {
    const { client } = setup();
    const headers = await bearer("u1");
    await client.api.notes.$post({ json: { text: "a", tags: ["x"] } }, headers);
    await client.api.notes.$post({ json: { text: "b", tags: ["x", "y"] } }, headers);

    const one = await client.api.notes.$get({ query: { tag: "x" } }, headers);
    const two = await client.api.notes.$get({ query: { tag: ["x", "y"] } }, headers);
    if (one.status !== 200 || two.status !== 200)
      throw new Error(`unexpected ${one.status} ${two.status}`);
    expect((await one.json()).notes.map((n) => n.text)).toEqual(["a", "b"]);
    expect((await two.json()).notes.map((n) => n.text)).toEqual(["b"]);
  });

  test("a limit outside 1..100 is refused", async () => {
    const { client } = setup();
    const res = await client.api.notes.$get({ query: { limit: "0" } }, await bearer("u1"));
    await expectError(res, 400, "invalid_input");
  });
});

describe("GET and DELETE /api/notes/:id", () => {
  test("only the owner reads a note, alone and in the list", async () => {
    const { client } = setup();
    const created = await client.api.notes.$post({ json: { text: "mine" } }, await bearer("owner"));
    if (created.status !== 201) throw new Error(`create failed: ${String(created.status)}`);
    const param = { id: (await created.json()).id };
    const read = client.api.notes[":id"].$get;

    expect((await read({ param }, await bearer("owner"))).status).toBe(200);
    await expectError(await read({ param }, await bearer("intruder")), 404, "not_found");
    await expectError(await read({ param }), 401, "unauthorized");
    const list = await client.api.notes.$get({ query: {} }, await bearer("intruder"));
    expect(await list.json()).toEqual({ notes: [] });
    await expectError(await client.api.notes.$get({ query: {} }), 401, "unauthorized");
  });

  test("a malformed id is 400, an unknown id is 404", async () => {
    const { client } = setup();
    await expectError(
      await client.api.notes[":id"].$get({ param: { id: "42" } }, await bearer("u1")),
      400,
      "invalid_input",
    );
    await expectError(
      await client.api.notes[":id"].$get(
        { param: { id: crypto.randomUUID() } },
        await bearer("u1"),
      ),
      404,
      "not_found",
    );
  });

  test("the owner deletes (204); another user gets 404, not 403", async () => {
    const { client } = setup();
    const created = await client.api.notes.$post({ json: { text: "mine" } }, await bearer("owner"));
    if (created.status !== 201) throw new Error(`create failed: ${String(created.status)}`);
    const { id } = await created.json();

    const other = await client.api.notes[":id"].$delete(
      { param: { id } },
      await bearer("intruder"),
    );
    await expectError(other, 404, "not_found");

    const own = await client.api.notes[":id"].$delete({ param: { id } }, await bearer("owner"));
    expect(own.status).toBe(204);
    const gone = await client.api.notes[":id"].$get({ param: { id } }, await bearer("owner"));
    await expectError(gone, 404, "not_found");
  });
});
