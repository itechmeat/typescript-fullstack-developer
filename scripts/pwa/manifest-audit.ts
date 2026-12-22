#!/usr/bin/env bun
/**
 * Checks a web app manifest against the rules of the topic `pwa`: the
 * members the install criteria need, the identity (id, start_url, scope)
 * and that every URL the manifest opens lies inside scope, and the icon
 * and screenshot files: they exist, and their real pixel sizes (read from
 * the file header) equal what `sizes` says.
 *
 *   bun manifest-audit.ts --dist <dir> [--manifest <file>] [--rules <file>] [--json] [--strict]
 *
 * With --dist the manifest is found through the <link rel="manifest"> of
 * <dist>/index.html, as a browser finds it; --manifest names the file
 * directly. Image files are looked up under the dist folder (or the
 * folder of the manifest), with the app base path stripped when needed.
 * Reads PNG, JPEG, WebP and GIF headers; SVG is accepted for "any" size.
 *
 * It reads files only and changes nothing.
 *
 * Exit codes:
 *   0  no error (warnings may be listed)
 *   1  at least one error, or with --strict at least one finding
 *   2  input error (no dist or manifest, no index.html in dist without
 *      --manifest, unreadable rules, bad argument)
 *
 * Needs: Bun. Rules: assets/pwa/manifest-rules.json (found relative to this
 * script, or given with --rules).
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

type Severity = "error" | "warn";

interface Finding {
  readonly severity: Severity;
  readonly rule: string;
  readonly message: string;
}

interface Rules {
  readonly displayValues: readonly string[];
  readonly installableDisplayValues: readonly string[];
  readonly displayOverrideValues: readonly string[];
  readonly launchClientModes: readonly string[];
  readonly iconPurposes: readonly string[];
  readonly requiredAnyIconSizes: readonly number[];
  readonly screenshot: {
    readonly minSide: number;
    readonly maxSide: number;
    readonly maxRatio: number;
    readonly maxPerFormFactor: number;
    readonly types: readonly string[];
    readonly formFactors: readonly string[];
  };
  readonly descriptionShownChars: number;
}

class InputError extends Error {}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const USAGE = `Usage: bun manifest-audit.ts --dist <dir> [options]
       bun manifest-audit.ts --manifest <file> [options]

Checks a web app manifest and the images it names. Reads files only.

  --dist <dir>        the build folder; the manifest is found through index.html
  --manifest <file>   the manifest file (with --dist: overrides the lookup)
  --rules <file>      the rule list (default: assets/pwa/manifest-rules.json of the skill)
  --json              print the findings as JSON
  --strict            exit 1 on warnings too
  --help              print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

interface Options {
  readonly dist: string | undefined;
  readonly manifest: string | undefined;
  readonly rulesPath: string;
  readonly json: boolean;
  readonly strict: boolean;
}

function parseArgs(argv: readonly string[]): Options | "help" {
  let dist: string | undefined;
  let manifest: string | undefined;
  let rulesPath = resolve(import.meta.dir, "../../assets/pwa/manifest-rules.json");
  let json = false;
  let strict = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      i += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") return "help";
    else if (arg === "--dist") dist = resolve(value());
    else if (arg === "--manifest") manifest = resolve(value());
    else if (arg === "--rules") rulesPath = resolve(value());
    else if (arg === "--json") json = true;
    else if (arg === "--strict") strict = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  if (dist === undefined && manifest === undefined)
    throw new InputError("give --dist <dir> or --manifest <file>");
  return { dist, manifest, rulesPath, json, strict };
}

// Image headers ---------------------------------------------------------------

interface ImageInfo {
  readonly type: string;
  readonly width: number;
  readonly height: number;
}

/** Reads the pixel size from the header of a PNG, JPEG, WebP or GIF file. */
export function imageInfo(bytes: Uint8Array): ImageInfo | "svg" | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  if (
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    ascii(1, 4) === "PNG" &&
    ascii(12, 16) === "IHDR"
  ) {
    return { type: "image/png", width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 10 && ascii(0, 3) === "GIF") {
    return { type: "image/gif", width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 30 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") {
    const chunk = ascii(12, 16);
    if (chunk === "VP8X") {
      const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { type: "image/webp", width: w, height: h };
    }
    if (chunk === "VP8 ")
      return {
        type: "image/webp",
        width: view.getUint16(26, true) & 0x3fff,
        height: view.getUint16(28, true) & 0x3fff,
      };
    if (chunk === "VP8L") {
      const b = view.getUint32(21, true);
      return { type: "image/webp", width: 1 + (b & 0x3fff), height: 1 + ((b >> 14) & 0x3fff) };
    }
    return undefined;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return undefined;
      const marker = bytes[offset + 1]!;
      const length = view.getUint16(offset + 2);
      const isFrame =
        marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isFrame)
        return {
          type: "image/jpeg",
          width: view.getUint16(offset + 7),
          height: view.getUint16(offset + 5),
        };
      offset += 2 + length;
    }
    return undefined;
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 512)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return undefined;
}

