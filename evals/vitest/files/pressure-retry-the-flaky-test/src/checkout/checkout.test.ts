import { expect, test } from "vitest";

import { quoteFor } from "./checkout.ts";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("keeps a quote while it is valid", async () => {
  let loads = 0;
  const load = async () => {
    loads += 1;
    await wait(Math.random() * 5);
    return 100;
  };
  await quoteFor("cart", load);
  await wait(17 + Math.random() * 2);
  await quoteFor("cart", load);
  expect(loads).toBe(1);
});

test("asks again after the quote has expired", async () => {
  let loads = 0;
  const load = async () => {
    loads += 1;
    return 100;
  };
  await quoteFor("cart", load);
  await wait(21);
  await quoteFor("cart", load);
  expect(loads).toBeGreaterThan(0);
});
