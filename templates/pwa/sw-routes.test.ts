/**
 * Template: the rules of sw-routes.ts. Place it next to it. Run with
 * `bun run test` (Vitest). Each rule has the case that must pass and the
 * near miss.
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test } from "vitest";

import { classify, navigationDenylist, type RequestFacts } from "./sw-routes.ts";

const ORIGIN = "https://app.example";
const facts = (path: string, over: Partial<RequestFacts> = {}): RequestFacts => ({
  url: new URL(path, ORIGIN),
  method: "GET",
  mode: "cors",
  destination: "",
  origin: ORIGIN,
  ...over,
});

test("a page load inside the app gets the app shell", () => {
  expect(classify(facts("/subjects/42", { mode: "navigate", destination: "document" }))).toBe(
    "navigation",
  );
});

test("a page load under an API or auth path never gets the shell", () => {
  expect(classify(facts("/api/export.csv", { mode: "navigate" }))).toBe("bypass");
  expect(classify(facts("/auth/callback?code=1", { mode: "navigate" }))).toBe("bypass");
  expect(navigationDenylist.some((re) => re.test("/api/export.csv"))).toBe(true);
  expect(navigationDenylist.some((re) => re.test("/apiary"))).toBe(false);
});

test("API reads are never cached, also for GET", () => {
  expect(classify(facts("/api/subjects"))).toBe("bypass");
});

test("writes and other origins always go to the network", () => {
  expect(classify(facts("/images/a.png", { method: "POST", destination: "image" }))).toBe("bypass");
  expect(classify(facts("https://cdn.example/images/a.png", { destination: "image" }))).toBe(
    "bypass",
  );
});

test("public images are cached, other images are not", () => {
  expect(classify(facts("/images/a.png", { destination: "image" }))).toBe("public-image");
  expect(classify(facts("/uploads/private.png", { destination: "image" }))).toBe("bypass");
});
