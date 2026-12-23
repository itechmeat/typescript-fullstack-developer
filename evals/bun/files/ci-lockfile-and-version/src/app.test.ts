import { expect, test } from "bun:test";

import { app } from "./app.ts";

test("greets", async () => {
  expect(await (await app.request("/hello/ada")).text()).toBe("hello ada");
});
