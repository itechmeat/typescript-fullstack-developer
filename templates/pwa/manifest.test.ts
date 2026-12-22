/**
 * Template: the rules of manifest.ts as tests. Place it next to it. Run
 * with `bun run test` (Vitest). The pixel sizes of the icon files are
 * checked on the build by scripts/pwa/manifest-audit.ts, not here.
 * SUBJECT: add the cases of the project's own rules next to these.
 */

import { expect, test } from "vitest";

import { APP_BASE, manifest, urlsThatMustBeInScope } from "./manifest.ts";

const ORIGIN = "https://app.example";
const inScope = (url: string): boolean =>
  new URL(url, ORIGIN).href.startsWith(new URL(manifest.scope, ORIGIN).href);

test("the id is set and stays on the origin of start_url", () => {
  expect(manifest.id.length).toBeGreaterThan(0);
  expect(new URL(manifest.id, ORIGIN).origin).toBe(new URL(manifest.start_url, ORIGIN).origin);
});

test("scope equals the app base and ends with a slash", () => {
  expect(manifest.scope).toBe(APP_BASE);
  expect(manifest.scope.endsWith("/")).toBe(true);
});

test("every URL the manifest opens lies inside scope", () => {
  for (const url of urlsThatMustBeInScope(manifest))
    expect([url, inScope(url)]).toEqual([url, true]);
});

test("a URL outside scope is caught", () => {
  expect(inScope("/other/")).toBe(APP_BASE === "/");
  expect(inScope("https://elsewhere.example/")).toBe(false);
});

test("icons: 192 and 512 with purpose any, and a separate maskable icon", () => {
  const any = manifest.icons.filter((icon) => icon.purpose === "any").map((icon) => icon.sizes);
  expect(any).toContain("192x192");
  expect(any).toContain("512x512");
  expect(manifest.icons.some((icon) => icon.purpose === "maskable")).toBe(true);
  // "any maskable" in one entry shrinks the artwork where "any" is used.
  expect(manifest.icons.every((icon) => icon.purpose.split(" ").length === 1)).toBe(true);
});
