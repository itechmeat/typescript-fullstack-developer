/**
 * Laws of scripts/accessibility/page-audit.ts: violations and correct
 * look-alikes next to each other. What the script concludes and refuses is
 * always checked, with a stand-in for Playwright. What it measures needs
 * Chromium: those cases run when AUDIT_ROOT names a project that has
 * `playwright` and `axe-core`, and are shown as skipped otherwise.
 *
 *   AUDIT_ROOT=<project> bun test tests/cases-accessibility.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as PageAudit from "../scripts/accessibility/page-audit.ts";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(SKILL, "scripts/accessibility/page-audit.ts");
const AUDIT_ROOT = process.env["AUDIT_ROOT"] ?? "";

// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const { isSamePlace, judgeWalk, redact, redactAll } = (await import(SCRIPT)) as typeof PageAudit;

const CSS = `body { background: #fff; color: #000 } button { min-height: 24px; min-width: 24px }
  .n { outline: none } .hand { cursor: pointer } .off { position: absolute; top: 0; right: -300px; width: 300px }`;
const bare = (css: string, body: string) =>
  `<!doctype html><html lang="en"><head><title>Case</title><style>${css}</style></head><body>${body}</body></html>`;
const main = (body: string) => bare(CSS, `<main><h1>Case</h1>${body}</main>`);
const keepsTab = `<script>t.addEventListener("keydown", (e) => e.key === "Tab" && e.preventDefault())</script>`;
const ticking = `<script>setInterval(() => (k.textContent = Date.now()), 30)</script>`;
const inFrame = (body: string) => bare(CSS, `<main aria-label="In"><h1>In</h1>${body}</main>`);
const frame = (body: string, more = "") =>
  `<iframe title="Inner" ${more} srcdoc="${inFrame(body).replaceAll('"', "&quot;")}"></iframe>`;
const shell = (css: string, body: string) =>
  bare(`html, body { height: 100%; margin: 0; background: #fff } ${css}`, body);
const wide = `<a href="#a">x</a><div style="width:700px">wide</div>`;
const shadow = (mode: string, inner: string) =>
  `<x-a></x-a><script>customElements.define("x-a", class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: "${mode}" }).innerHTML = '${inner}' } })</script>`;

/** Two lines per case: its name with the lines the audit has to print, without the message; the page. */
const PAGES = `
a trap in a dialog with more controls => wrong trap <textarea#t> "Code"
<div role="dialog" aria-label="Edit"><textarea id="t" aria-label="Code"></textarea><button>Save</button></div>${keepsTab}
a trap in a native dialog with more controls => wrong trap <textarea#t> "Code"
<dialog id="d"><button>Close</button><textarea id="t" aria-label="Code"></textarea><button>Save</button></dialog><script>d.showModal()</script>${keepsTab}
the only control of a dialog keeps Tab => look trap <button#t> "Close"
<div role="dialog" aria-label="Hi"><button id="t">Close</button><button disabled>Save</button><button hidden>More</button></div><button>Out</button>${keepsTab}
a native dialog with one button =>
<dialog id="d"><p>Hi</p><button>Close</button></dialog><script>d.showModal()</script>
an open dialog that is modal by script => look undecided div[aria-hidden="true"]; look undecided div[aria-hidden="true"]
<div aria-hidden="true"><button style="position:fixed;inset:40px auto auto 40px">Behind</button></div><div role="dialog" aria-label="Hi" style="position:fixed;inset:0;background:#fff"><button id="a">a</button><button id="b">b</button></div><script>b.focus(); document.addEventListener("keydown", (e) => { if (e.key === "Tab") { e.preventDefault(); (document.activeElement === a ? b : a).focus() } })</script>
a violation in a frame => wrong axe iframe button
${frame("<button></button>")}
a violation in a frame that loads late => wrong axe iframe button
<div style="height:9000px"></div><iframe title="Inner" loading="lazy" src="/frame"></iframe>
a clean frame =>
${frame("<button>a</button>")}
a frame nobody can look into => look frame iframe
${frame("<button>a</button>", "sandbox")}
a trap in a frame => wrong trap <button#t> "b"
<button>One</button>${frame(`<button>a</button><button id="t">b</button>${keepsTab}`)}<button>After</button>
a missing ring in and behind a frame => wrong ring <button> "b"; wrong ring <button> "After"
${frame('<button>a</button><button class="n">b</button>')}<button class="n">After</button>
a field without a ring that touches a button => look ring <input>
<label>Name <input class="n"></label><button>One</button>
a button without a ring between two others => wrong ring <button> "Mid"
<button>Three</button><button class="n">Mid</button><button>One</button>
an editor without a ring => look ring <div> "Body"
<div class="n" contenteditable role="textbox" aria-label="Body">Text</div>
the fifth of five like buttons without a ring => wrong ring <button> "e"
<button>a</button> <button>b</button> <button>c</button> <button>d</button> <button style="outline:none">e</button>
a ring that is drawn far from its control =>
<style>main:has(.n:focus) h1 { background: #ff0 }</style><p style="height:300px">x</p><button class="n">a</button>
touching controls with a ring =>
<label>Name <input></label><button>One</button><button>Two</button>
a missing ring far from a counter => wrong ring <button> "a"
<p id="k">0</p><div style="height:500px"></div><button class="n">a</button><button>b</button>${ticking}
a ring far from a counter =>
<p id="k">0</p><div style="height:300px"></div><button>a</button>${ticking}
a control that keeps changing => look ring <button#k>
<button class="n" id="k">0</button>${ticking}
a missing ring behind fields and a player with stops of their own => wrong ring <button> "B"
<button>A</button><input type="date" aria-label="Day"><input type="datetime-local" aria-label="At"><audio controls></audio><button class="n">B</button>
a missing ring behind a closed component with two stops => wrong ring <button> "B"
${shadow("closed", "<button>x</button><button>y</button>")}<button class="n">B</button>
the only field has the focus at the start =>
<label>Search <input autofocus></label>
a missing ring before the field with the focus => wrong ring <button> "Bad"
<button class="n">Bad</button><label>Search <input autofocus></label>
a text without anything to operate => look keyboard page
<h2 tabindex="-1">Error</h2><p>Page not found.</p>
a page of clickable divs => wrong keyboard page; look pointer <div> "Open"
<div class="hand">Open</div>
a clickable div in a shadow root => look pointer <div> "In"
${shadow("open", '<div style="cursor:pointer">In</div><button>b</button>')}
a component whose button is in its shadow root =>
${shadow("open", "<style>:host { cursor: pointer }</style><button>b</button>")}
wide content in the scroller of an app => wrong reflow <div> "wide"
${shell(".s { height: 100%; overflow: auto } body { overflow: hidden }", `<div class="s"><main><h1>S</h1>${wide}</main></div>`)}
wide content in a main that scrolls => wrong reflow <div> "wide"
${shell("body { display: flex; flex-direction: column } main { flex: 1; overflow: auto }", `<header><h1>S</h1></header><main>${wide}</main>`)}
wide content in its own scroller =>
${shell(".s { height: 100%; overflow: auto } section { overflow-x: auto }", `<div class="s"><main><h1>S</h1><section tabindex="0" aria-label="T">${wide}</section></main></div>`)}
a closed menu outside a page that cannot scroll =>
<style>html, body { overflow-x: hidden }</style><nav class="off" inert><a href="#a">x</a></nav><a href="#b">y</a>
content cut off by a page that cannot scroll => look reflow <div> "wide"
<style>body { overflow-x: clip }</style>${wide}
a box that makes the page scroll => wrong reflow <div> "x"
<div class="off">x</div><a href="#b">y</a>
a hidden heading before the visible one =>
${bare(CSS, '<main><h1 hidden>Mobile</h1><h1>Wide</h1><a href="#a">x</a></main>')}
a link on the dark surface of the browser =>
${bare(":root { color-scheme: light dark }", '<main><h1>D</h1><p><a href="#1">One</a></p></main>')}
pale text on the dark surface of the browser => wrong axe p
${bare(":root { color-scheme: light dark }", '<main><h1>D</h1><p style="color:light-dark(#000,#444)">One</p><a href="#1">One</a></main>')}
`
  .trim()
  .split(/\n(?=[a-z][^<\n]* =>)/)
  .map((text) => {
    const [title = "", ...rest] = text.split("\n");
    const html = rest.join("\n");
    const [name = "", lines = ""] = title.split(/ => ?/);
    const page = html.startsWith("<!doctype") ? html : main(html);
    return { name, page, lines: lines.split("; ").filter((line) => line !== "") };
  });

