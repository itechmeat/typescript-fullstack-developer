/**
 * Template: the API of the routing tests, behind a stubbed `fetch`. Place it
 * at `src/test/fake-api.ts`. The query functions, their schemas and the
 * loaders run as in the app; only the network is replaced.
 *
 * It behaves like the server it stands for: without a session it answers 401
 * to every private request. A guard that lets a loader run too early shows
 * up in `requests`.
 *
 * Signing in and out is answered at the addresses of `session.ts` and at
 * those of the client of the topic `auth`, so the tests stay as they are when
 * that topic replaces the session.
 *
 * SUBJECT: the endpoints. `unstubGlobals: true` in the Vitest configuration
 * of the topic `vitest` removes the stub after each test.
 * Reading: references/routing/testing.md
 */

import { vi } from "vitest";

export const ADA = { id: "s1", name: "Ada" };
export const BOB = { id: "s2", name: "Bob" };
const USER = { id: "u1", name: "Kim" };
/** Method and path of what starts and ends a session. */
const SIGN_IN: ReadonlySet<string> = new Set(["POST /api/session", "POST /api/auth/sign-in/email"]);
const SIGN_OUT: ReadonlySet<string> = new Set(["DELETE /api/session", "POST /api/auth/sign-out"]);

interface ApiOptions {
  readonly signedIn: boolean;
  /** What the server knows. Stub again with other records to change them. */
  readonly subjects?: readonly { readonly id: string; readonly name: string }[];
  /** The server answers 503 to a sign-out and keeps the session. */
  readonly signOutFails?: boolean;
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status });
}

/** The error shape of the API, topic `hono`. */
const refusal = (status: number, code: string): Response =>
  json(status, { error: { code, message: "not for the screen" } });

/** Stubs `fetch` and returns the requests as "GET /api/subjects?filter=". */
export function stubApi({
  signedIn,
  subjects = [ADA, BOB],
  signOutFails = false,
}: ApiOptions): string[] {
  const requests: string[] = [];
  let user = signedIn ? USER : null;

  function answer(method: string, url: URL): Response {
    const call = `${method} ${url.pathname}`;
    if (SIGN_OUT.has(call)) {
      if (signOutFails) return refusal(503, "unavailable");
      user = null;
    }
    if (SIGN_IN.has(call)) user = USER;
    if (SIGN_IN.has(call) || SIGN_OUT.has(call) || url.pathname === "/api/session") {
      return json(200, { user });
    }
    if (user === null) return refusal(401, "unauthorized");
    if (url.pathname === "/api/subjects") {
      const filter = (url.searchParams.get("filter") ?? "").toLowerCase();
      return json(
        200,
        subjects.filter(({ name }) => name.toLowerCase().includes(filter)),
      );
    }
    const found = subjects.find(({ id }) => url.pathname === `/api/subjects/${id}`);
    return found === undefined ? refusal(404, "not_found") : json(200, found);
  }

  vi.stubGlobal("fetch", (input: string | URL, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const url = new URL(input, location.origin);
    requests.push(`${method} ${url.pathname}${url.search}`);
    return Promise.resolve(answer(method, url));
  });
  return requests;
}
