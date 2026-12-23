#!/usr/bin/env bun
/**
 * Prints the HTML tags a server must emit for an entry of a Vite build,
 * read from the build manifest (`build.manifest: true`), in the order the
 * Vite backend integration guide gives:
 *
 *   1. <link rel="stylesheet"> for each CSS file of the entry chunk, after
 *      the one file of the whole app with `build.cssCodeSplit: false`
 *   2. <link rel="stylesheet"> for each CSS file of every chunk the entry
 *      imports statically, followed recursively
 *   3. <script type="module"> for the entry file
 *   4. <link rel="modulepreload"> for every statically imported chunk,
 *      followed recursively (omit with --no-preload)
 *
 * Use it to write or check the template code of a server that renders the
 * HTML itself, or to print the tags for a static page.
 *
 *   bun manifest-tags.ts [--manifest dist/.vite/manifest.json]
 *       [--entry <key>]... [--base /] [--no-preload] [--json]
 *
 * Without --entry it prints the tags of every entry (`isEntry: true`), and
 * says on stderr which chunks of @vitejs/plugin-legacy it left out: they are
 * SystemJS files that need the `nomodule` tags of that plugin.
 * It reads the manifest only and changes nothing.
 *
 * Exit codes:
 *   0  tags printed
 *   2  input error (no manifest, not a complete manifest, unknown or legacy
 *      entry, bad argument)
 *
 * Needs: Bun.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface ManifestChunk {
  readonly file: string;
  readonly src?: string;
  readonly name?: string;
  readonly css?: readonly string[];
  readonly assets?: readonly string[];
  readonly isEntry?: boolean;
  readonly isDynamicEntry?: boolean;
  readonly imports?: readonly string[];
  readonly dynamicImports?: readonly string[];
}

type Manifest = ReadonlyMap<string, ManifestChunk>;

interface EntryTags {
  readonly entry: string;
  readonly styles: readonly string[];
  readonly script: string;
  readonly preloads: readonly string[];
}

interface Options {
  readonly manifestPath: string;
  readonly entries: readonly string[];
  readonly base: string;
  readonly preload: boolean;
  readonly json: boolean;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun manifest-tags.ts [options]

Prints the stylesheet, script and modulepreload tags for entries of a Vite
build manifest, in the order of the Vite backend integration guide.

  --manifest <file>  the manifest (default: dist/.vite/manifest.json)
  --entry <key>      a manifest key such as src/main.tsx, repeatable
                     (default: every entry with isEntry)
  --base <path>      the public base prepended to each file (default: /)
  --no-preload       leave out the modulepreload links
  --json             print { entry, styles, script, preloads } per entry
  --help             print this text

Exit codes: 0 tags printed, 2 input error.`;

function parseArgs(argv: readonly string[]): Options | "help" {
  let manifestPath = "dist/.vite/manifest.json";
  const entries: string[] = [];
  let base = "/";
  let preload = true;
  let json = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    const next = (): string => {
      const value = argv[++index];
      if (value === undefined || value.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      return value;
    };
    if (arg === "--help" || arg === "-h") return "help";
    else if (arg === "--manifest") manifestPath = next();
    else if (arg === "--entry") entries.push(next());
    else if (arg === "--base") base = next();
    else if (arg === "--no-preload") preload = false;
    else if (arg === "--json") json = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return {
    manifestPath: resolve(manifestPath),
    entries,
    base: base === "" || base.endsWith("/") ? base : `${base}/`,
    preload,
    json,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOptionalStrings(value: unknown): value is readonly string[] | undefined {
  return (
    value === undefined ||
    (Array.isArray(value) && value.every((entry) => typeof entry === "string"))
  );
}

/** The script reads file, css and imports of a chunk. */
function isChunk(value: Record<string, unknown>): value is Record<string, unknown> & ManifestChunk {
  return (
    typeof value["file"] === "string" &&
    isOptionalStrings(value["css"]) &&
    isOptionalStrings(value["imports"])
  );
}

function loadManifest(path: string): Manifest {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(
      `cannot read ${path}: ${messageOf(error)}. Build with build.manifest: true first`,
    );
  }
  if (typeof data !== "object" || data === null || Array.isArray(data))
    throw new InputError(`${path} is not a Vite manifest`);
  const manifest = new Map<string, ManifestChunk>();
  for (const [key, chunk] of Object.entries(data)) {
    if (!isRecord(chunk) || typeof chunk["file"] !== "string")
      throw new InputError(`${path} is not a Vite manifest: entry ${key} has no file`);
    if (!isChunk(chunk))
      throw new InputError(
        `${path} is not a Vite manifest: css or imports of entry ${key} is not a list of file names`,
      );
    manifest.set(key, chunk);
  }
  for (const [key, chunk] of manifest)
    for (const child of chunk.imports ?? [])
      if (!manifest.has(child))
        throw new InputError(
          `${path} is not a complete manifest: ${key} imports ${child}, which has no entry`,
        );
  return manifest;
}

