/**
 * Laws of the scripts of the topic `css`, as tables: violations the way
 * projects write them, next to correct code that looks like them. Each test
 * failed on the scripts it was written against.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-css.test.ts
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const scratch = mkdtempSync(join(process.cwd(), ".cases-css-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;
let count = 0;
function folder(files: Files): string {
  const dir = join(scratch, String(count++));
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
function run(script: string, args: readonly string[]) {
  const command = [join(SKILL, "scripts/css", script), ...args];
  const result = spawnSync("bun", command, { encoding: "utf8", cwd: scratch, maxBuffer: 2 ** 27 });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
/** The rules css-audit reports, one per finding. */
function audit(files: Files): string[] {
  const { out } = run("css-audit.ts", [folder(files)]);
  return [...out.matchAll(/^\S+:\d+:\d+ (?:error|warning) ([\w-]+)/gm)].map((m) => m[1] ?? "");
}

/** Cases separated by ` ~ `, each put in the place of `$` of the wrapper; `⏎` is a line break. */
const cases =
  (wrapper: string) =>
  (text: TemplateStringsArray): string[] =>
    (text[0] ?? "")
      .trim()
      .split(/\s+~\s+/)
      .map((item) => wrapper.split("$").join(item).replaceAll("⏎", "\n"));
const none: string[] = [];

