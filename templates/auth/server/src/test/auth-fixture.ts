/**
 * Template: the real application on a real database, and users to call it as.
 *
 * - The configuration under test is the one of production (`createAuth`).
 *   Only the mail service and the breach check are replaced: neither is
 *   ours and both need a network.
 * - `userIn` makes a signed-in user without the forms, through the plugin
 *   `testUtils`. The plugin can sign in as anybody, so it lives in a second
 *   instance that only this file creates. Never add it to auth.ts.
 * - Use `userIn` in tests about something else. A test of sign-in itself
 *   goes through the endpoints (auth.test.ts).
 *
 * SUBJECT: nothing. Reading: references/auth/testing.md
 */
import { betterAuth } from "better-auth";
import { testUtils } from "better-auth/plugins";
import { eq } from "drizzle-orm";

import { createAuthApp } from "../auth-app.ts";
import { readAuthConfig } from "../auth-config.ts";
import type { AuthLog } from "../auth-events.ts";
import { type AuthMail, createAuth } from "../auth.ts";
import { bestEffortMail } from "../best-effort-mail.ts";
import { member, organization, session } from "../db/auth-schema.ts";
import { createTestDatabase } from "../db/test-db.ts";
import type { Assurance } from "../policy.ts";

export const ORIGIN = "https://app.test";

export interface TestUser {
  readonly id: string;
  /** Headers of a request from our own page with this user's cookie. */
  readonly headers: Readonly<Record<string, string>>;
}

export interface FixtureOptions {
  readonly origin?: string;
  /** Default: keeps the mails in `mails`. */
  readonly sendMail?: (mail: AuthMail) => Promise<void>;
}

/** Everything authentication and its library have written, in order. */
interface AuthLine {
  readonly event: string;
  readonly fields: Parameters<AuthLog["info"]>[1];
  readonly thrown?: unknown;
}

function createLines(): { readonly log: AuthLog; readonly lines: readonly AuthLine[] } {
  const lines: AuthLine[] = [];
  const write: AuthLog["error"] = (event, fields, thrown) => {
    lines.push({ event, fields, thrown });
  };
  return { log: { info: write, warn: write, error: write }, lines };
}

export function createAuthFixture({ origin = ORIGIN, sendMail }: FixtureOptions = {}) {
  const database = createTestDatabase();
  const { db } = database;
  const mails: AuthMail[] = [];
  const { log, lines } = createLines();
  const mail = bestEffortMail<AuthMail>(
    sendMail ?? (async (message) => void mails.push(message)),
    log,
  );
  const auth = createAuth({
    config: readAuthConfig({ AUTH_URL: origin, AUTH_SECRETS: `1:${crypto.randomUUID()}` }),
    db,
    mail,
    log,
    checkBreachedPasswords: false,
  });
  // The limiter of the library counts in the memory of the process, across instances. An
  // address of its own keeps the attempts of one test out of the next.
  const ip = `2001:db8:${crypto.randomUUID().slice(0, 4)}:${crypto.randomUUID().slice(0, 4)}::1`;
  const app = createAuthApp({ auth, db, clientIp: () => ip });
  const helper = betterAuth({
    ...auth.options,
    plugins: [...auth.options.plugins, testUtils()],
  });

  return {
    app,
    auth,
    db,
    mails,
    lines,
    dispose: database.dispose,

    /** Sends JSON as a page of `from` does. */
    post: async (
      path: string,
      body: unknown,
      headers: Readonly<Record<string, string>> = {},
    ): Promise<Response> =>
      app.request(path, {
        method: "POST",
        headers: { Origin: origin, "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),

    organization: (name: string): string => {
      const id = Bun.randomUUIDv7();
      db.insert(organization).values({ id, name, slug: id, createdAt: new Date() }).run();
      return id;
    },

    /** A signed-in user with a role in each of the given organizations. */
    userIn: async (
      roles: Readonly<Record<string, string>> = {},
      assurance: Assurance = "one-factor",
    ): Promise<TestUser> => {
      const { test } = await helper.$context;
      const { id } = await test.saveUser(
        test.createUser({ email: `${crypto.randomUUID()}@app.test`, emailVerified: true }),
      );
      const createdAt = new Date();
      const memberships = Object.entries(roles).map(([organizationId, role]) => ({
        id: Bun.randomUUIDv7(),
        organizationId,
        userId: id,
        role,
        createdAt,
      }));
      if (memberships.length > 0) db.insert(member).values(memberships).run();
      const { headers } = await test.login({ userId: id });
      db.update(session).set({ assurance }).where(eq(session.userId, id)).run();
      return {
        id,
        headers: {
          Cookie: headers.get("cookie") ?? "",
          Origin: origin,
          "Content-Type": "application/json",
        },
      };
    },
  };
}

export type AuthFixture = ReturnType<typeof createAuthFixture>;

/** The cookies of an answer, as the browser sends them back. */
export const cookiesOf = (response: Response): string =>
  response.headers
    .getSetCookie()
    .map((cookie) => cookie.split(";", 1)[0] ?? "")
    .join("; ");
