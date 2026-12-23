/**
 * Template: tests of what the app adds around the routes: the error shape,
 * 404 and 405, security headers, CORS, the body limit, the time budget and
 * the configuration.
 *
 * These are the rules a refactoring of the middleware order breaks without
 * any route test noticing. Keep them when the routes change.
 *
 * How to adapt: change `config` and the expected origins; add a case for
 * every middleware the app gains.
 *
 * Reading: references/hono/testing.md, references/hono/security.md
 */
import { describe, expect, test } from "bun:test";
import { setTimeout as delay } from "node:timers/promises";

import { HTTPException } from "hono/http-exception";

import { createApp } from "./app.ts";
import { issueToken } from "./auth.ts";
import { createClient } from "./client.ts";
import { ConfigError, readConfig } from "./config.ts";
import type { ErrorBody } from "./error-body.ts";
import { ErrorBodySchema } from "./openapi.ts";
import { createMemoryNoteStore, type NoteStore } from "./subject-routes.ts";

const config = {
  CORS_ORIGINS: ["https://app.example"],
  JWT_SECRET: "test-secret-test-secret-test-secret!",
  JWT_ISSUER: "test",
  JWT_AUDIENCE: "api",
  BODY_LIMIT: 1024,
  REQUEST_TIMEOUT_MS: 100,
};

const auth = { secret: config.JWT_SECRET, issuer: "test", audience: "api" };
const signedIn = async () => ({
  headers: { Authorization: `Bearer ${await issueToken(auth, { id: "u1", role: "editor" })}` },
});

/** The app over a store whose list() is `list`. */
const appWith = (list: NoteStore["list"], budgetMs = config.REQUEST_TIMEOUT_MS) =>
  createApp({
    config: { ...config, REQUEST_TIMEOUT_MS: budgetMs },
    notes: { ...createMemoryNoteStore(), list },
  });

/** Runs `work` and gives what it printed with console.error. */
async function loggedBy(work: () => Promise<void>): Promise<unknown[]> {
  const logged: unknown[] = [];
  const original = console.error;
  console.error = (...args: unknown[]) => void logged.push(...args);
  try {
    await work();
  } finally {
    console.error = original;
  }
  return logged;
}

const errorOf = async (res: Response): Promise<ErrorBody["error"]> =>
  ErrorBodySchema.parse(await res.json()).error;