// rule: [violations, look-alikes]
const CSS: Readonly<Record<string, readonly [readonly string[], readonly string[]]>> = {
  "outline-none": [
    cases("a:focus-visible,b:not(:focus-visible){outline$}")`
      :0px ~ :0 none ~ :none transparent ~ :medium none ~ -width:0 ~ -style:none`,
    cases("$")`h1:not(:focus-visible){outline:none} ~ a{outline:2px solid var(--none)} ~
      a{outline:var(--w) solid oklch(0 0 none)}`,
  ],
  "raw-colour": [
    cases(".a{$}")`border-top-color:red ~ border-inline-start-color:#fff ~ text-emphasis-color:red ~
      border-image-source:linear-gradient(red,blue) ~ -webkit-text-fill-color:#fff ~
      backdrop-filter:drop-shadow(0 0 1px red) ~ color:contrast-color(red) ~
      color:color-mix(in oklch,black,white) ~ color:color-mix(in oklch,var(--a),red 9%) ~
      --card-bg:#fff ~ gap:0}.dark .b{--c:red`,
    cases(".a{$}")`mask-image:linear-gradient(#000,transparent) ~ border-top-color:var(--red) ~
      color:contrast-color(var(--primary)) ~ color:color-mix(in oklch,var(--primary),black 12%) ~
      gap:0}:root,.dark,.light[data-accent="a b"]{--c:red ~ gap:0}@theme inline{--color-a:#fff ~
      gap:0}@plugin "x/theme"{--color-a:#fff`,
  ],
  "transition-all": [
    cases(".a{$}")`transition:var(--duration-fast) ease ~ transition:.3s ease ~
      -webkit-transition:all 1s ~ transition:opacity 1s, 200ms cubic-bezier(0, 0, 1, 1)`,
    cases(".a{transition:$}")`opacity var(--duration-fast) ~ var(--transition-colors) ~ none ~
      inherit ~ var(--name) 200ms ease`,
  ],
  "transition-layout": [
    cases(".a{transition:$ 1s}")`var(--ease) width ~ min-inline-size ~ margin-inline-start ~
      row-gap ~ border-left-width ~ inset-inline-start`,
    cases(".a{transition:$ 1s}")`var(--width) ~ opacity`,
  ],
  "physical-inline": [
    cases(".a{$}")`border-left-style:solid ~ scroll-margin-left:1rem ~ scroll-padding-right:0`,
    cases(".a{$}")`scroll-margin-top:1rem ~ border-inline-start-style:solid`,
  ],
  "reduced-motion-missing": [
    [".a{transition-property:opacity;transition-duration:var(--d)}"],
    cases(".a{$}")`transition:inherit ~ transition-duration:0s ~ animation:unset`,
  ],
  "literal-duration": [
    cases(".a{$}")`transition-delay:1s ~ animation-delay:.5s ~ --card-duration:200ms ~
      -webkit-animation:x 1s`,
    cases(".a{$}")`transition-delay:0s ~ transition-duration:var(--duration-1s)`,
  ],
  "scroll-timeline-without-query": [
    cases("@media $ {.a{animation-timeline:view()}}")`not (prefers-reduced-motion:no-preference) ~
      (prefers-reduced-motion:no-preference), print ~ (prefers-reduced-motion:reduce) ~
      (prefers-reduced-motion:no-preference) or (hover)`,
    cases("@media $ {.a{animation-timeline:view()}}")`(prefers-reduced-motion:no-preference) ~
      not (prefers-reduced-motion:reduce) ~ screen and ( PREFERS-REDUCED-MOTION : no-preference )`,
  ],
  "hover-without-media": [
    cases("$ .a{&:hover{gap:0;@media (hover:hover){margin:0}}}}")`@media not (hover:hover){ ~
      @media (hover:hover), (min-width:10rem){ ~ @media (hover:none){ ~ @layer base{`,
    cases("$ .a:hover{@media all{gap:0}}}")`@media (hover){ ~ @media not (hover:none){ ~
      @media not all and (hover:none){ ~ @media (HOVER:HOVER){ ~ .b:hover{@media (hover){`,
  ],
  "deep-selector": [
    cases("$")`.a .b .c .d{gap:0} ~ .a{.b{.c{.d{gap:0}}}} ~ .a .b{> .c .d{gap:0}} ~
      .a .b .c{& .d{gap:0}}`,
    cases("$")`.a[data-x="b"][data-y="c"] .b{gap:0} ~ .a .b .c{&:hover{gap:0}} ~
      .a .b{.x .y:has(&){gap:0}} ~ :where(.a .b .c) .d{gap:0}`,
  ],
  "focus-not-visible": [
    ["a:FOCUS{gap:0}", "textarea:focus,a:focus{gap:0}"],
    cases("$ {gap:0}")`a:FOCUS-visible ~ .md\\:focus ~ textarea:focus ~
      a:focus:not(:focus-visible)`,
  ],
  "nested-has": [[".a:HAS(.b:HAS(.c)){gap:0}"], [".a:has(.b):has(.c){gap:0}"]],
  "invalid-before-input": [
    cases("$ {gap:0}")`input:INVALID`,
    cases("$ {gap:0}")`.md\\:invalid ~ a:user-invalid`,
  ],
  "id-selector": [cases("$ {gap:0}")`#a ~ a:not(#a)`, cases("$ {gap:0}")`.a\\#b ~ :where(#a)`],
  unbalanced: [
    cases("$")`.a{gap:0 ~ .a{gap:0}} ~ .a{width:calc(1px}`,
    cases("$")`.a\\{b{gap:0} ~ .a{content:"{"}`,
  ],
  "registered-freezes": [
    ["@property --c{syntax:'<length>';inherits:true;initial-value:0px}:root{--c:5CQI}"],
    ["@property --p{syntax:'*';inherits:true}:root{--p:5cqi}"],
  ],
  "z-index-war": [
    cases(".a{$}")`z-index:calc(100 + 1) ~ z-index:var(--z, 9999) ~ z-index:+9999 ~ --z-modal:99`,
    cases(".a{$}")`z-index:var(--z-100) ~ z-index:-1 ~ --zoom:200`,
  ],
  "fixed-height": [
    cases(".a{height:$}")`calc(10rem - 1px) ~ 4lh ~ 50ch ~ min(10rem, 200px)`,
    cases(".a::after{height:$}")`1px ~ calc(100% - 1rem) ~ clamp(1rem, 20svh, 9rem) ~
      var(--row-10rem) ~ 2lh;width:2lh ~ 1rem;content:"" ~ 6px ~
      auto}input::-webkit-slider-runnable-track{height:12px`,
  ],
  "vh-unit": [
    cases(".a{$}")`height:100vh ~ height:calc(100vh - 1rem) ~ height:100svh;height:100vh`,
    cases(".a{$}")`height:100vh;height:100svh ~ width:var(--x-100vh) ~ max-height:60vh ~
      max-height:min(16rem, var(--x, 100vh))`,
  ],
  "px-font-size": [
    cases(".a{$}")`font:14px/1.5 serif ~ font-size:clamp(12px,1vw,1rem)`,
    cases(".a{$}")`font:1rem/20px serif ~ font-size:var(--text-14px) ~ font-size:0px`,
  ],
  "unknown-property": [
    cases(".a{$}")`colr:red ~ composes:b`,
    cases("$")`@font-feature-values One{@styleset{nice-style:12}} ~ @function --x(--a){result:1px} ~
      @color-profile --x{src:url(a);rendering-intent:perceptual} ~ @plugin "x"{themes:a --default}`,
  ],
  important: [
    cases(".a{$}")`color:var(--c) !important`,
    ["@media (prefers-reduced-motion:reduce){*{transition:none !important}}"],
  ],
  "layer-order-missing": [
    cases("$ @layer base{a{gap:0}}")`@import "./x.css"; ~ @import "tailwindcss/theme.css";`,
    cases("$ @layer base{a{gap:0}}")`@import "tailwindcss"; ~ @import 'tailwindcss' source("./"); ~
      @layer base, x;`,
  ],
  "undeclared-layer": [
    cases("@layer a, b;$")`@import "x.css" layer( rest ); ~ @layer c.a{}`,
    cases("@layer a, b;$")`@import "x.css" layer( b.c ); ~ @layer b.a{} ~ @import "x.css";`,
  ],
};
const CODE: typeof CSS = {
  "inline-style": [
    cases("const A = () => <p>don't see http://x.y <i style = $/></p>;")`{ {color:'red'} } ~
      {{⏎  '--x': 1,⏎  color: 'red',⏎} as React.CSSProperties} ~ {{color}} ~ {{['color']:'red'}} ~
      {open ? {color:'red'} : undefined} ~ {{...(a && {color:b})}} ~
      {({isActive})=>({color:isActive?'red':'blue'})} ~ {() => { return {color:'red'} }}`,
    cases("const A = () => <i style=$/>;")`{{'--x': open ? a : b}} ~ {{'--w': fmt(x, {width:1})}} ~
      {{['--y' as string]: 1}} ~ {({isActive}) => ({'--on': isActive})} ~ {{...style}}`.concat(
      cases("$")`import {View} from "react-native"; const v = <View style={{flex:1}}/>; ~
      import {Html} from "@react-email/components"; const h = <Html style={{color:1}}/>; ~
      const style = {color: 1}; ~ const s = 'style={{color:1}}'; ~
      const f = <T,>(a: T) => a; const g: <T>(a: T) => T = f; // style={{color:1}}`,
    ),
  ],
  "style-assignment": [
    cases("$")`el.style["width"] = "1px" ~ el.style.width += "1px" ~ el.style.width ??= x ~
      el.style[k] = v ~ el.style⏎  .width = x ~ el.style = "width:1px" ~
      Object.assign(el.style, { a }) ~ ref.current?.setAttribute("style", "width:1px") ~
      el.style.setProperty(\`width\`, v)`,
    cases("$")`el.style.width === "1px" ~ el.style.width >= 1 ~ el.style.setProperty("--x", v) ~
      map.style = "dark" ~ Object.assign(theme, x.style) ~ el.setAttribute("class", "style") ~
      const f = () => el.style.width`,
  ],
  "css-in-js": [
    cases("$")`const r = /[/*]/;⏎import styled from "styled-components" ~
      import{s}from'@stitches/react' ~ /** @jsxImportSource @emotion/react */ ~
      const A=()=><style jsx>{\`p{}\`}</style> ~ const a = b / c; require('jss') / 2 ~
      import type A from "a"; import "goober"`,
    cases("$")`const s = "import x from 'styled-components'" ~ const d = \`⏎import s from 'jss'⏎\` ~
      import type { Theme } from "@emotion/react" ~ <p>import x from 'jss'</p> ~
      // @jsxImportSource react`,
  ],
};
describe("css-audit", () => {
  const all = Object.entries(CSS).map((row) => ["a.css", ...row] as const);
  const code = Object.entries(CODE).map((row) => ["a.tsx", ...row] as const);
  test.each([...all, ...code])("%s %s", (file, rule, [violations, correct]) => {
    expect(violations.filter((text) => !audit({ [file]: text }).includes(rule))).toEqual(none);
    expect(correct.filter((text) => audit({ [file]: text }).includes(rule))).toEqual(none);
  });
  test("a raw value is compared with the value a token has everywhere", () => {
    const tokens =
      ":root{--space-m:0.5rem;--duration-a:.2s}@media (width>40rem){:root{--space-m:2rem}}";
    const found = cases(".a{$}")`gap:.5rem ~ transition:opacity 200ms ~ gap:2rem`.map((css) =>
      audit({ "tokens.css": tokens, "a.css": css }).includes("raw-value-has-token"),
    );
    expect(found).toEqual([true, true, false]);
  });
});

