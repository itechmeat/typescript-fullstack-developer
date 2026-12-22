#!/usr/bin/env bun
/**
 * Lists the icon and screenshot files a web app manifest names that do not
 * exist yet, and with --write creates them as placeholders: opaque PNGs of
 * one colour, with the pixel size that `sizes` states. A placeholder lets
 * the build and scripts/pwa/manifest-audit.ts run before the real art
 * exists; it is not the art. Replace every placeholder before a release.
 *
 *   bun placeholder-images.ts --manifest <file> --out <dir> [--write]
 *
 * --manifest is a JSON manifest (a built manifest.webmanifest) or a
 * TypeScript or JavaScript module with a `manifest` export, such as
 * src/pwa/manifest.ts; a module is imported, so its top-level code runs.
 * --out is the folder the images are served from (public/ in a Vite
 * project). A `src` is resolved under it with the `scope` of the manifest
 * (the app base path) stripped, as the build serves it.
 *
 * Only PNG images get a placeholder, and each needs one width and height
 * in `sizes`; another image (an SVG icon) is listed as skipped. An existing
 * file is never overwritten, whatever its content. The colour is
 * `theme_color` when it is a six-digit hex colour, otherwise grey.
 *
 * Output: one line per image, `exists`, `missing`, `written` or `skipped`,
 * the path under --out and the size.
 *
 * It changes nothing without --write.
 *
 * Exit codes:
 *   0  every image exists, or --write created the missing ones
 *   1  at least one image is missing (without --write)
 *   2  input error: no manifest, unreadable or not an object, no icon and
 *      no screenshot, a PNG without one size, a path that leaves --out,
 *      no --out folder, bad argument
 *
 * Needs: Bun.
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const USAGE = `Usage: bun placeholder-images.ts --manifest <file> --out <dir> [--write]

Lists the PNG icons and screenshots a manifest names that do not exist under
<dir>, and with --write creates them as one-colour placeholders of the sizes
the manifest states. Never overwrites a file.

  --manifest <file>  a JSON manifest, or a module that exports \`manifest\`
  --out <dir>        the folder the images are served from (public/)
  --write            create the missing files
  --help             show this text

Exit codes: 0 nothing missing, 1 missing files (without --write), 2 input error.
`;

class InputError extends Error {}

type Image =
  | { readonly src: string; readonly png: false }
  | {
      readonly src: string;
      readonly png: true;
      readonly path: string;
      readonly width: number;
      readonly height: number;
    };

type Args = { readonly manifest: string; readonly out: string; readonly write: boolean };

function parseArgs(argv: readonly string[]): Args | "help" {
  let manifest: string | undefined;
  let out: string | undefined;
  let write = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") return "help";
    if (arg === "--write") write = true;
    else if (arg === "--manifest" || arg === "--out") {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      if (arg === "--manifest") manifest = value;
      else out = value;
      index += 1;
    } else throw new InputError(`unknown argument: ${arg}`);
  }
  if (manifest === undefined) throw new InputError("--manifest is required");
  if (out === undefined) throw new InputError("--out is required");
  return { manifest: resolve(manifest), out: resolve(out), write };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

async function readManifest(file: string): Promise<Record<string, unknown>> {
  if (!existsSync(file) || !statSync(file).isFile())
    throw new InputError(`no manifest file: ${file}`);
  let value: unknown;
  if (/\.(json|webmanifest)$/.test(file)) {
    try {
      value = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      throw new InputError(`${file} is not JSON: ${String(error)}`);
    }
  } else {
    const loaded: unknown = await import(pathToFileURL(file).href);
    value = isRecord(loaded) ? loaded["manifest"] : undefined;
    if (value === undefined) throw new InputError(`${file} has no \`manifest\` export`);
  }
  if (!isRecord(value)) throw new InputError(`${file}: the manifest is not an object`);
  return value;
}

/** The images of the manifest, with the path each one is served from under `out`. */
function imagesOf(manifest: Record<string, unknown>, out: string): Image[] {
  const scope = typeof manifest["scope"] === "string" ? manifest["scope"] : "/";
  const listed: unknown[] = [];
  for (const member of ["icons", "screenshots"]) {
    const value = manifest[member];
    if (value === undefined) continue;
    if (!Array.isArray(value)) throw new InputError(`${member} is not a list`);
    const entries: readonly unknown[] = value;
    listed.push(...entries);
  }
  if (listed.length === 0) throw new InputError("the manifest names no icon and no screenshot");
  return listed.map((entry) => {
    if (!isRecord(entry) || typeof entry["src"] !== "string")
      throw new InputError("an image has no `src`");
    const src = entry["src"];
    if (entry["type"] !== "image/png" || !src.endsWith(".png")) return { src, png: false };
    const sizes = typeof entry["sizes"] === "string" ? entry["sizes"].trim() : "";
    const size = /^(\d+)x(\d+)$/.exec(sizes);
    if (size === null) throw new InputError(`${src}: \`sizes\` must be one WIDTHxHEIGHT`);
    const served = src.startsWith(scope) ? src.slice(scope.length) : src.replace(/^\/+/, "");
    const path = resolve(out, served);
    const inside = relative(out, path);
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside))
      throw new InputError(`${src} resolves outside ${out}`);
    return { src, png: true, path, width: Number(size[1]), height: Number(size[2]) };
  });
}

function colourOf(manifest: Record<string, unknown>): readonly [number, number, number] {
  const theme = manifest["theme_color"];
  const hex = typeof theme === "string" ? /^#([0-9a-f]{6})$/i.exec(theme)?.[1] : undefined;
  if (hex === undefined) return [128, 128, 128];
  const channel = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
  return [channel(0), channel(2), channel(4)];
}

function chunk(type: string, data: Uint8Array): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}

/** An 8-bit RGB PNG of one colour. */
function png(
  width: number,
  height: number,
  [red, green, blue]: readonly [number, number, number],
): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x += 1) row.set([red, green, blue], 1 + x * 3);
  const pixels = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", new Uint8Array()),
  ]);
}

async function main(argv: readonly string[]): Promise<number> {
  const args = parseArgs(argv);
  if (args === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (!existsSync(args.out) || !statSync(args.out).isDirectory())
    throw new InputError(`--out is not a folder: ${args.out}`);
  const manifest = await readManifest(args.manifest);
  const images = imagesOf(manifest, args.out);
  const colour = colourOf(manifest);
  let missing = 0;
  for (const image of images) {
    if (!image.png) {
      console.log(`skipped ${image.src} (not a PNG)`);
      continue;
    }
    const shown = `${relative(args.out, image.path)} ${image.width}x${image.height}`;
    if (existsSync(image.path)) {
      console.log(`exists  ${shown}`);
    } else if (args.write) {
      mkdirSync(dirname(image.path), { recursive: true });
      writeFileSync(image.path, png(image.width, image.height, colour), { flag: "wx" });
      console.log(`written ${shown}`);
    } else {
      console.log(`missing ${shown}`);
      missing += 1;
    }
  }
  return missing > 0 ? 1 : 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof InputError)) throw error;
  console.error(`input error: ${error.message}`);
  process.exitCode = 2;
}
