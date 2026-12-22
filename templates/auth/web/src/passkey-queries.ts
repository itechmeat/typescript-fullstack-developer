/**
 * Template: the passkeys of the signed-in user as a query.
 *
 * SUBJECT: nothing. Reading: references/auth/passkeys-and-two-factor.md
 * Checked against @better-auth/passkey 1.7.31.
 */
import { queryOptions } from "@tanstack/react-query";

import { authClient } from "./auth-client.ts";
import { privateKey } from "./private-queries.ts";

export const passkeysOptions = (userId: string) =>
  queryOptions({
    queryKey: privateKey(userId, "passkeys"),
    queryFn: async () => {
      const { data, error } = await authClient.passkey.listUserPasskeys();
      if (error !== null) throw new Error("Passkeys could not be read", { cause: error });
      return data;
    },
  });
