/**
 * Template: the settings of authentication, parsed once at startup.
 *
 * - `AUTH_URL` is the origin the browser shows, not the address the process
 *   listens on. Cookies, links in mail, passkeys and the origin check are all
 *   derived from it, so it is never guessed from a request header.
 * - Plain http is refused outside localhost: the session cookie would travel
 *   in the open.
 * - `AUTH_SECRETS` is a list, newest first: `2:<new>,1:<old>`. The first one
 *   signs and encrypts, the others only decrypt what is stored.
 *
 * SUBJECT: `PASSKEY_RP_ID` and the extra origins, when the front end is not
 * on the origin of the API.
 * Reading: references/auth/secrets-and-logging.md
 * Checked against better-auth 1.7.32 and Zod 4.6.7.
 */
import * as z from "zod";

const MIN_SECRET_LENGTH = 32;

const isLocal = (url: URL): boolean => url.hostname === "localhost";

const Origin = z
  .url()
  .transform((value) => new URL(value))
  .refine((url) => url.protocol === "https:" || (url.protocol === "http:" && isLocal(url)), {
    error: "must be https (http only for localhost)",
  })
  .refine((url) => url.pathname === "/" && url.search === "" && url.hash === "", {
    error: "must be an origin, without a path",
  })
  // The library reads `https://*` as a pattern: every site would be trusted.
  .refine((url) => !url.hostname.includes("*"), { error: "must be one origin, without a wildcard" })
  .transform((url) => url.origin);

const Origins = z
  .string()
  .default("")
  .transform((value) => value.split(",").filter((item) => item !== ""))
  .pipe(z.array(Origin));

const Secrets = z
  .string()
  .transform((value, context) =>
    value.split(",").map((item) => {
      const match = /^(\d+):(.+)$/.exec(item);
      const secret = match?.[2] ?? "";
      if (secret.length < MIN_SECRET_LENGTH) {
        // Never put the value into the message: it ends up in a log.
        context.addIssue(`each entry is <version>:<at least ${MIN_SECRET_LENGTH} characters>`);
        return z.NEVER;
      }
      return { version: Number(match?.[1]), value: secret };
    }),
  )
  .refine((list) => new Set(list.map((item) => item.version)).size === list.length, {
    error: "each version may appear once",
  });

const Schema = z
  .object({
    AUTH_URL: Origin,
    AUTH_SECRETS: Secrets,
    /** Other origins whose pages may call the API with the cookie. Usually empty. */
    AUTH_TRUSTED_ORIGINS: Origins,
    /** The domain passkeys are bound to. Changing it later makes every passkey useless. */
    PASSKEY_RP_ID: z
      .string()
      .regex(/^[a-z0-9.-]*$/, { error: "must be a domain, without scheme and port" })
      .default(""),
  })
  .transform((env) => ({
    origin: env.AUTH_URL,
    secrets: env.AUTH_SECRETS,
    trustedOrigins: env.AUTH_TRUSTED_ORIGINS,
    passkeyRpId: env.PASSKEY_RP_ID || new URL(env.AUTH_URL).hostname,
    secureCookies: env.AUTH_URL.startsWith("https:"),
  }));

export type AuthConfig = z.output<typeof Schema>;

/** Throws with every bad variable named. The values are never printed. */
export function readAuthConfig(source: Readonly<Record<string, string | undefined>>): AuthConfig {
  const result = Schema.safeParse(source);
  if (result.success) return result.data;
  const problems = result.error.issues.map(
    (issue) => `${issue.path.map(String).join(".")}: ${issue.message}`,
  );
  throw new Error(`Invalid configuration:\n  ${problems.join("\n  ")}`);
}
