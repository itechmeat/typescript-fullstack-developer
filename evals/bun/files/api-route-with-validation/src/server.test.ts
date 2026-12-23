import { afterAll, expect, test } from "bun:test";

import { createServer } from "./server.ts";

const server = createServer(0);
afterAll(() => server.stop(true));

test("an unknown product is 404", async () => {
  const response = await fetch(new URL("/api/products/nope", server.url));
  expect(response.status).toBe(404);
});
