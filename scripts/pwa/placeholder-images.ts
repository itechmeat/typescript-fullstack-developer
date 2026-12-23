#!/usr/bin/env bun
/**
 * Lists the icon and screenshot files a web app manifest names, also in its
 * shortcuts and file handlers, that do not exist yet, and with --write creates them as placeholders: opaque PNGs of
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
 * (the app base path; without one the folder of `start_url`) stripped, as
 * the build serves it.
 *
 * Only PNG images get a placeholder (`type` image/png, or no `type` and a
 * path that ends in .png), and each needs one width and height in `sizes`,
 * from 1 to 8192. Another image (an SVG icon, a data: URL, an image on
 * another origin) is listed as skipped. An existing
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
 *   2  input error: no manifest, unreadable or not an object, a module that
 *      fails, no icon and no screenshot, a PNG without one size, a path that
 *      leaves --out, no --out folder, a file that cannot be written, bad
 *      argument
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

const MAX_SIDE = 8192;

class InputError extends Error {}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type Image =
  | { readonly src: string; readonly png: false; readonly why: string }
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
      value = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    } catch (error) {
      throw new InputError(`${file} is not JSON: ${messageOf(error)}`);
    }
  } else {
    const loaded: unknown = await import(pathToFileURL(file).href).catch((error: unknown) => {
      throw new InputError(`${file} cannot be imported: ${messageOf(error)}`);
    });
    value = isRecord(loaded) ? loaded["manifest"] : undefined;
    if (value === undefined) throw new InputError(`${file} has no \`manifest\` export`);
  }
  if (!isRecord(value)) throw new InputError(`${file}: the manifest is not an object`);
  return value;
}

function listOf(owner: Record<string, unknown>, member: string): Record<string, unknown>[] {
  const value = owner[member];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new InputError(`${member} is not a list`);
  return value.map((entry: unknown) => {
    if (!isRecord(entry)) throw new InputError(`${member} holds an entry that is not an object`);
    return entry;
  });
}

/** Every image entry: icons, screenshots, and the icons of shortcuts and file handlers. */
function entriesOf(manifest: Record<string, unknown>): Record<string, unknown>[] {
  return [
    ...listOf(manifest, "icons"),
    ...listOf(manifest, "screenshots"),
    ...["shortcuts", "file_handlers"].flatMap((member) =>
      listOf(manifest, member).flatMap((entry) => listOf(entry, "icons")),
    ),
  ];
}

/** The images of the manifest, with the path each one is served from under `out`. */
function imagesOf(manifest: Record<string, unknown>, out: string): Image[] {
  const listed = entriesOf(manifest);
  if (listed.length === 0) throw new InputError("the manifest names no icon and no screenshot");
  const { start_url: startUrl, scope } = manifest;
  const start = URL.parse(typeof startUrl === "string" ? startUrl : "/", "https://app.invalid");
  const root = new URL(".", start ?? "https://app.invalid");
  const scoped = typeof scope === "string" ? (URL.parse(scope, root) ?? root) : root;
  const base = `${scoped.pathname}/`.replace(/\/+$/, "/");
  return listed.map((entry) => {
    const { src, type, sizes } = entry;
    if (typeof src !== "string") throw new InputError("an image has no `src`");
    const url = URL.parse(src, new URL(base, root));
    if (url === null) throw new InputError(`${src} is not a URL`);
    if (url.origin !== root.origin)
      return { src: src.slice(0, 80), png: false, why: "not a file of the build" };
    const isPng =
      typeof type === "string"
        ? type.toLowerCase() === "image/png"
        : url.pathname.toLowerCase().endsWith(".png");
    if (!isPng) return { src, png: false, why: "not a PNG" };
    const size = /^(\d+)x(\d+)$/i.exec(typeof sizes === "string" ? sizes.trim() : "");
    if (size === null) throw new InputError(`${src}: \`sizes\` must be one WIDTHxHEIGHT`);
    const [width, height] = [Number(size[1]), Number(size[2])];
    if (Math.min(width, height) < 1 || Math.max(width, height) > MAX_SIDE)
      throw new InputError(`${src}: a side must have 1 to ${MAX_SIDE} pixels`);
    const served = url.pathname.startsWith(base)
      ? url.pathname.slice(base.length)
      : url.pathname.slice(1);
    const path = resolve(out, decoded(served));
    const inside = relative(out, path);
    if (inside === "" || inside.startsWith("..") || isAbsolute(inside))
      throw new InputError(`${src} resolves outside ${out}`);
    return { src, png: true, path, width, height };
  });
}

function decoded(path: string): string {
  try {
    return decodeURIComponent(path);
  } catch {
    return path; // A percent sign of the name itself.
  }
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
      console.log(`skipped ${image.src} (${image.why})`);
      continue;
    }
    const shown = `${relative(args.out, image.path)} ${image.width}x${image.height}`;
    if (existsSync(image.path)) {
      console.log(`exists  ${shown}`);
    } else if (args.write) {
      try {
        mkdirSync(dirname(image.path), { recursive: true });
        writeFileSync(image.path, png(image.width, image.height, colour), { flag: "wx" });
      } catch (error) {
        throw new InputError(`cannot write ${image.path}: ${messageOf(error)}`);
      }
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
