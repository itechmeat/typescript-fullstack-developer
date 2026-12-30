import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createApp } from "../src/app.ts";

test("a member is created and gets a reward", async (t) => {
  const server = createApp(mkdtempSync(join(tmpdir(), "club-"))).listen(0);
  t.after(() => server.close());
  const url = `http://localhost:${(server.address() as AddressInfo).port}`;
  const post = (path: string, body: unknown) =>
    fetch(url + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  assert.deepEqual(await (await post("/members", { name: "Ada", points: 5 })).json(), {
    id: 1,
    name: "Ada",
    points: 5,
  });
  assert.equal((await post("/members/1/reward", { points: 3 })).status, 200);
  assert.deepEqual(await (await fetch(`${url}/members/1`)).json(), {
    id: 1,
    name: "Ada",
    points: 8,
  });
});