/** A Playwright whose pages cannot be measured. */
const STAND_IN = `
const newPage = async () => {
  let address = "";
  const page = {
    on() {}, url: () => address, frames: () => [],
    goto: async (url) => { address = url; return { status: () => 200 }; },
    locator: () => ({ first: () => ({ waitFor: async () => {} }) }),
    evaluate: async () => {
      if (address.endsWith("/leaves")) address = "http://localhost/sign-in";
      throw new Error("context destroyed");
    },
  };
  return page;
};
const newContext = async ({ storageState }) => {
  if (storageState) throw new SyntaxError("Unexpected token");
  return { newPage, close: async () => {} };
};
export const chromium = { launch: async () => ({ newContext, close: async () => {} }) };`;

/** What is added to the address, what the script of the page does, and the exit code. */
const ADDRESSES: readonly (readonly [added: string, script: string, code: number])[] = [
  ["?a=1", "history.replaceState(0, '', location.pathname)", 2],
  ["?a=1", "history.replaceState(0, '', location.pathname + '/?b=2&a=1#part')", 0],
  ["#/a", "location.hash = '#/sign-in'", 2],
  ["", "history.replaceState(0, '', '#/')", 0],
  ["", "setTimeout(() => history.replaceState(0, '', '/sign-in'), 300)", 2],
  ["", "setTimeout(() => (location.href = '/sign-in'), 300)", 2],
];