/** Chunks imported statically by the entry, depth first, each once. */
function importedChunks(manifest: Manifest, key: string): ManifestChunk[] {
  const seen = new Set<string>();
  const result: ManifestChunk[] = [];
  const visit = (current: string): void => {
    for (const child of manifest.get(current)?.imports ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      const chunk = manifest.get(child);
      if (chunk === undefined) continue;
      result.push(chunk);
      visit(child);
    }
  };
  visit(key);
  return result;
}

/** A chunk of @vitejs/plugin-legacy: its polyfills, or the SystemJS twin of another entry. */
function isLegacy(manifest: Manifest, key: string): boolean {
  if (key.endsWith("legacy-polyfills-legacy")) return true;
  const modern = key.replace(/-legacy(?=(\.[^./]*)?$)/, "");
  return modern !== key && manifest.has(modern);
}

const isPolyfill = (key: string): boolean => key.endsWith("vite/legacy-polyfills");

/** With `build.cssCodeSplit: false` all CSS is one file under this key, which no chunk names. */
function sharedStyles(manifest: Manifest): string[] {
  const chunk = manifest.get("style.css");
  if (chunk === undefined || chunk.isEntry === true || !chunk.file.endsWith(".css")) return [];
  const isListed = [...manifest.values()].some(({ css }) => css?.includes(chunk.file) === true);
  return isListed ? [] : [chunk.file];
}

function tagsFor(manifest: Manifest, key: string, preload: boolean): EntryTags {
  const entry = manifest.get(key);
  if (entry === undefined) throw new InputError(`no entry ${key} in the manifest`);
  const imports = importedChunks(manifest, key);
  const styles = sharedStyles(manifest);
  for (const css of [...(entry.css ?? []), ...imports.flatMap((chunk) => chunk.css ?? [])]) {
    if (!styles.includes(css)) styles.push(css);
  }
  return {
    entry: key,
    styles,
    script: entry.file,
    preloads: preload
      ? imports
          .map((chunk) => chunk.file)
          .filter((file) => file.endsWith(".js") || file.endsWith(".mjs"))
      : [],
  };
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function render(tags: EntryTags, base: string): string[] {
  const url = (file: string): string => escapeAttribute(`${base}${file}`);
  const lines = [`<!-- ${tags.entry.replace(/--/g, "- -")} -->`];
  for (const css of tags.styles) lines.push(`<link rel="stylesheet" href="${url(css)}" />`);
  if (tags.script.endsWith(".css"))
    lines.push(`<link rel="stylesheet" href="${url(tags.script)}" />`);
  else lines.push(`<script type="module" src="${url(tags.script)}"></script>`);
  for (const file of tags.preloads) lines.push(`<link rel="modulepreload" href="${url(file)}" />`);
  return lines;
}

function main(): number {
  let options: Options | "help";
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`manifest-tags: ${messageOf(error)}\n\n${USAGE}\n`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  try {
    const manifest = loadManifest(options.manifestPath);
    const entries = [...manifest].filter(([, chunk]) => chunk.isEntry === true).map(([key]) => key);
    const legacy = entries.filter((key) => isLegacy(manifest, key));
    const keys =
      options.entries.length > 0
        ? options.entries
        : entries
            .filter((key) => !legacy.includes(key))
            // Module scripts run in order, and the polyfills of plugin-legacy come first.
            .toSorted((a, b) => Number(isPolyfill(b)) - Number(isPolyfill(a)));
    if (keys.length === 0)
      throw new InputError("the manifest has no entry with isEntry; pass --entry");
    const unknown = keys.filter((key) => !manifest.has(key));
    if (unknown.length > 0) {
      const available = [...manifest]
        .filter(([, chunk]) => chunk.isEntry === true || chunk.isDynamicEntry === true)
        .map(([key]) => key);
      throw new InputError(
        `unknown entry ${unknown.join(", ")}; entries in this manifest: ${available.join(", ")}`,
      );
    }
    const named = options.entries.filter((key) => isLegacy(manifest, key));
    if (named.length > 0)
      throw new InputError(
        `${named.join(", ")}: a chunk of @vitejs/plugin-legacy needs the nomodule tags of that plugin, not these`,
      );
    if (legacy.length > 0 && options.entries.length === 0)
      process.stderr.write(
        `manifest-tags: left out, they need the nomodule tags of @vitejs/plugin-legacy: ${legacy.join(", ")}\n`,
      );
    const all = keys.map((key) => tagsFor(manifest, key, options.preload));
    if (options.json) console.log(JSON.stringify(all, null, 2));
    else console.log(all.flatMap((tags) => render(tags, options.base)).join("\n"));
    return 0;
  } catch (error) {
    if (error instanceof InputError) {
      process.stderr.write(`manifest-tags: ${error.message}\n`);
      return 2;
    }
    throw error;
  }
}

process.exit(main());
