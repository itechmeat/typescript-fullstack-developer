import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vitest";

import { createApp } from "./app.ts";

test("an unknown path is 404", async () => {
  const app = createApp(new DatabaseSync(":memory:"));
  expect((await app(new Request("http://localhost/nothing"))).status).toBe(404);
});