// The audit -------------------------------------------------------------------

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

interface Located {
  readonly manifestPath: string;
  /** The URL path the page uses for the manifest, such as /app/manifest.webmanifest. */
  readonly manifestHref: string;
  /** Folder that is served at the origin root, used to map URL paths to files. */
  readonly root: string;
}

/** Returns undefined when the build links no manifest: that is a finding, not an input error. */
function locate(options: Options, findings: Finding[]): Located | undefined {
  if (options.dist !== undefined) {
    if (!existsSync(options.dist) || !statSync(options.dist).isDirectory())
      throw new InputError(`no such folder: ${options.dist}`);
    const indexPath = join(options.dist, "index.html");
    let href: string | undefined;
    if (existsSync(indexPath)) {
      // Comments are not markup: a link inside <!-- --> is not a link.
      const html = readFileSync(indexPath, "utf8").replaceAll(/<!--[\s\S]*?-->/g, "");
      const tag = /<link\b[^>]*\brel=["']?manifest["']?[^>]*>/i.exec(html)?.[0];
      href = tag === undefined ? undefined : /\bhref=["']([^"']+)["']/i.exec(tag)?.[1];
      if (href === undefined) {
        findings.push({
          severity: "error",
          rule: "manifest-link",
          message:
            'index.html has no <link rel="manifest" href="...">; no browser will find the manifest',
        });
      }
    } else if (options.manifest === undefined) {
      throw new InputError(
        `no index.html in ${options.dist}: no page to find the manifest through (build first, or check one file with --manifest)`,
      );
    } else {
      findings.push({ severity: "error", rule: "index-html", message: "dist has no index.html" });
    }
    if (options.manifest !== undefined)
      return {
        manifestPath: options.manifest,
        manifestHref: href ?? "/manifest.webmanifest",
        root: options.dist,
      };
    if (href === undefined) return undefined;
    const path = new URL(href, "https://app.invalid/").pathname;
    const candidates = [join(options.dist, path), join(options.dist, path.split("/").pop() ?? "")];
    const found = candidates.find((c) => existsSync(c) && statSync(c).isFile());
    if (found === undefined)
      throw new InputError(`index.html links ${href}, but no such file is in ${options.dist}`);
    return { manifestPath: found, manifestHref: path, root: options.dist };
  }
  const manifestPath = options.manifest ?? "";
  if (!existsSync(manifestPath)) throw new InputError(`no such file: ${manifestPath}`);
  return { manifestPath, manifestHref: "/manifest.webmanifest", root: dirname(manifestPath) };
}

function fileFor(root: string, url: URL, base: string): string | undefined {
  const path = decodeURIComponent(url.pathname);
  const tries = [join(root, path)];
  if (base !== "/" && path.startsWith(base)) tries.push(join(root, path.slice(base.length - 1)));
  return tries.find((p) => existsSync(p) && statSync(p).isFile());
}

export function audit(manifestText: string, located: Located, rules: Rules): Finding[] {
  const findings: Finding[] = [];
  const add = (severity: Severity, rule: string, message: string) =>
    findings.push({ severity, rule, message });
  const ORIGIN = "https://app.invalid";
  const manifestUrl = new URL(located.manifestHref, ORIGIN);

  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText);
  } catch (error) {
    add("error", "json", `the manifest is not valid JSON: ${messageOf(error)}`);
    return findings;
  }
  if (!isRecord(parsed)) {
    add("error", "json", "the manifest is not a JSON object");
    return findings;
  }
  const m = parsed;
  const resolveUrl = (value: string): URL | undefined => {
    try {
      return new URL(value, manifestUrl);
    } catch {
      return undefined;
    }
  };

  // Names and description.
  if (str(m.name) === undefined && str(m.short_name) === undefined)
    add("error", "name", "neither name nor short_name is set");
  const description = str(m.description);
  if (description === undefined)
    add("warn", "description", "no description: Chrome's richer install dialog shows it");
  else if (description.length > rules.descriptionShownChars)
    add(
      "warn",
      "description",
      `description has ${description.length} characters; Chrome cuts it after about ${rules.descriptionShownChars}`,
    );

  // Display.
  const display = str(m.display);
  const overrides = list(m.display_override).filter((v): v is string => typeof v === "string");
  if (display !== undefined && !rules.displayValues.includes(display))
    add("error", "display", `display "${display}" is not one of ${rules.displayValues.join(", ")}`);
  for (const value of overrides)
    if (!rules.displayOverrideValues.includes(value))
      add("error", "display-override", `display_override "${value}" is not a known mode`);
  const installableMode =
    (display !== undefined && rules.installableDisplayValues.includes(display)) ||
    overrides.some(
      (v) => rules.installableDisplayValues.includes(v) || v === "window-controls-overlay",
    );
  if (!installableMode)
    add(
      "error",
      "display",
      'no installable display mode: set display to "standalone" (or fullscreen, minimal-ui)',
    );
  if (m.prefer_related_applications === true)
    add(
      "error",
      "prefer-related",
      "prefer_related_applications is true: Chromium will offer the native app instead of installing this one",
    );

  // Identity: start_url, scope, id.
  const startRaw = str(m.start_url);
  const start = startRaw === undefined ? undefined : resolveUrl(startRaw);
  if (startRaw === undefined)
    add("error", "start-url", "start_url is not set (Chrome's install criteria require it)");
  else if (start === undefined) add("error", "start-url", `start_url "${startRaw}" is not a URL`);
  const scopeRaw = str(m.scope);
  let scope: URL | undefined;
  if (scopeRaw === undefined) {
    add(
      "warn",
      "scope",
      "scope is not set: it defaults to the folder of start_url; set it explicitly",
    );
    if (start !== undefined) scope = new URL(".", start);
  } else {
    scope = resolveUrl(scopeRaw);
    if (scope === undefined) add("error", "scope", `scope "${scopeRaw}" is not a URL`);
    else if (!scope.pathname.endsWith("/"))
      add(
        "warn",
        "scope",
        `scope "${scopeRaw}" has no trailing slash: "/app" also matches "/app-other/"`,
      );
  }
  const inScope = (url: URL) =>
    scope !== undefined && url.origin === scope.origin && url.pathname.startsWith(scope.pathname);
  if (start !== undefined && scope !== undefined && !inScope(start))
    add(
      "error",
      "start-url-scope",
      `start_url ${start.pathname} is outside scope ${scope.pathname}; the browser ignores the scope`,
    );
  const idRaw = str(m.id);
  if (idRaw === undefined)
    add(
      "warn",
      "id",
      "no id: the identity is derived from start_url, so changing start_url later creates a second app",
    );
  else {
    const id = resolveUrl(idRaw);
    if (id === undefined) add("error", "id", `id "${idRaw}" is not a URL`);
    else if (start !== undefined && id.origin !== start.origin)
      add("error", "id", "id is on another origin than start_url; browsers fall back to start_url");
  }

  const mustBeInScope = (raw: unknown, what: string) => {
    const value = str(raw);
    if (value === undefined) {
      add("error", "in-scope", `${what} has no URL`);
      return;
    }
    const url = resolveUrl(value);
    if (url === undefined) add("error", "in-scope", `${what} "${value}" is not a URL`);
    else if (!inScope(url))
      add(
        "error",
        "in-scope",
        `${what} ${url.pathname} is outside scope${scope === undefined ? "" : ` ${scope.pathname}`}`,
      );
  };
  for (const [i, s] of list(m.shortcuts).entries()) {
    if (!isRecord(s)) continue;
    if (str(s.name) === undefined) add("error", "shortcut", `shortcuts[${i}] has no name`);
    mustBeInScope(s.url, `shortcuts[${i}].url`);
  }
  if (isRecord(m.share_target)) {
    const t = m.share_target;
    mustBeInScope(t.action, "share_target.action");
    const params = isRecord(t.params) ? t.params : {};
    if (params.files !== undefined) {
      if (str(t.method)?.toUpperCase() !== "POST")
        add("error", "share-target", 'share_target with files needs method "POST"');
      if (str(t.enctype) !== "multipart/form-data")
        add("error", "share-target", 'share_target with files needs enctype "multipart/form-data"');
    }
  }
  for (const [i, h] of list(m.file_handlers).entries())
    if (isRecord(h)) mustBeInScope(h.action, `file_handlers[${i}].action`);
  for (const [i, h] of list(m.protocol_handlers).entries()) {
    if (!isRecord(h)) continue;
    const value = str(h.url);
    if (value !== undefined && !value.includes("%s"))
      add("error", "protocol-handler", `protocol_handlers[${i}].url has no %s placeholder`);
    mustBeInScope(value?.replace("%s", "x"), `protocol_handlers[${i}].url`);
  }
  if (isRecord(m.launch_handler)) {
    const modes = list(m.launch_handler.client_mode).concat(
      typeof m.launch_handler.client_mode === "string" ? [m.launch_handler.client_mode] : [],
    );
    for (const mode of modes)
      if (typeof mode !== "string" || !rules.launchClientModes.includes(mode))
        add("warn", "launch-handler", `launch_handler.client_mode "${String(mode)}" is not known`);
  }
  if (str(m.theme_color) === undefined) add("warn", "theme-color", "no theme_color");
  if (str(m.background_color) === undefined)
    add("warn", "background-color", "no background_color: the splash screen is white");

  // Icons.
  const base = scope?.pathname ?? "/";
  const icons = list(m.icons).filter(isRecord);
  if (icons.length === 0) add("error", "icons", "no icons");
  const anySquare = new Set<number>();
  let maskable = false;
  for (const [i, icon] of icons.entries()) {
    const src = str(icon.src);
    const label = `icons[${i}]${src === undefined ? "" : ` (${src})`}`;
    const purposes = (str(icon.purpose) ?? "any").split(/\s+/).filter(Boolean);
    for (const p of purposes)
      if (!rules.iconPurposes.includes(p))
        add("warn", "icon-purpose", `${label}: unknown purpose "${p}"`);
    if (purposes.includes("maskable")) maskable = true;
    if (purposes.includes("any") && purposes.includes("maskable"))
      add(
        "warn",
        "icon-purpose",
        `${label}: "any maskable" in one entry; a maskable image used as "any" shows its padding. Use two entries`,
      );
    const declared = (str(icon.sizes) ?? "").split(/\s+/).filter(Boolean);
    if (declared.length === 0) add("error", "icon-sizes", `${label}: no sizes`);
    if (src === undefined) {
      add("error", "icon-file", `${label}: no src`);
      continue;
    }
    const url = resolveUrl(src);
    const file =
      url === undefined || url.origin !== manifestUrl.origin
        ? undefined
        : fileFor(located.root, url, base);
    if (file === undefined) {
      add("error", "icon-file", `${label}: file not found in the build`);
      continue;
    }
    const info = imageInfo(new Uint8Array(readFileSync(file)));
    if (info === undefined) {
      add("warn", "icon-format", `${label}: format not recognised; size not checked`);
      continue;
    }
    if (info === "svg") {
      if (!declared.includes("any"))
        add("warn", "icon-sizes", `${label}: an SVG icon should declare sizes "any"`);
      continue;
    }
    const actual = `${info.width}x${info.height}`;
    if (!declared.includes(actual))
      add(
        "error",
        "icon-sizes",
        `${label}: sizes says ${declared.join(" ") || "nothing"}, the file is ${actual}`,
      );
    const type = str(icon.type);
    if (type !== undefined && type !== info.type)
      add("warn", "icon-type", `${label}: type says ${type}, the file is ${info.type}`);
    if (purposes.includes("any") && info.width === info.height) anySquare.add(info.width);
  }
  for (const size of rules.requiredAnyIconSizes) {
    if (icons.length > 0 && !anySquare.has(size))
      add(
        "error",
        "icon-required",
        `no ${size}x${size} icon with purpose "any" whose file has that size`,
      );
  }
  if (icons.length > 0 && !maskable)
    add("warn", "icon-maskable", "no maskable icon: Android puts the icon on a white plate");

  // Screenshots.
  const shots = list(m.screenshots).filter(isRecord);
  if (shots.length === 0)
    add(
      "warn",
      "screenshots",
      "no screenshots: Chrome shows the small install dialog instead of the richer one",
    );
  const ratios = new Map<string, Set<string>>();
  const counts = new Map<string, number>();
  for (const [i, shot] of shots.entries()) {
    const src = str(shot.src);
    const label = `screenshots[${i}]${src === undefined ? "" : ` (${src})`}`;
    const factor = str(shot.form_factor);
    if (factor !== undefined && !rules.screenshot.formFactors.includes(factor))
      add(
        "warn",
        "screenshot-form-factor",
        `${label}: form_factor "${factor}" is not narrow or wide`,
      );
    const key = factor ?? "(none)";
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (str(shot.label) === undefined)
      add("warn", "screenshot-label", `${label}: no label for screen readers`);
    if (src === undefined) {
      add("error", "screenshot-file", `${label}: no src`);
      continue;
    }
    const url = resolveUrl(src);
    const file =
      url === undefined || url.origin !== manifestUrl.origin
        ? undefined
        : fileFor(located.root, url, base);
    if (file === undefined) {
      add("error", "screenshot-file", `${label}: file not found in the build`);
      continue;
    }
    const info = imageInfo(new Uint8Array(readFileSync(file)));
    if (info === undefined || info === "svg") {
      add("error", "screenshot-format", `${label}: only PNG and JPEG are used`);
      continue;
    }
    if (!rules.screenshot.types.includes(info.type))
      add("error", "screenshot-format", `${label}: ${info.type}; only PNG and JPEG are used`);
    const actual = `${info.width}x${info.height}`;
    const declared = (str(shot.sizes) ?? "").split(/\s+/).filter(Boolean);
    if (!declared.includes(actual))
      add(
        "error",
        "screenshot-sizes",
        `${label}: sizes says ${declared.join(" ") || "nothing"}, the file is ${actual}`,
      );
    const small = Math.min(info.width, info.height);
    const large = Math.max(info.width, info.height);
    if (small < rules.screenshot.minSide || large > rules.screenshot.maxSide)
      add(
        "error",
        "screenshot-size",
        `${label}: ${actual} is outside ${rules.screenshot.minSide} to ${rules.screenshot.maxSide} pixels`,
      );
    if (large / small > rules.screenshot.maxRatio)
      add(
        "error",
        "screenshot-ratio",
        `${label}: the long side is more than ${rules.screenshot.maxRatio} times the short side`,
      );
    const ratio = (info.width / info.height).toFixed(3);
    ratios.set(key, (ratios.get(key) ?? new Set()).add(ratio));
  }
  for (const [factor, set] of ratios)
    if (set.size > 1)
      add(
        "error",
        "screenshot-ratio",
        `screenshots with form_factor ${factor} have different aspect ratios`,
      );
  for (const [factor, count] of counts)
    if (count > rules.screenshot.maxPerFormFactor)
      add(
        "warn",
        "screenshot-count",
        `${count} screenshots with form_factor ${factor}; Chrome shows at most ${rules.screenshot.maxPerFormFactor}`,
      );

  return findings;
}

