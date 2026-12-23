import { expect, test } from "bun:test";

import { orders } from "./orders.ts";

test("an order is accepted", async () => {
  const response = await orders.request("/", {
    method: "POST",
    body: JSON.stringify({ sku: "tea" }),
  });
  expect(response.status).toBe(201);
});
