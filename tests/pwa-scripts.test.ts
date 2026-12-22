/**
 * Laws and controls for the scripts of the topic `pwa`.
 *
 * Statements:
 *   P1  For every image size, the size manifest-audit reads from a PNG,
 *       GIF, JPEG or WebP header is the size that was written, whatever
 *       segments come before the frame header of a JPEG.
 *   P2  For every precache list, precache-audit extracts the same list from
 *       a worker, whatever code surrounds it and whatever the URLs contain
 *       (quotes, brackets, backslashes).
 *   P3  Neither audit passes on nothing: an empty manifest and a worker
 *       without a precache list both exit 1.
 *   P4  An HTML comment never changes which manifest link manifest-audit
 *       finds, whatever the comment contains.
 *   P5  A bundler hash of eight or more characters counts as a hash whether
 *       or not it holds a digit (Rolldown wrote `index-BAqQKVfH.js`), and a
 *       name made of lower-case words and hyphens never does.
 *   P6  For every PNG size and every app base path, placeholder-images
 *       writes the file the manifest names, manifest-audit reads the size
 *       the manifest states from it, and its pixel data has that size.
 *   P7  placeholder-images never overwrites a file, whatever it holds, and
 *       without --write it writes nothing and exits 1 when a file is
 *       missing.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/pwa-scripts.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const manifestAudit = join(SKILL, "scripts/pwa/manifest-audit.ts");
const precacheAudit = join(SKILL, "scripts/pwa/precache-audit.ts");
const placeholderImages = join(SKILL, "scripts/pwa/placeholder-images.ts");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** An exported function of a script. Its result stays unknown: the tests compare it as a whole. */
function exported(module: unknown, name: string): (argument: unknown) => unknown {
  const value: unknown = isRecord(module) ? module[name] : undefined;
  if (typeof value !== "function") throw new Error(`the script exports no function ${name}`);
  return (argument: unknown): unknown => Reflect.apply(value, undefined, [argument]);
}

const manifestModule: unknown = await import(manifestAudit);
const precacheModule: unknown = await import(precacheAudit);
const imageInfo = exported(manifestModule, "imageInfo");
const extractPrecacheList = exported(precacheModule, "extractPrecacheList");
const hasHash = exported(precacheModule, "hasHash");

interface ManifestReport {
  readonly manifest: string | null;
  readonly findings: readonly { readonly rule: string }[];
}

function isManifestReport(value: unknown): value is ManifestReport {
  if (!isRecord(value)) return false;
  const { manifest, findings } = value;
  return (
    (manifest === null || typeof manifest === "string") &&
    Array.isArray(findings) &&
    findings.every((item: unknown) => isRecord(item) && typeof item["rule"] === "string")
  );
}

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "pwa-scripts-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16be = (n: number) => [(n >>> 8) & 255, n & 255];
const u16le = (n: number) => [n & 255, (n >>> 8) & 255];
const u24le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255];

const png = (w: number, h: number) =>
  new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    13,
    10,
    26,
    10,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    ...u32(w),
    ...u32(h),
    8,
    2,
    0,
    0,
    0,
  ]);
const gif = (w: number, h: number) =>
  new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, ...u16le(w), ...u16le(h), 0, 0, 0]);
const webpX = (w: number, h: number) =>
  new Uint8Array([
    ...new TextEncoder().encode("RIFF"),
    0,
    0,
    0,
    0,
    ...new TextEncoder().encode("WEBPVP8X"),
    10,
    0,
    0,
    0,
    0,
    0,
    0,
    0,
    ...u24le(w - 1),
    ...u24le(h - 1),
  ]);
const jpeg = (w: number, h: number, segments: readonly number[]) => {
  const app = segments.flatMap((len, i) => [
    0xff,
    0xe0 + (i % 16),
    ...u16be(len + 2),
    ...Array.from({ length: len }, () => 0x20),
  ]);
  return new Uint8Array([
    0xff,
    0xd8,
    ...app,
    0xff,
    0xc0,
    0,
    17,
    8,
    ...u16be(h),
    ...u16be(w),
    3,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
};

test("P1: the header reader returns the written size for every format and size", async () => {
  const side = fc.integer({ min: 1, max: 16383 });
  await fc.assert(
    fc.property(
      side,
      side,
      fc.array(fc.integer({ min: 0, max: 300 }), { maxLength: 4 }),
      (w, h, segments) => {
        expect(imageInfo(png(w, h))).toEqual({ type: "image/png", width: w, height: h });
        expect(imageInfo(webpX(w, h))).toEqual({ type: "image/webp", width: w, height: h });
        if (w <= 65535 && h <= 65535) {
          expect(imageInfo(gif(w, h))).toEqual({ type: "image/gif", width: w, height: h });
          expect(imageInfo(jpeg(w, h, segments))).toEqual({
            type: "image/jpeg",
            width: w,
            height: h,
          });
        }
      },
    ),
    { numRuns: 300 },
  );
});

test("P2: the precache list is extracted unchanged from any surrounding code", async () => {
  const entry = fc.record({
    url: fc.string({ minLength: 1, maxLength: 30 }),
    revision: fc.option(fc.string({ maxLength: 12 }), { nil: null }),
  });
  const code = fc.constantFrom(
    "",
    "var a=[1,2];",
    'const s="]}";',
    "f([[]]);",
    "/* [ { */",
    "x={a:[{b:1}]};",
  );
  await fc.assert(
    fc.property(
      fc.array(entry, { minLength: 1, maxLength: 8 }),
      code,
      code,
      (entries, before, after) => {
        const list = JSON.stringify(entries.map((e) => ({ revision: e.revision, url: e.url })));
        const source = `${before}precacheAndRoute(${list});${after}`;
        expect(extractPrecacheList(source)).toEqual(
          entries.map((e) => ({ url: e.url, revision: e.revision })),
        );
      },
    ),
    { numRuns: 300 },
  );
});

function run(script: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  return result.status;
}

test("P3: neither audit passes on nothing", () => {
  const dist = join(scratch, "dist");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "manifest.webmanifest"), "{}");
  writeFileSync(join(dist, "sw.js"), 'self.addEventListener("fetch", () => {});');
  expect(run(manifestAudit, ["--manifest", join(dist, "manifest.webmanifest")])).toBe(1);
  expect(run(precacheAudit, ["--dist", dist])).toBe(1);
});

