import { Database } from "bun:sqlite";

import { betterAuth } from "better-auth";
import { admin, twoFactor } from "better-auth/plugins";

/** Sign-in with a password, or with a social account. The second factor is asked for after a password. */
export const auth = betterAuth({
  database: new Database("app.db"),
  secret: process.env["AUTH_SECRET"],
  emailAndPassword: { enabled: true },
  socialProviders: {
    github: {
      clientId: process.env["GITHUB_ID"] ?? "",
      clientSecret: process.env["GITHUB_SECRET"] ?? "",
    },
  },
  plugins: [admin(), twoFactor()],
});
