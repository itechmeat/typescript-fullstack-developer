import { describe, expect, test } from "bun:test";

import * as z from "zod";

import { CreateUserRequest, User, UserId } from "./contract.ts";
import { readJson, readQuery, sendJson } from "./http-border.ts";

/** A handler written the way the template intends: parse in, encode out. */
async function createUser(request: Request): Promise<Response> {
  const input = await readJson(request, CreateUserRequest);
  if (!input.ok) return input.response;
  const user = {
    id: UserId.parse("123e4567-e89b-42d3-a456-426614174000"),
    email: input.value.email,
    name: input.value.name,
    passwordHash: "never sent",
    createdAt: new Date("2026-01-15T10:30:00.000Z"),
  };
  return sendJson(User, user, { status: 201 });
}

const post = (body: string): Request =>
  new Request("http://localhost/users", {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
  });

describe("readJson", () => {
  test("a valid body gives a typed value and the response is encoded", async () => {
    const response = await createUser(
      post(JSON.stringify({ email: "ada@example.com", name: " Ada " })),
    );
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id: "123e4567-e89b-42d3-a456-426614174000",
      email: "ada@example.com",
      name: "Ada",
      createdAt: "2026-01-15T10:30:00.000Z",
    });
  });

  test("bad JSON is a 400 with its own code", async () => {
    const response = await createUser(post("{"));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: { code: "bad_request" } });
  });

  test("a body that was read before is a bug of the server, not a 400", async () => {
    const request = post("{}");
    await request.text();
    await expect(readJson(request, CreateUserRequest)).rejects.toThrow("already read");
  });

  test("a body that fails the schema is a 400 naming the field", async () => {
    const response = await createUser(post(JSON.stringify({ email: "nope", name: "Ada" })));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "invalid_input", details: [{ path: "/email", code: "invalid_format" }] },
    });
  });
});

describe("readQuery", () => {
  const Search = z.object({
    q: z.string().min(1),
    tag: z.array(z.string()).default([]),
    page: z.string().regex(z.regexes.integer).transform(Number).pipe(z.int().min(1)).default(1),
  });

  test("a repeated key becomes a list and one value is still a list", () => {
    const many = readQuery(new URL("http://x/?q=a&tag=x&tag=y"), Search);
    const one = readQuery(new URL("http://x/?q=a&tag=x&page=2"), Search);
    expect(many.ok && many.value.tag).toEqual(["x", "y"]);
    expect(one.ok && one.value).toEqual({ q: "a", tag: ["x"], page: 2 });
  });

  test("an empty page is refused, not read as 0", () => {
    expect(readQuery(new URL("http://x/?q=a&page="), Search).ok).toBe(false);
  });
});

describe("sendJson", () => {
  test("a value outside the contract throws instead of being sent", () => {
    const broken = {
      id: UserId.parse(crypto.randomUUID()),
      email: "not an email",
      name: "Ada",
      createdAt: new Date(),
    };
    expect(() => sendJson(User, broken)).toThrow();
  });
});
