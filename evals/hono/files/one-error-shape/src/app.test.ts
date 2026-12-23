import { expect, test } from "bun:test";

import { app } from "./app.ts";

test("reads a user", async () => {
  expect((await app.request("/users/1")).status).toBe(200);
});