describe("errors", () => {
  test("an unknown path is 404 in the error shape", async () => {
    const res = await createApp({ config }).request("/nope");
    expect(res.status).toBe(404);
    expect((await errorOf(res)).code).toBe("not_found");
  });

  test("a known path with a wrong method is 405 with Allow", async () => {
    const res = await createApp({ config }).request("/api/notes", { method: "PUT" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("GET, HEAD, POST");
    expect((await errorOf(res)).code).toBe("method_not_allowed");
  });

  test("the headers of a thrown response survive, those of its body do not", async () => {
    const app = createApp({ config });
    app.get("/busy", () => {
      const headers = { "Retry-After": "7", "Content-Type": "text/plain", "Content-Length": "4" };
      throw new HTTPException(429, { res: new Response("busy", { status: 429, headers }) });
    });
    const res = await app.request("/busy");
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("7");
    expect(res.headers.get("Content-Type")).toStartWith("application/json");
    expect((await errorOf(res)).code).toBe("too_many_requests");
  });

  test("a thrown 503 is logged and its message stays on the server", async () => {
    const app = createApp({ config });
    app.get("/down", () => {
      throw new HTTPException(503, { message: "replica db-7 is gone" });
    });
    const logged = await loggedBy(async () => {
      const res = await app.request("/down");
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).not.toContain("db-7");
    });
    expect(logged.some((entry) => entry instanceof HTTPException)).toBe(true);
  });

  test("an unexpected error is 500 without its message, logged with the request id", async () => {
    const app = createApp({ config });
    app.get("/boom", () => {
      throw new Error("connection string with password");
    });
    let id: string | null = null;
    const logged = await loggedBy(async () => {
      const res = await app.request("/boom");
      expect(res.status).toBe(500);
      expect(JSON.stringify(await res.json())).not.toContain("password");
      id = res.headers.get("X-Request-Id");
    });
    expect(String(logged[0])).toContain(String(id));
  });

  test("an AbortError that the request did not cause is a bug: 500 and logged", async () => {
    const app = appWith(() => Promise.reject(new DOMException("pool closed", "AbortError")));
    const logged = await loggedBy(async () => {
      expect((await app.request("/api/notes", await signedIn())).status).toBe(500);
    });
    expect(logged).not.toBeEmpty();
  });
});

describe("security headers and CORS", () => {
  test("every response carries the secure headers and a request id, errors too", async () => {
    const res = await createApp({ config }).request("/nope");
    expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(res.headers.get("Strict-Transport-Security")).toStartWith("max-age=");
    expect(res.headers.get("X-Request-Id")).toBeString();
  });

  test("an allowed origin gets CORS headers, also on an error response", async () => {
    const res = await createApp({ config }).request("/api/notes", {
      headers: { Origin: "https://app.example" },
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example");
    expect(res.headers.get("Access-Control-Allow-Credentials")).toBe("true");
  });

  test("another origin gets no Access-Control-Allow-Origin", async () => {
    const res = await createApp({ config }).request("/api/notes", {
      headers: { Origin: "https://evil.example" },
    });
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("a preflight is answered with 204 and the allowed headers", async () => {
    const res = await createApp({ config }).request("/api/notes", {
      method: "OPTIONS",
      headers: {
        Origin: "https://app.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type,authorization",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Headers")).toBe("Content-Type,Authorization");
  });
});

describe("limits", () => {
  test("a body over the limit is 413 in the error shape", async () => {
    const res = await createApp({ config }).request("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: "x".repeat(2000) }),
    });
    expect(res.status).toBe(413);
    expect((await errorOf(res)).code).toBe("payload_too_large");
  });

  test("a request over its budget is 504 and the store call sees the abort", async () => {
    let storeSawAbort = false;
    const app = appWith(
      (_query, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            storeSawAbort = true;
            reject(signal.reason instanceof Error ? signal.reason : new Error("aborted"));
          });
        }),
    );
    const res = await app.request("/api/notes", await signedIn());
    expect(res.status).toBe(504);
    expect((await errorOf(res)).code).toBe("timeout");
    expect(storeSawAbort).toBe(true);
  });

  test("a client that leaves stops the store call, and nothing is logged", async () => {
    const leaving = new AbortController();
    // Node APIs reject with an AbortError that is no DOMException.
    const app = appWith((_query, signal) => {
      queueMicrotask(() => leaving.abort());
      return delay(60_000, [], { signal });
    }, 60_000);
    const logged = await loggedBy(async () => {
      const init = { ...(await signedIn()), signal: leaving.signal };
      expect((await app.request("/api/notes", init)).status).toBe(504);
    });
    expect(logged).toEqual([]);
  });

  test("the budget also covers a body that arrives too slowly", async () => {
    const body = new ReadableStream({ start: (sent) => sent.enqueue(new Uint8Array(1)) });
    const res = await createApp({ config }).request("/api/notes", { method: "POST", body });
    expect(res.status).toBe(504);
  });
});

describe("the typed client", () => {
  test("calls its base URL and types the error body", async () => {
    const app = createApp({ config });
    const urls: string[] = [];
    const client = createClient("http://api.test", {
      fetch: (input: string | URL | Request, init?: RequestInit) => {
        urls.push(input instanceof Request ? input.url : String(input));
        return app.request(input, init);
      },
    });
    const res = await client.api.notes.$get({ query: { limit: "0" } }, await signedIn());
    if (res.status !== 400) throw new Error(`unexpected ${res.status}`);
    expect((await res.json()).error.code).toBe("invalid_input");
    expect(urls).toEqual(["http://api.test/api/notes?limit=0"]);
  });
});

describe("configuration", () => {
  test("every bad variable is named, no value is printed", () => {
    const read = () =>
      readConfig({ CORS_ORIGINS: "not-a-url", JWT_SECRET: "short", PORT: "70000" });
    expect(read).toThrow(ConfigError);
    try {
      read();
    } catch (error) {
      if (!(error instanceof ConfigError)) throw error;
      const problems = error.problems.join("\n");
      for (const key of ["PORT", "CORS_ORIGINS", "JWT_SECRET", "JWT_ISSUER", "JWT_AUDIENCE"])
        expect(problems).toContain(key);
      expect(problems).not.toContain("short");
    }
  });

  test.each(["https://app.example/", "https://app.example/admin", "localhost:3000"])(
    "%s is not an origin",
    (url) => {
      expect(() => readConfig({ CORS_ORIGINS: url })).toThrow("CORS_ORIGINS");
    },
  );

  test("an empty value means the default, never 0", () => {
    const parsed = readConfig({
      CORS_ORIGINS: "https://app.example",
      JWT_SECRET: "x".repeat(32),
      JWT_ISSUER: "i",
      JWT_AUDIENCE: "a",
      PORT: "",
      BODY_LIMIT: " ",
    });
    expect(parsed.PORT).toBe(3000);
    expect(parsed.BODY_LIMIT).toBe(1024 * 1024);
    expect(() => readConfig({ PORT: "0x10" })).toThrow("PORT");
  });

  test("defaults fill what is optional", () => {
    const parsed = readConfig({
      CORS_ORIGINS: "https://a.example, https://b.example",
      JWT_SECRET: config.JWT_SECRET,
      JWT_ISSUER: "test",
      JWT_AUDIENCE: "api",
    });
    expect(parsed).toMatchObject({
      PORT: 3000,
      HOST: "127.0.0.1",
      CORS_ORIGINS: ["https://a.example", "https://b.example"],
    });
  });
});