test("layers of a module against the global stylesheet", () => {
  const order = "@layer reset, tokens, base, components, utilities;\n";
  const layers = (module: string): string[] =>
    audit({ "global.css": order, "a.module.css": module }).toSorted();
  const outside = ["module-outside-layer"];
  const wrong = order.replace("nents", "nets");
  expect(layers(`${order}@layer components{.a{composes:b}.b{gap:0}}`)).toEqual(none);
  expect(layers(`@charset "utf-8";${order}@keyframes x{to{opacity:0}}:export{a:b}`)).toEqual(none);
  expect(layers(`${order}@layer components{.a{gap:0}}.b{gap:0}`)).toEqual(outside);
  expect(layers(`${order}@layer utilities{.a{gap:0}}`)).toEqual(outside);
  expect(layers(".a{gap:0}")).toEqual(outside);
  const missing = "module-order-missing";
  expect(layers("@layer components, reset;@layer components{.a{gap:0}}")).toEqual([missing]);
  expect(layers(`${wrong}@layer componets{.a{gap:0}}`)).toEqual([missing, "undeclared-layer"]);
});

test("markers", () => {
  const rules = (before: string): string[] => audit({ "a.css": `${before}\n.a{color:red}` });
  const missing = ["ignore-without-reason", "raw-colour"];
  expect(rules("/* css-audit-ignore raw-colour: */")).toEqual(missing);
  expect(rules("/* css-audit-ignore: because */")).toEqual(missing);
  expect(rules("/* css-audit-ignore raw-colour: brand\n   artwork */")).toEqual(none);
  // Beside code it covers its own line only, so the next violation is not silenced with it.
  expect(rules(".b{color:red} /* css-audit-ignore raw-colour: brand */")).toEqual(["raw-colour"]);
  const beside = "/* css-audit-ignore raw-colour: brand */";
  expect(rules(`.b{\ngap:0\n} ${beside}`)).toEqual(["ignore-unused", "raw-colour"]);
  expect(rules("/* css-audit-ignore */")).toEqual(missing);
  expect(rules('.b::after{content:"css-audit-ignore raw-colour: x y"}')).toEqual(["raw-colour"]);
  const code = cases("$")`export const help = 'css-audit-ignore raw-colour: reason' ~
    // css-audit-ignore style-assignment: the size is⏎// measured⏎el.style.width = w`;
  expect(code.map((text) => audit({ "a.ts": text }))).toEqual([none, none]);
});

