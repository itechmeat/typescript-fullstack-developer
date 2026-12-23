/**
 * Template: the laws of the redaction, each with a seeded fault it catches.
 *
 * 1. A value under a key that names a secret never appears in the output, at
 *    any depth, in any spelling of the key, also inside errors.
 * 2. A secret that has a recognizable shape never appears, wherever it stands
 *    in a text, also when the text is too long and gets shortened.
 * 3. Data without secrets comes out unchanged. Without this law the best
 *    implementation would print nothing.
 * 4. Any value becomes one line of JSON. Nothing throws.
 *
 * 5. No parameter of a failed query appears, whatever it is and however often
 *    the error was wrapped. The error of an ORM lists them in its message.
 *
 * How to adapt: a name added in the SUBJECT block of redact.ts goes into
 * SECRET_NAMES here, an own secret format into `shapes`.
 * Reading: references/observability/redaction-and-privacy.md
 */
import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

import { isSecretKey, redactText, toLogFields, toLogValue } from "./redact.ts";

type Print = (value: Readonly<Record<string, unknown>>) => string;
const print: Print = (value) => JSON.stringify(toLogFields(value));

// SUBJECT: names of secrets in this system
const SECRET_NAMES = [
  ["password"],
  ["new", "password"],
  ["api", "key"],
  ["access", "token"],
  ["set", "cookie"],
  ["authorization"],
  ["client", "secret"],
  ["user", "email"],
  ["database", "url"],
  ["otp"],
] as const;

