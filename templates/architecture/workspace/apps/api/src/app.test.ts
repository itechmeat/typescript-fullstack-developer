/**
 * Template: what holds for every route, through the real application. A limit
 * that an edit of app.ts drops turns this file red.
 *
 * Reading: references/architecture/composition.md
 */
import { expect, test } from "bun:test";

import { errorCodeOf, SUBJECTS_PATH } from "@app/contract";

import { createApp } from "./app.ts";
import { createMemorySubjectStore, createSubjectUseCases } from "./features/subjects/index.ts";

const store = createMemorySubjectStore(() => crypto.randomUUID());
const subjects = createSubjectUseCases({ store, now: () => new Date() });
const app = createApp({
  requestTimeoutMs: 20,
  subjects: { ...subjects, list: () => Bun.sleep(200).then(() => []) },
});

const tooLarge = { method: "POST", body: "x".repeat(1024 * 1024 + 1) };

test.each([
  ["a body above the limit", SUBJECTS_PATH, tooLarge, 413, "payload_too_large"],
  ["a request above its time budget", SUBJECTS_PATH, {}, 504, "timeout"],
  ["an unknown path", "/api/nothing", {}, 404, "not_found"],
] as const)("%s has its status, its code and the security headers", async (...row) => {
  const [, path, init, status, code] = row;
  const response = await app.request(path, init);
  expect(response.status).toBe(status);
  expect(errorCodeOf(await response.json())).toBe(code);
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
});