test("a colour that is data is a finding, and the fix names the two ways to keep it", () => {
  const swatch = '.swatch[data-colour="red"]{--swatch:#c00}';
  expect(audit({ "a.css": swatch })).toEqual(["raw-colour"]);
  expect(run("css-audit.ts", [folder({ "a.css": swatch })]).out).toMatch(
    /fix: .*data.*token file.*css-audit-ignore raw-colour: </,
  );
  const reason = "/* css-audit-ignore raw-colour: the red of the picker */";
  expect(audit({ "a.css": `${reason}\n${swatch}` })).toEqual(none);
  expect(audit({ "tokens.css": ":root{--swatch-red:#c00}" })).toEqual(none);
});

test("a rule for every element that ends all motion covers literal durations", () => {
  const reduced = (rule: string) =>
    audit({ "a.css": `.a{transition:gap 1s}@media (prefers-reduced-motion:reduce){*{${rule}}}` });
  expect(reduced("animation:none;transition-duration:0s")).not.toContain("literal-duration");
  expect(reduced("animation:none")).toContain("literal-duration");
});

test("the text repeats a rule five times in a file and names the other lines", () => {
  const { out } = run("css-audit.ts", [folder({ "a.css": ".a{color:red}\n".repeat(9) })]);
  expect(out).toMatch(/and 4 more raw-colour in this file, on lines 6, 7, 8, 9[^]*9 error\(s\)/);
  expect(out.match(/fix:/g)).toHaveLength(1);
});

test("a rule file with a wrong or a missing id", () => {
  const rules = readFileSync(join(SKILL, "assets/css/audit-rules.json"), "utf8");
  const known = readFileSync(join(SKILL, "assets/css/known-properties.json"), "utf8");
  const code = (text: string): number | null => {
    const dir = folder({ "r.json": text, "known-properties.json": known, "a.css": ".a{gap:0}" });
    return run("css-audit.ts", [dir, "--rules", join(dir, "r.json")]).code;
  };
  expect(code(rules)).toBe(0);
  expect(code(rules.replace('"id": "raw-colour"', '"id": "raw-color"'))).toBe(2);
  expect(code(rules.replace(/"rules": \[[\s\S]*?\n {2}\]/, '"rules": []'))).toBe(2);
});

