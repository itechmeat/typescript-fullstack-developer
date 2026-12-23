/**
 * Template: the test of a module whose effect crosses the process border,
 * with the global `fetch` replaced by `vi.stubGlobal`. The config sets
 * `unstubGlobals: true`, so the real `fetch` is back before the next test.
 *
 * The request is part of the contract with the mail service, so asserting
 * its method, address and body is not coupling to the implementation.
 *
 * How to adapt: replace the SUBJECT tests; stub only the border, never a
 * function of your own module.
 *
 * Reading: references/vitest/test-doubles.md
 */
import { expect, test, vi } from "vitest";

import { sendWelcome } from "./subject-mailer.ts";

function answer(status: number) {
  return vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status }));
}

// SUBJECT -------------------------------------------------------------------

test("posts the address as JSON to the mail service", async () => {
  const fetchStub = answer(202);
  vi.stubGlobal("fetch", fetchStub);

  await sendWelcome("ada@example.com");

  const [url, init] = fetchStub.mock.calls[0] ?? [];
  expect(url).toBe("https://mail.invalid/v1/welcome");
  expect(init?.method).toBe("POST");
  expect(new Headers(init?.headers).get("content-type")).toBe("application/json");
  expect(init?.body).toBe(JSON.stringify({ to: "ada@example.com" }));
});

test("an answer outside 2xx is an error that names the status", async () => {
  vi.stubGlobal("fetch", answer(503));

  await expect(sendWelcome("ada@example.com")).rejects.toThrow("mail service answered 503");
});