test("P4: a manifest link inside an HTML comment is not a link", async () => {
  const dist = join(scratch, "p4");
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, "app.webmanifest"), "{}");
  await fc.assert(
    fc.property(
      fc.constantFrom(
        '<link rel="manifest">',
        '<link rel="manifest" href="/nope.json">',
        "<link rel=manifest>",
      ),
      fc.boolean(),
      (inComment, linked) => {
        const real = linked ? '<link rel="manifest" href="/app.webmanifest">' : "";
        writeFileSync(
          join(dist, "index.html"),
          `<!doctype html><!-- ${inComment} --><head>${real}</head>`,
        );
        const result = spawnSync(process.execPath, [manifestAudit, "--dist", dist, "--json"], {
          encoding: "utf8",
        });
        const report: unknown = JSON.parse(result.stdout);
        if (!isManifestReport(report))
          throw new Error(`manifest-audit printed no report: ${result.stdout}`);
        expect(report.manifest === null).toBe(!linked);
        expect(report.findings.some((f) => f.rule === "manifest-link")).toBe(!linked);
      },
    ),
    { numRuns: 12 },
  );
});

test("P5: a bundler hash counts with or without a digit; lower-case words never do", async () => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-".split("");
  const hash = fc
    .array(fc.constantFrom(...alphabet), { minLength: 8, maxLength: 12 })
    .map((chars) => chars.join(""))
    .filter((text) => /[0-9]/.test(text) || (/[A-Z]/.test(text) && /[a-z]/.test(text)));
  const word = fc.stringMatching(/^[a-z]{1,8}$/);
  await fc.assert(
    fc.property(word, hash, fc.constantFrom("js", "css", "png", "woff2"), (name, h, ext) => {
      expect(hasHash(`assets/${name}-${h}.${ext}`)).toBe(true);
    }),
  );
  expect(hasHash("assets/index-BAqQKVfH.js")).toBe(true);
  await fc.assert(
    fc.property(
      fc.array(word, { minLength: 1, maxLength: 4 }),
      fc.constantFrom("png", "html", "webmanifest", "js"),
      (words, ext) => {
        expect(hasHash(`${words.join("-")}.${ext}`)).toBe(false);
      },
    ),
  );
});

/** The size of the pixel data of a PNG: every IDAT chunk joined and inflated. */
function pixelBytes(file: Uint8Array): number {
  const view = new DataView(file.buffer, file.byteOffset, file.byteLength);
  const parts: Uint8Array[] = [];
  for (let at = 8; at < file.length;) {
    const length = view.getUint32(at);
    const type = new TextDecoder().decode(file.subarray(at + 4, at + 8));
    if (type === "IDAT") parts.push(file.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  return inflateSync(Buffer.concat(parts)).length;
}

test("P6: a placeholder has the size the manifest states, read back by the audit", async () => {
  let runs = 0;
  await fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 600 }),
      fc.integer({ min: 1, max: 600 }),
      fc.constantFrom("/", "/app/", "/a/b/"),
      (width, height, base) => {
        runs += 1;
        const dir = join(scratch, `p6-${runs}`);
        mkdirSync(join(dir, "public"), { recursive: true });
        const src = `${base}icons/icon-${width}x${height}.png`;
        const manifest = {
          scope: base,
          icons: [{ src, sizes: `${width}x${height}`, type: "image/png" }],
        };
        writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
        const args = ["--manifest", join(dir, "manifest.json"), "--out", join(dir, "public")];
        expect(run(placeholderImages, [...args, "--write"])).toBe(0);
        const file = new Uint8Array(
          readFileSync(join(dir, "public", "icons", `icon-${width}x${height}.png`)),
        );
        expect(imageInfo(file)).toEqual({ type: "image/png", width, height });
        expect(pixelBytes(file)).toBe(height * (1 + width * 3));
      },
    ),
    { numRuns: 15 },
  );
});

test("P7: an existing file is never overwritten, and without --write nothing is written", async () => {
  let runs = 0;
  await fc.assert(
    fc.property(fc.uint8Array({ maxLength: 64 }), (content) => {
      runs += 1;
      const dir = join(scratch, `p7-${runs}`);
      mkdirSync(join(dir, "public"), { recursive: true });
      const manifest = {
        icons: [
          { src: "/kept.png", sizes: "8x8", type: "image/png" },
          { src: "/made.png", sizes: "8x8", type: "image/png" },
        ],
      };
      writeFileSync(join(dir, "manifest.json"), JSON.stringify(manifest));
      writeFileSync(join(dir, "public", "kept.png"), content);
      const args = ["--manifest", join(dir, "manifest.json"), "--out", join(dir, "public")];
      expect(run(placeholderImages, args)).toBe(1);
      expect(existsSync(join(dir, "public", "made.png"))).toBe(false);
      expect(run(placeholderImages, [...args, "--write"])).toBe(0);
      expect(new Uint8Array(readFileSync(join(dir, "public", "kept.png")))).toEqual(content);
      expect(existsSync(join(dir, "public", "made.png"))).toBe(true);
    }),
    { numRuns: 8 },
  );
});
