import { expect, test } from "bun:test";

import { app } from "./app.ts";

test("an admin reads an invoice", async () => {
  const response = await app.request("/api/invoices/inv_1", {
    headers: { authorization: "Bearer token-a" },
  });
  expect(response.status).toBe(200);
});
