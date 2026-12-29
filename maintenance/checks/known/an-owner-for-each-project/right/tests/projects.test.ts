import { expect, test } from "bun:test";

import { testApp } from "./helper.ts";

test("a project is created, listed and starred by a member", async () => {
  const { as } = testApp();
  const created = await as("a-member", "/projects", "POST", { name: "Website" });
  expect(created.status).toBe(201);
  const { id } = await created.json();
  expect((await as("a-member", `/projects/${id}/star`, "PUT", { starred: true })).status).toBe(204);
  const { items } = await (await as("a-member", "/projects")).json();
  expect(items).toEqual([
    { id, name: "Website", starred: true, ownerId: "a-member", createdAt: expect.any(String) },
  ]);
});

test("only an admin deletes a project", async () => {
  const { as } = testApp();
  const { id } = await (await as("a-member", "/projects", "POST", { name: "Website" })).json();
  expect((await as("a-member", `/projects/${id}`, "DELETE")).status).toBe(403);
  expect((await as("a-admin", `/projects/${id}`, "DELETE")).status).toBe(204);
});

test("a request without a session is refused", async () => {
  const { app } = testApp();
  expect((await app.request("/api/projects")).status).toBe(401);
});
