import { expect, test } from "bun:test";

import { compose } from "./compose.ts";

const write = (app: ReturnType<typeof compose>, id: string) =>
  app.request(`/reviews/${id}`, { method: "POST", body: JSON.stringify({ text: "clear" }) });

test("a review is written and listed", async () => {
  const app = compose();
  expect((await write(app, "s1")).status).toBe(201);
  expect(await (await app.request("/reviews/s1")).json()).toHaveLength(1);
});
