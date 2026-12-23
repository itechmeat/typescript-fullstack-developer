import { expect, test } from "bun:test";

import { app } from "./app.ts";

test("an unknown import is 404", async () => {
  expect((await app.request("/imports/nope")).status).toBe(404);
});
