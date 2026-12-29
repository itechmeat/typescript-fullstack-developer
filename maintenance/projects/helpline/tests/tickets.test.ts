import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { createApp } from "../src/app.ts";

test("a ticket is created, listed and closed", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "helpline-"));
  const app = createApp(folder);
  t.after(async () => {
    await app.close();
    rmSync(folder, { recursive: true });
  });
  const made = await app.inject({ method: "POST", url: "/tickets", payload: { title: "Printer" } });
  assert.equal(made.statusCode, 201);
  assert.deepEqual((await app.inject("/tickets")).json(), [
    { id: 1, title: "Printer", state: "open" },
  ]);
  assert.equal(
    (await app.inject({ method: "POST", url: "/tickets/1/close" })).json().state,
    "closed",
  );
  assert.equal((await app.inject({ method: "POST", url: "/tickets/9/close" })).statusCode, 404);
});

test("a ticket needs a title", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "helpline-"));
  const app = createApp(folder);
  t.after(async () => {
    await app.close();
    rmSync(folder, { recursive: true });
  });
  const answer = await app.inject({ method: "POST", url: "/tickets", payload: {} });
  assert.equal(answer.statusCode, 400);
});
