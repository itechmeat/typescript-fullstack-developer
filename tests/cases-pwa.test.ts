/**
 * Named cases of the contracts of the scripts of the topic `pwa`: what each
 * one must report, next to correct input that looks like it. The laws over
 * generated input are in pwa-scripts.test.ts.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-pwa.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));

let scratch = "";
let count = 0;
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), "cases-pwa-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string | Uint8Array>>;

/** A new folder with these files. */
function folder(files: Files): string {
  count += 1;
  const dir = join(scratch, String(count));
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

function run(script: string, args: readonly string[]) {
  const result = spawnSync(process.execPath, [join(SKILL, "scripts/pwa", script), ...args], {
    encoding: "utf8",
  });
  // The findings, one per line: "error rule: message" gives "error rule".
  const found = [...result.stdout.matchAll(/^(error|warn)\s+([\w-]+):/gm)].map(
    ([, severity, rule]) => `${severity} ${rule}`,
  );
  const said = result.status === 2 ? "input error" : found.join(", ");
  return { code: result.status, out: result.stdout, err: result.stderr, found: said };
}

/** The header of a PNG: all that the audit reads. */
function png(width: number, height: number): Uint8Array {
  const file = Buffer.alloc(33);
  file.write("\x89PNG\r\n\x1a\n\0\0\0\rIHDR", "latin1");
  file.writeUInt32BE(width, 16);
  file.writeUInt32BE(height, 20);
  return file;
}

// precache-audit ---------------------------------------------------------------

const HASHED = "assets/index-Bx3kQ9aZ.js";
const SHELL = '{url:"index.html",revision:"1"}';
const precache = (worker: string, files: Files = {}, args: readonly string[] = []) => {
  const dist = folder({ "index.html": "x", [HASHED]: "x", "sw.js": worker, ...files });
  return run("precache-audit.ts", ["--dist", dist, ...args]);
};
const listed = (entry = "") => `precacheAndRoute([${SHELL},${entry}]);`;

test.each([
  `[{"revision":null,"url":"${HASHED}"},{"revision":"1","url":"index.html"}]`,
  `[{url:"index.html",revision:"1"},{url:"${HASHED}",revision:void 0}]`,
  `[ { 'url': 'index.html', 'revision': '1', }, { url: \`${HASHED}\`, revision: null, }, ]`,
  `[{ // it's\n url: "index.html", /* a, b */ revision: "1" }, {url:"${HASHED}",revision:null}]`,
  `x.replace(/["']/g,""),[${SHELL},{url:"${HASHED}",revision:null}]`,
])("precache-audit reads the list %s", (list) => {
  const { code, out } = precache(`precacheAndRoute(${list});`);
  expect([code, out.includes("precache: 2 entries")]).toEqual([0, true]);
});

const OFFLINE = { "offline.html": "x" };
test.each<[string, string, Files]>([
  // A second list beside the injected one is checked too.
  ["error missing", `f([...[{url:'offline.html',revision:'1'}],...[${SHELL}]])`, {}],
  ["", `f([...[{url:'offline.html',revision:'1'}],...[${SHELL}]])`, OFFLINE],
  ["warn unread", listed('{url:"offline.html",revision:VERSION}'), OFFLINE],
  ["", `// {url:"no.html",revision:"1"}\n'{url:"no.html",revision:"1"}';${listed()}`, {}],
  ["", `// __WB_MANIFEST is replaced\n${listed()}`, {}],
  ["error not-injected", "precacheAndRoute(self.__WB_MANIFEST);", {}],
  ["error revision", 'f([{url:"index.html",revision:""}])', {}],
  // Workbox throws only when the revisions differ.
  ["error duplicate", listed('{url:"index.html",revision:"2"}'), {}],
  ["warn duplicate", listed(SHELL), {}],
  ["", listed('{url:"my pic.svg",revision:"1"}'), { "my pic.svg": "x" }],
  ["", listed('{url:"caf%C3%A9.svg",revision:"1"}'), { "café.svg": "x" }],
  ["", listed('{url:"100%.svg",revision:"1"}'), { "100%.svg": "x" }],
  ["", 'f([{url:"/",revision:"1"},{url:"about",revision:"1"}])', { "about.html": "x" }],
  ["warn unread", listed('{url:"https://cdn.example/a.js",revision:null}'), {}],
  ["error missing", listed('{url:"gone.svg",revision:"1"}'), {}],
])("precache-audit says '%s' about %s", (found, worker, files) => {
  expect(precache(worker, files).found).toBe(found);
});

test.each([
  ["", "assets/DbmW3Ebp.js"],
  ["", "static/js/main.4f3a9c1b.chunk.js"],
  ["", "assets/index-DbmWaEbp.legacy.js"],
  ["", "assets/logo_4f3a9c1b.png"],
  ["", "assets/index-ABCDEFGH.js"],
  ["", "build/4f3a9c1b2d/app.js"],
  ["error revision", "assets/icon-1024x1024.png"],
  ["error revision", "assets/DatePicker.js"],
  ["error revision", "assets/logo.png"],
  ["warn revision", "assets/icon-maskable512.png"],
  ["warn revision", "assets/report-20261223.js"],
  ["warn revision", "assets/some-DatePicker.js"],
])("precache-audit says '%s' about %s without a revision", (found, url) => {
  expect(precache(listed(`{url:"${url}",revision:null}`), { [url]: "x" }).found).toBe(found);
});

test.each([
  ["error sw-url", "4f3a9c1b2d3e4f5a.js"],
  ["error sw-url", "sw-Bx3kQ9aZ.js"],
  ["", "service-worker.js"],
])("precache-audit says '%s' about a worker named %s", (found, name) => {
  expect(precache("", { [name]: listed() }, ["--sw", name]).found).toBe(found);
});

test("precache-audit: --base is taken off, and a folder is no worker", () => {
  const worker = 'f([{url:"/app/index.html",revision:"1"}])';
  expect(precache(worker).found).toBe("error missing");
  expect(precache(worker, {}, ["--base", "/app/"]).found).toBe("");
  expect(precache(listed(), {}, ["--sw", "assets"]).code).toBe(2);
});

// manifest-audit ---------------------------------------------------------------

const icon = (size: number, sizes = `${size}x${size}`) => ({ src: `/i/${size}.png`, sizes });
const GOOD = {
  id: "/",
  name: "A",
  description: "A",
  start_url: "/",
  scope: "/",
  display: "standalone",
  theme_color: "#fff",
  background_color: "#fff",
  icons: [icon(192), icon(512), { ...icon(512), purpose: "maskable" }],
  screenshots: [{ ...icon(512), label: "A" }],
};
const FILES = { "i/192.png": png(192, 192), "i/512.png": png(512, 512) };
const LINK = '<link rel="manifest" href="/m.json">';
const audit = (change: object, html = LINK, files: Files = {}, manifestAt?: string) => {
  const manifest = JSON.stringify({ ...GOOD, ...change });
  const dist = folder({ "index.html": html, "m.json": manifest, ...FILES, ...files });
  const direct = manifestAt === undefined ? [] : ["--manifest", join(dist, manifestAt)];
  return run("manifest-audit.ts", ["--dist", dist, ...direct]);
};

const more = (entry: object) => ({ icons: [...GOOD.icons, entry] });
const shortcut = (entry: object) => ({ shortcuts: [{ name: "a", url: "/a", icons: [entry] }] });
const handler = (entry: object) => ({ file_handlers: [{ action: "/", icons: [entry] }] });
const data = `data:image/png;base64,${Buffer.from(png(48, 48)).toString("base64")}`;
const svg = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
const cdn = { ...icon(192), src: "https://cdn.example/i.png" };
test.each<[string, object]>([
  ["", {}],
  ["error name", { name: " ", short_name: "" }],
  ["warn display-override, error display-override", { display_override: ["x", "browser"] }],
  ["warn display-override", { display_override: ["x"] }],
  ["", { display_override: ["minimal-ui", "browser"] }],
  ["error start-url", { start_url: "" }],
  ["", { start_url: "https://a.example/", scope: "https://a.example/" }],
  ["error id", { id: "https://b.example/" }],
  ["error in-scope", { note_taking: { new_note_url: "https://b.example/n" } }],
  ["", { note_taking: { new_note_url: "/n" } }],
  ["error icon-file", shortcut(icon(96))],
  ["error icon-sizes", handler(icon(192, "96x96"))],
  ["", shortcut(icon(192))],
  ["error icon-sizes", more(icon(512, "512x512 256x256"))],
  ["", more(icon(512, "512X512"))],
  ["", more({ src: data, sizes: "48x48" })],
  ["error icon-sizes", more({ src: data, sizes: "96x96" })],
  ["warn icon-file", { icons: [cdn, ...GOOD.icons.slice(1)] }],
  // Chromium 161 installs with one square icon of 144 px or an SVG, not with a maskable one alone.
  ["warn icon-required", { icons: GOOD.icons.slice(1) }],
  ["error icon-required", { icons: GOOD.icons.slice(2) }],
  ["error icon-required", { icons: [{ src: data, sizes: "48x48" }, GOOD.icons[2]] }],
  ["", { icons: [{ src: svg, sizes: "any" }, GOOD.icons[2]] }],
])("manifest-audit says '%s' about %j", (found, change) => {
  expect(audit(change).found).toBe(found);
});

test("manifest-audit: the link gives the base path, whatever scope says", () => {
  const link = '<link rel="manifest" href="/app/m.json">';
  const inApp = (scope: string, prefix: string) => {
    const moved = GOOD.icons.map((entry) => ({ ...entry, src: `${prefix}${entry.src}` }));
    return { id: "/app/", start_url: "/app/x/", scope, icons: moved, screenshots: [moved[1]] };
  };
  for (const scope of ["/", "/app/", "/app/x/"])
    expect(audit(inApp(scope, "/app"), link).found).not.toContain("error");
  expect(audit(inApp("/app/", ""), link).found).toContain("error icon-file");
});

const NO = '<link rel="manifest" href="/no">';
test.each([
  ["", "<link rel=manifest href=/m.json>"],
  ["", '<LINK title="a>b" REL = "x Manifest" href = "/m.json">'],
  ["", `<script>const t='${NO}'</script><template>${NO}</template>${LINK}`],
  ["error manifest-link", '<link rel="icon" data-href="/m.json" href="/x">'],
])("manifest-audit says '%s' about the page %s", (found, html) => {
  expect(audit({}, html).found).toBe(found);
});

test("manifest-audit: an encoded name, a byte order mark, --manifest and a folder", () => {
  const files = { "my app.json": `\uFEFF${JSON.stringify(GOOD)}` };
  expect(audit({}, '<link rel="manifest" href="/my%20app.json">', files).found).toBe("");
  expect(audit({}, "no link", {}, "m.json").found).toBe("");
  expect(audit({}, LINK, {}, "i").code).toBe(2);
});

// placeholder-images -----------------------------------------------------------

const images = (manifest: string | object, files: Files = {}) => {
  const name = typeof manifest === "string" ? "m.ts" : "m.json";
  const text = typeof manifest === "string" ? manifest : JSON.stringify(manifest);
  const dir = folder({ [name]: text, "public/.keep": "", ...files });
  const out = join(dir, "public");
  const args = ["--manifest", join(dir, name), "--out", out, "--write"];
  return {
    ...run("placeholder-images.ts", args),
    has: (path: string) => existsSync(join(out, path)),
  };
};
const small = (src: string, sizes = "8x8") => ({ src, sizes });
const one = (src: string, sizes?: string) => ({ icons: [small(src, sizes)] });

test.each<[string, object]>([
  ["a.PNG", one("/a.PNG?v=1")],
  ["a", { icons: [{ ...small("/a"), type: "image/png" }] }],
  ["i/my a.png", one("/i/my%20a.png")],
  ["s.png", { ...one("/a.png"), shortcuts: [{ icons: [small("/s.png")] }] }],
  ["app/a.png", { scope: "/a", ...one("/app/a.png") }],
  ["a.png", { scope: "/app", ...one("/app/a.png") }],
  ["a.png", { start_url: "/app/?x", ...one("/app/a.png") }],
  ["a.png", one("/a.png", "8X8")],
])("placeholder-images writes %s for %j", (path, manifest) => {
  const { code, has } = images(manifest);
  expect([code, has(path)]).toEqual([0, true]);
});

test("placeholder-images skips what is no file of the build, or no PNG", () => {
  const sources = ["https://cdn.example/a.png", "data:image/png;base64,AA", "/a.svg"];
  const { code, out } = images({ icons: sources.map((src) => small(src)) });
  expect([code, out.match(/^skipped/gm)?.length]).toEqual([0, 3]);
});

test.each<[string | object, Files]>([
  ['throw new Error("boom")', {}],
  ["export const = ", {}],
  [one("/a.png", "0x0"), {}],
  [one("/a.png", "99999999x9"), {}],
  [one("/i/a.png"), { "public/i": "a file" }],
  [one("/..%2f..%2fa.png"), {}],
])("placeholder-images: %j is an input error", (manifest, files) => {
  const { code, err } = images(manifest, files);
  expect([code, err.startsWith("input error: ")]).toEqual([2, true]);
});