/** `newPassword`, `new_password`, `NEW-PASSWORD`, `x-new-password`. */
const secretKey = fc
  .tuple(
    fc.constantFrom(...SECRET_NAMES),
    fc.constantFrom<(words: readonly string[]) => string>(
      (words) => words.join("_"),
      (words) => words.join("-"),
      (words) => words.join("").toUpperCase(),
      (words) => words.map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`).join(""),
    ),
  )
  .map(([words, spell]) => spell(words));

/** Random and recognizable, so that finding it in the output means one thing only. */
const secret = fc
  .string({ unit: fc.constantFrom(..."0123456789abcdef".split("")), minLength: 24, maxLength: 40 })
  .map((hex) => `S3cr3t${hex}`);

const wrapInside = fc.constantFrom<(value: unknown) => unknown>(
  (value) => ({ inner: value, other: 1 }),
  (value) => [value, "x"],
  (value) => new Error("outer", { cause: value }),
  (value) => Object.assign(new Error("with context"), { context: { value } }),
);
const nesting = fc.array(wrapInside, { maxLength: 9 });

const lawSecretKeys = (implementation: Print) =>
  fc.property(secretKey, secret, nesting, (key, value, wrappers) => {
    const planted = wrappers.reduce<unknown>((inside, wrap) => wrap(inside), { [key]: value });
    expect(implementation({ request: planted })).not.toContain(value);
  });

const shapes = fc.constantFrom<(value: string) => string>(
  (value) => `Bearer ${value}`,
  (value) => `authorization: basic ${value}`,
  (value) => `postgres://app:${value}@db.internal/app`,
  // Not encoded, as in the message of a driver that refuses the address.
  (value) => `postgres://app:p@${value}/x@db.internal/app`,
  (value) => `https://example.com/reset?token=${value}&lang=en`,
  (value) => `https://example.com/callback?state=1&code=${value}`,
  (value) => `eyJ${value}.eyJ${value}.${value}`,
  (value) => `sk_live_${value}`,
  (value) => `-----BEGIN PRIVATE KEY-----\n${value}\n${value}`,
  (value) => `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n\n${value}`,
  (value) => `-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${value}`,
  (value) => `${value}@example.com`,
);
/** Also lengths at which the limit of the text cuts through the secret. */
const before = fc.oneof(
  fc.string({ maxLength: 30 }),
  fc.integer({ min: 8_050, max: 8_200 }).map((length) => "a b ".repeat(length / 4)),
);

const lawSecretText = (implementation: Print) =>
  fc.property(before, shapes, secret, fc.string(), (start, shape, value, end) => {
    const text = `${start} ${shape(value)} ${end}`;
    // `S3cr3t` and eight characters: also a part of the secret must not stay.
    const printed = implementation({ text, failure: new Error(text), [text]: 1 });
    expect(printed).not.toContain(value.slice(0, 14));
  });

/** No a, e, i and nothing after m: these letters cannot spell the name of a secret. */
const PLAIN_LETTERS = "bcdfghjklm ".split("");
const plainWord = fc.string({
  unit: fc.constantFrom(...PLAIN_LETTERS),
  minLength: 1,
  maxLength: 12,
});
const plainData = fc.dictionary(
  plainWord,
  fc.jsonValue({ maxDepth: 4, stringUnit: fc.constantFrom(...PLAIN_LETTERS) }),
);

const lawPlainData = (implementation: Print) =>
  fc.property(plainData, (data) => {
    expect(JSON.parse(implementation(data))).toEqual(JSON.parse(JSON.stringify(data)));
  });

/** Has the shape of what drizzle-orm 0.45.4 throws, with the cause of a PostgreSQL driver. */
function failedQuery(value: string): Error {
  const cause = Object.assign(new Error(`invalid input syntax: "${value}"`), {
    code: "22P02",
    detail: `Key (note)=(${value}) is refused`,
  });
  const query = "select * from notes where note = ?";
  return Object.assign(new Error(`Failed query: ${query}\nparams: ${value},1`, { cause }), {
    query,
    params: [value, 1],
  });
}
const wrapError = fc.constantFrom<(inner: Error) => Error>(
  (inner) => new Error("cannot load the note", { cause: inner }),
  (inner) => new Error(`cannot load: ${inner.message}`),
  (inner) => new Error(String(inner), { cause: inner }),
  (inner) => Object.assign(new Error("with context"), { context: { inner } }),
);
/** Without a shape or a name to recognize, also with lines that look like a stack. */
const opaque = fc
  .tuple(
    fc.string({ unit: fc.constantFrom(..."nopqrstuvw".split("")), minLength: 12 }),
    fc.constantFrom("", "\n    at ", "\nparams: "),
  )
  .map(([word, start]) => ({ word, value: `${start}${word}` }));

const lawQueryParameters = (implementation: Print) =>
  fc.property(opaque, fc.array(wrapError, { maxLength: 4 }), ({ word, value }, wrappers) => {
    const error = wrappers.reduce((inner, wrap) => wrap(inner), failedQuery(value));
    expect(implementation({ error })).not.toContain(word);
  });

const hostile = fc.anything({
  withBigInt: true,
  withBoxedValues: true,
  withDate: true,
  withMap: true,
  withNullPrototype: true,
  withObjectString: true,
  withSet: true,
  withSparseArray: true,
  withTypedArray: true,
});

const lawOneLine = (implementation: Print) =>
  fc.property(hostile, (value) => {
    const line = implementation({ value });
    expect(line).not.toContain("\n");
    expect(() => JSON.parse(line) as unknown).not.toThrow();
  });

describe("laws", () => {
  test("a value under a secret key never appears", async () => {
    await fc.assert(lawSecretKeys(print), { numRuns: 500 });
  });
  test("a secret with a known shape never appears in a text", async () => {
    await fc.assert(lawSecretText(print), { numRuns: 500 });
  });
  test("a parameter of a failed query never appears", async () => {
    await fc.assert(lawQueryParameters(print), { numRuns: 500 });
  });
  test("data without secrets is unchanged", async () => {
    await fc.assert(lawPlainData(print));
  });
  test("any value becomes one line of JSON", async () => {
    await fc.assert(lawOneLine(print), { numRuns: 500 });
  });
});

describe("the laws catch a seeded fault", () => {
  /** What a list of paths such as `["password", "*.password"]` does: two levels, one spelling. */
  const byPath: Print = (value) =>
    JSON.stringify(value, (key, inner: unknown) => (key === "password" ? "[redacted]" : inner));

  test("one spelling of the key", () => {
    expect(() => fc.assert(lawSecretKeys(byPath))).toThrow();
  });
  test("no look at the text", () => {
    expect(() => fc.assert(lawSecretText(byPath))).toThrow();
  });
  test("a failed query printed like any other error", () => {
    const asText: Print = (value) => redactText(String(value["error"]).replaceAll("Failed", ""));
    expect(() => fc.assert(lawQueryParameters(asText))).toThrow();
  });
  test("an output that says nothing", () => {
    expect(() => fc.assert(lawPlainData(() => "{}"))).toThrow();
  });
  test("plain JSON.stringify", () => {
    expect(() => fc.assert(lawOneLine((value) => JSON.stringify(value)))).toThrow();
  });
});

describe("named cases", () => {
  test("a request, a response and a class instance print their name only", () => {
    class Client {
      readonly url = "postgres://app:hunter2hunter2@db/app";
    }
    const request = new Request("https://example.com/?q=1", { headers: { cookie: "sid=1" } });
    expect(
      toLogFields({ request, client: new Client(), url: new URL("https://a.example/x") }),
    ).toEqual({ request: "[Request]", client: "[Client]", url: "https://a.example/x" });
  });

  test("an error prints its code, its context and its causes as a flat list", () => {
    const root = Object.assign(new Error("connect refused"), { code: "ECONNREFUSED" });
    const middle = Object.assign(new Error("query failed", { cause: root }), {
      code: "database-unavailable",
      context: { table: "notes", password: "hunter2" },
    });
    const printed = toLogValue(new TypeError("cannot load", { cause: middle }));
    expect(printed).toMatchObject({
      type: "TypeError",
      message: "cannot load",
      causes: [
        { code: "database-unavailable", context: { table: "notes", password: "[redacted]" } },
        { code: "ECONNREFUSED", message: "connect refused" },
      ],
    });
  });

  test("a failed query keeps its code and the place that ran it", () => {
    const printed = toLogValue(new Error("cannot load", { cause: failedQuery("x") }));
    expect(printed).toMatchObject({
      message: "cannot load",
      causes: [{ message: "Failed query [redacted]" }, { code: "22P02", message: "[redacted]" }],
    });
    expect(JSON.stringify(printed)).toContain("at failedQuery");
  });

  test("a cycle, a getter that throws and a cycle of causes end", () => {
    const loop: Record<string, unknown> = {};
    loop["self"] = loop;
    const first = new Error("first");
    first.cause = new Error("second", { cause: first });
    const broken = {
      get value(): string {
        throw new Error("no");
      },
    };
    expect(toLogFields({ loop, broken })).toEqual({
      loop: { self: "[circular]" },
      broken: { value: "[unreadable]" },
    });
    expect(toLogValue(first)).toMatchObject({ causes: [{ message: "second" }] });
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    expect(toLogFields({ proxy })).toEqual({ proxy: "[unreadable]" });
  });

  test("a missing secret is visible as missing", () => {
    expect(toLogFields({ apiKey: null, password: "x" })).toEqual({
      apiKey: null,
      password: "[redacted]",
    });
  });

  test("harmless words that look like secrets stay", () => {
    expect(["inputTokens", "pinned", "passed", "authorId", "keyboard"].filter(isSecretKey)).toEqual(
      [],
    );
    expect(redactText("skipped 3 of 5, see /docs/token-refresh")).toBe(
      "skipped 3 of 5, see /docs/token-refresh",
    );
    expect(redactText("GET http://localhost:3000/@ann failed")).toBe(
      "GET http://localhost:3000/@ann failed",
    );
  });

  test("a hostile text costs no time", () => {
    const start = performance.now();
    for (const piece of [
      "a",
      "a.",
      "eyJ",
      "://a",
      "?key",
      "-----BEGIN ",
      "a@a.",
      "://a:b",
      "-----BEGIN PRIVATE KEY-----",
    ]) {
      redactText(piece.repeat(8_192 / piece.length));
    }
    expect(performance.now() - start).toBeLessThan(500);
  });
});