test("guards of baseline-check", () => {
  const code = (css: string, ...args: string[]): number | null =>
    run("baseline-check.ts", [folder({ "a.css": css }), ...args]).code;
  const unguarded = cases("$")`@supports not (position-area:top){.a{position-area:top}} ~
      @supports (display:grid){.a{position-area:top}} ~
      @supports (gap:0) or (position-area:top){.a{position-area:top}} ~
      :root{--c:red;--c:oklch(from red l c h)} ~ .a{color:red;color:oklch(from var(--p) l c h)} ~
      .a{animation-range-start:entry} ~ .a{view-timeline-inset:1px} ~
      .a{position-visibility:always} ~ .a:open{gap:0}`;
  const guarded = cases("$")`@supports (position-area:top){.a{position-area:top}} ~
      @supports (display:grid) and (anchor-name:--a){.a{position-area:top}} ~
      @supports (-webkit-backdrop-filter:none) or (backdrop-filter:none){.a{backdrop-filter:blur(1px)}} ~
      @supports selector(:open){.a:open{gap:0}} ~ .a{color:red;color:oklch(from red l c h)} ~
      @supports (color:oklch(from red l c h)){.a{color:oklch(from var(--p) l c h)}} ~
      .a{backdrop-filter:none;animation-timeline:auto} ~ .md\\:open{gap:0}`;
  expect(unguarded.filter((css) => code(css) !== 1)).toEqual(none);
  expect(guarded.filter((css) => code(css) !== 0)).toEqual(none);

  const data = folder({ "none.json": '{"features":{}}', "one.json": '{"features":{"x":{}}}' });
  expect(code(".a{gap:0}", "--data", join(data, "none.json"))).toBe(2);
  const css = folder({ "a.css": ".a{backdrop-filter:blur(1px)}" });
  const { err } = run("baseline-check.ts", [css, "--data", join(data, "one.json")]);
  expect(err).toContain("backdrop-filter");
});

test("class names with escapes and other alphabets; the layout of a declaration is free", () => {
  const css = ".md\\:x .\\31 0{gap:0}.été:hover{gap:0}.日本{gap:0}@keyframes a{12.5%{gap:0}}";
  const dir = folder({ "a.module.css": css });
  const file = join(dir, "a.module.d.css.ts");
  expect(run("module-types.ts", [dir, "--write"]).code).toBe(0);
  const written = readFileSync(file, "utf8");
  const names = [...written.matchAll(/readonly "(.+)": string/g)].map((match) => match[1]);
  expect(names).toEqual(["10", "md:x", "été", "日本"]);
  writeFileSync(file, written.replaceAll('"', "'").replaceAll("\n", "\r\n"));
  expect(run("module-types.ts", [dir]).code).toBe(0);
  writeFileSync(file, written.replace("md:x", "md:y"));
  expect(run("module-types.ts", [dir]).code).toBe(1);
  // A folder in the place of the declaration cannot be written.
  const blocked = folder({ "a.module.css": ".a{gap:0}" });
  mkdirSync(join(blocked, "a.module.d.css.ts"));
  expect(run("module-types.ts", [blocked, "--write"]).code).toBe(2);
});

test("a scale that shrinks is an input error", () => {
  const code = (pair: string) => run("fluid-scale.ts", pair.split("=")).code;
  expect(["--min-size=20", "--min-ratio=1.5", "--min-size=18"].map(code)).toEqual([2, 2, 0]);
});

test("a file is read once, a large one in linear time", () => {
  const dir = folder({ "a.css": ".a{colr:0;backdrop-filter:blur(1px)}" });
  const both = [dir, join(dir, "a.css")];
  expect(run("css-audit.ts", both).out).toContain("1 file(s), 1 error(s)");
  expect(run("baseline-check.ts", both).out).toContain("1 use(s)");
  const large = folder({ "a.css": ".a{gap:0}\n.b:hover{gap:1px}\n".repeat(20_000) });
  const start = performance.now();
  expect(run("css-audit.ts", [large]).code).toBe(0);
  expect(performance.now() - start).toBeLessThan(8000);
}, 60_000);
