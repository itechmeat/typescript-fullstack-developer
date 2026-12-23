/**
 * Template: the client of Better Auth. Place it at `src/auth-client.ts`.
 *
 * - It has no address: the API is on the origin of the page, at `/api/auth`
 *   (in development through the proxy of Vite). The browser sends the cookie
 *   by itself; no code here ever holds a token.
 * - Every plugin of the server that has endpoints for the page has its
 *   client part here. A missing one is a type error at the call.
 * - The app reads the session from the query cache (session.ts), not from
 *   `authClient.useSession()`: two copies of "who is signed in" drift apart.
 *
 * SUBJECT: the plugins. Reading: references/auth/react-client.md
 * Checked against better-auth 1.7.32.
 */
import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  plugins: [passkeyClient(), twoFactorClient()],
  // Looks `fetch` up at every call. The library keeps the one it finds when this module is
  // loaded, and a stub of a test comes later than that.
  fetchOptions: { customFetchImpl: (input, init) => fetch(input, init) },
});