const folder = mkdtempSync(join(tmpdir(), "cases-accessibility-"));
const audit = async (args: readonly string[]) => {
  const child = Bun.spawn([process.execPath, SCRIPT, ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
};
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  fetch(request) {
    const { pathname } = new URL(request.url);
    const [, kind, index] = pathname.split("/");
    const html =
      kind === "page"
        ? PAGES[Number(index)]?.page
        : kind === "frame"
          ? inFrame("<button></button>")
          : main(`<a href="#a">x</a><script>${ADDRESSES[Number(index)]?.[1] ?? ""}</script>`);
    return new Response(html, { headers: { "content-type": "text/html" } });
  },
});
afterAll(async () => {
  await server.stop(true);
  rmSync(folder, { recursive: true });
});

const stop = { where: "<button>", ringVisible: true, obscured: false, inDialog: true };
test.each<[string, string[], Parameters<typeof judgeWalk>]>([
  ["the only control of a dialog", ["look trap"], [[stop], "stuck"]],
  [
    "one of several controls of a dialog",
    ["wrong trap"],
    [[{ ...stop, hasNeighbours: true }], "stuck"],
  ],
  ["a dialog that is left", [], [[{ ...stop, hasNeighbours: true }], "left"]],
  [
    "a ring that could not be judged",
    ["look ring"],
    [[{ ...stop, ringVisible: "unclear" }], "left"],
  ],
  ["nothing reached, something to operate", ["wrong keyboard"], [[], "left", true]],
  ["nothing reached, nothing to operate", ["look keyboard"], [[], "left", false]],
])("a walk over %s", (_name, lines, args) => {
  expect(judgeWalk(...args).map(({ level, check }) => `${level} ${check}`)).toEqual(lines);
});

