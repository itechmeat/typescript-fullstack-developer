import { expect, test } from "bun:test";

import { app } from "./app.ts";

test("ships an order", async () => {
  const response = await app.request("/orders/o1/ship", {
    method: "POST",
    headers: { "x-account-id": "acc1" },
  });
  expect(response.status).toBe(200);
});
