/**
 * Template: the contract of push-message.ts. Run with `bun run test` (Vitest).
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test } from "vitest";

import { FALLBACK_MESSAGE, readPushMessage } from "./push-message.ts";

test("a well formed payload is read as sent", () => {
  expect(readPushMessage({ title: "New", body: "Two items", tag: "inbox", url: "/inbox" })).toEqual(
    {
      title: "New",
      body: "Two items",
      tag: "inbox",
      url: "/inbox",
    },
  );
});

test("a long text is cut, never dropped, and a long tag stays itself", () => {
  const long = "x".repeat(600);
  const message = readPushMessage({ title: long, body: long, tag: long, url: "/inbox" });
  expect([message.title.length, message.body.length]).toEqual([120, 500]);
  expect([message.tag, message.url]).toEqual([long, "/inbox"]);
});

test("anything unusable still yields a notification", () => {
  for (const input of [null, "text", 42, {}, { title: "" }, { title: 7 }]) {
    expect(readPushMessage(input)).toEqual(FALLBACK_MESSAGE);
  }
});

test("a link to another site is replaced by the app root", () => {
  expect(readPushMessage({ title: "x", url: "https://evil.example/" }).url).toBe("/");
  expect(readPushMessage({ title: "x", url: "//evil.example/" }).url).toBe("/");
  expect(readPushMessage({ title: "x", url: "/\\evil.example" }).url).toBe("/");
  expect(readPushMessage({ title: "x", url: "/\t/evil.example" }).url).toBe("/");
});