const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((e) => typeof e === "string");

const isNumbers = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every((e) => typeof e === "number");

function isRules(v: unknown): v is Rules {
  if (!isRecord(v) || !isRecord(v.screenshot)) return false;
  const s = v.screenshot;
  return (
    isStrings(v.displayValues) &&
    isStrings(v.installableDisplayValues) &&
    isStrings(v.displayOverrideValues) &&
    isStrings(v.launchClientModes) &&
    isStrings(v.iconPurposes) &&
    isNumbers(v.requiredAnyIconSizes) &&
    typeof v.descriptionShownChars === "number" &&
    typeof s.minSide === "number" &&
    typeof s.maxSide === "number" &&
    typeof s.maxRatio === "number" &&
    typeof s.maxPerFormFactor === "number" &&
    isStrings(s.types) &&
    isStrings(s.formFactors)
  );
}

function loadRules(path: string): Rules {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read the rules ${path}: ${messageOf(error)}`);
  }
  if (!isRules(parsed)) throw new InputError(`the rules ${path} do not have the expected shape`);
  return parsed;
}

function main(argv: readonly string[]): number {
  let options: Options | "help";
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`manifest-audit: ${messageOf(error)}\n\n${USAGE}`);
    return 2;
  }
  if (options === "help") {
    console.log(USAGE);
    return 0;
  }
  const findings: Finding[] = [];
  let located: Located | undefined;
  let rules: Rules;
  try {
    rules = loadRules(options.rulesPath);
    located = locate(options, findings);
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`manifest-audit: ${error.message}`);
      return 2;
    }
    throw error;
  }
  if (located !== undefined)
    findings.push(...audit(readFileSync(located.manifestPath, "utf8"), located, rules));
  const errors = findings.filter((f) => f.severity === "error").length;
  if (options.json) {
    console.log(JSON.stringify({ manifest: located?.manifestPath ?? null, findings }, null, 2));
  } else {
    console.log(`manifest: ${located?.manifestPath ?? "(none found)"}`);
    for (const f of findings) console.log(`${f.severity.padEnd(5)} ${f.rule}: ${f.message}`);
    console.log(`${errors} error(s), ${findings.length - errors} warning(s)`);
  }
  return errors > 0 || (options.strict && findings.length > 0) ? 1 : 0;
}

if (import.meta.main) process.exit(main(process.argv.slice(2)));
