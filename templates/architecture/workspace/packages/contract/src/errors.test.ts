/**
 * Statement: a client reads every known code as itself, and everything else
 * (a code of a newer server, a body of another shape) as "unknown". Details
 * of any form do not cost it the code. It never
 * throws. The seeded fault trusts the text it received.
 */
import { expect, test } from "bun:test";

import * as fc from "fast-check";

import { ERROR_CODES, errorCodeOf, isErrorCode } from "./index.ts";

type Reader = (body: unknown) => string;

const code = fc.oneof(fc.constantFrom(...ERROR_CODES), fc.string());

async function readsOnlyKnownCodes(read: Reader): Promise<void> {
  await fc.assert(
    fc.property(code, fc.string(), fc.jsonValue(), (sent, message, details) => {
      expect(read({ error: { code: sent, message, details } })).toBe(
        isErrorCode(sent) ? sent : "unknown",
      );
    }),
  );
}

test("a known code is read as itself, any other as unknown", async () => {
  await readsOnlyKnownCodes(errorCodeOf);
});

test("control: the law catches a reader that trusts the text", async () => {
  const trusting: Reader = (body) =>
    typeof body === "object" && body !== null && "error" in body
      ? String(Object.values(body.error ?? {})[0])
      : "unknown";
  await expect(readsOnlyKnownCodes(trusting)).rejects.toThrow();
});

test("a body of any other shape is unknown", async () => {
  await fc.assert(
    fc.property(fc.jsonValue(), (body) => {
      expect(errorCodeOf(body)).toBe("unknown");
    }),
  );
});