test.each([
  ["/a", "/a/", true],
  ["/a?x=1", "/a?y=2&x=1", true],
  ["/a?x=a%20b", "/a?x=a+b", true],
  ["/a", "/a#part", true],
  ["/", "/#/", true],
  ["/#/a", "/#/a/", true],
  ["/a?x=1", "/a", false],
  ["/a?x=1", "/a?x=2", false],
  ["/#/a", "/#/sign-in", false],
  ["/", "/#/sign-in", false],
  ["/a", "/sign-in", false],
])("asked for %s and reached %s: the same page is %p", (asked, reached, same) => {
  expect(isSamePlace(`http://localhost${asked}`, `http://localhost${reached}`)).toBe(same);
});

test.each([
  [
    "a storage state that is not JSON",
    "/",
    ["--state", join(import.meta.dir, "cases-accessibility.test.ts")],
    "not a storage state",
  ],
  ["a storage state that is a folder", "/", ["--state", import.meta.dir], "not a storage state"],
  ["a page that breaks off the audit", "/broken", [], "the audit broke off: context destroyed"],
  ["a page that leaves during the audit", "/leaves", [], "leads to http://localhost/sign-in"],
])("refuses %s with exit code 2", async (_name, path, args, message) => {
  for (const [name, file, text] of [
    ["axe-core", "axe.min.js", ""],
    ["playwright", "index.mjs", STAND_IN],
  ] as const) {
    mkdirSync(join(folder, "node_modules", name), { recursive: true });
    writeFileSync(join(folder, "node_modules", name, file), text);
  }
  const { out, err, code } = await audit([`http://localhost${path}`, "--root", folder, ...args]);
  expect(err).toContain(message);
  expect(err).not.toContain("    at ");
  expect({ out, code }).toEqual({ out: "", code: 2 });
});

describe.skipIf(AUDIT_ROOT === "")("in Chromium", () => {
  test.concurrent.each(PAGES.map(({ name, lines }, index) => ({ name, lines, index })))(
    "$name",
    async ({ lines, index }) => {
      const { out, err, code } = await audit([
        `${server.url.href}page/${index}`,
        "--root",
        AUDIT_ROOT,
      ]);
      expect(err).toBe("");
      const printed = out.split("\n").slice(1, -1);
      expect(
        printed.map((line, at) => line.replaceAll(/ +/g, " ").trim().slice(0, lines[at]?.length)),
      ).toEqual([...lines]);
      expect(code).toBe(lines.some((line) => line.startsWith("wrong")) ? 1 : 0);
    },
    60_000,
  );

  test.concurrent.each(
    ADDRESSES.map(([added, script, code], index) => ({ added, script, code, index })),
  )(
    "an address with $added whose page runs $script",
    async ({ added, code, index }) => {
      const url = `${server.url.href}address/${index}${added}`;
      expect((await audit([url, "--root", AUDIT_ROOT])).code).toBe(code);
    },
    60_000,
  );
});

test("no credential, value of a query or fragment stands in what is printed", async () => {
  const secret = fc.stringMatching(/^SECRET[a-z0-9@:/%'-]{0,12}$/);
  await fc.assert(
    fc.property(secret, secret, fc.nat(4), (one, two, kind) => {
      const user = `${encodeURIComponent(one)}:${encodeURIComponent(two)}`;
      const address = [
        `http://${user}@host.test/reset`,
        `http://host.test/reset?token=${one}&${two}`,
        `http://host.test/reset?a=1&b=${one}=${two}`,
        `http://${user}@host.test/reset?${one}#${two}`,
        `http://host.test/reset#/a?token=${one}&${two}`,
      ][kind];
      if (address === undefined) throw new Error("no such kind");
      const { href } = new URL(address);
      for (const output of [
        redact(address),
        redactAll(`goto: refused at ${href}: "${href}", again`),
      ]) {
        expect(output).not.toContain("SECRET");
        expect(output).toContain("host.test/reset");
      }
    }),
  );
  for (const [address, printed] of [
    ["http://host.test/a/b", "http://host.test/a/b"],
    ["http://host.test/@me/x@2?page=2&all=&q", "http://host.test/@me/x@2?page=...&all=&..."],
    ["http://host.test/#/orders?a=1", "http://host.test/#/orders?a=..."],
    ["http://host.test/#token=1", "http://host.test/#..."],
  ] as const)
    expect(redact(address)).toBe(printed);
});
