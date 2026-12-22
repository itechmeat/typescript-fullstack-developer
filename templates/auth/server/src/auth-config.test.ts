/**
 * Template: the settings that must stop the start.
 * Reading: references/auth/secrets-and-logging.md
 */
import { describe, expect, test } from "bun:test";

import { readAuthConfig } from "./auth-config.ts";

const SECRET = "0123456789abcdef0123456789abcdef";
const good = { AUTH_URL: "https://app.test", AUTH_SECRETS: `1:${SECRET}` };

test("https origin: secure cookies, and the host as the passkey domain", () => {
  expect(readAuthConfig(good)).toMatchObject({
    origin: "https://app.test",
    secureCookies: true,
    passkeyRpId: "app.test",
    trustedOrigins: [],
  });
});

test("http is accepted for localhost only", () => {
  const local = readAuthConfig({ ...good, AUTH_URL: "http://localhost:5173" });
  expect(local.secureCookies).toBe(false);
});

test("the newest secret stays first", () => {
  const { secrets } = readAuthConfig({ ...good, AUTH_SECRETS: `2:${SECRET}x,1:${SECRET}` });
  expect(secrets.map((secret) => secret.version)).toEqual([2, 1]);
});

describe("refused at the start", () => {
  test.each([
    ["plain http", { ...good, AUTH_URL: "http://app.test" }, "AUTH_URL"],
    ["a path", { ...good, AUTH_URL: "https://app.test/api" }, "AUTH_URL"],
    ["no secret", { AUTH_URL: good.AUTH_URL }, "AUTH_SECRETS"],
    ["a short secret", { ...good, AUTH_SECRETS: "1:short" }, "AUTH_SECRETS"],
    ["no version", { ...good, AUTH_SECRETS: SECRET }, "AUTH_SECRETS"],
    ["a version twice", { ...good, AUTH_SECRETS: `1:${SECRET},1:${SECRET}` }, "AUTH_SECRETS"],
    ["any origin", { ...good, AUTH_TRUSTED_ORIGINS: "*" }, "AUTH_TRUSTED_ORIGINS"],
  ])("%s", (_, source, variable) => {
    expect(() => readAuthConfig(source)).toThrow(variable);
  });

  test("the message does not hold the secret", () => {
    let message = "";
    try {
      readAuthConfig({ ...good, AUTH_SECRETS: "1:hunter2" });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("AUTH_SECRETS");
    expect(message).not.toContain("hunter2");
  });
});
