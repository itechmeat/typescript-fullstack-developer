import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { createApp } from "./app.ts";

test("an unknown path is 404", async () => {
  const app = createApp(new Database(":memory:"));
  expect((await app(new Request("http://localhost/nothing"))).status).toBe(404);
});
