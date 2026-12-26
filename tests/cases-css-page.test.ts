/**
 * Laws of the rules of css-audit about the page and its fonts, as tables:
 * violations the way projects write them, next to correct code that looks
 * like them.
 *
 * Statements:
 *   P1  full-viewport-width: 100vw as a width, in any of its units, is
 *       reported; a capped or a smaller width, a box that widens no page and a
 *       page that cuts sideways overflow are not. A cap of the viewport or more
 *       is none, and a cap or a fixed position inside a query does not excuse a
 *       width outside all queries.
 *   P2  body-scroll-container: overflow hidden sideways on body is reported
 *       exactly when html has an overflow of its own, the page scrolls and
 *       body does not scroll itself, wherever the two declarations stand.
 *   P3  literal-font-family: a family written out where a token belongs is
 *       reported; var(), inherit, @font-face, the token file, a generic
 *       family in a reset, a system font and an icon font are not.
 *   P4  The rules keep the contract of the old ones: the position, the
 *       severity, the ignore marker, the switch "off" and the JSON.
 *
 * What the browser does with the same code was measured in Chromium 161 and
 * Firefox 162, both with classic scroll bars for P1.
 *
 * Run from a scratch project:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-css-page.test.ts
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const scratch = mkdtempSync(join(process.cwd(), ".cases-css-page-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;
let count = 0;
function folder(files: Files): string {
  const dir = join(scratch, String(count++));
  mkdirSync(dir);
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return dir;
}
function run(args: readonly string[]) {
  const command = [join(SKILL, "scripts/css/css-audit.ts"), ...args];
  const result = spawnSync("bun", command, { encoding: "utf8", cwd: scratch });
  return { code: result.status, out: result.stdout, err: result.stderr };
}
/** The findings of one rule as `file:line`. */
function found(rule: string, files: Files): string[] {
  const dir = folder(files);
  const { code, out, err } = run([dir, "--fail-on", "none"]);
  if (code !== 0) throw new Error(err);
  return [...out.matchAll(/^(?:\S*\/)?([^/\s]+:\d+):\d+ (?:error|warning) ([\w-]+)/gm)]
    .filter((match) => match[2] === rule)
    .map((match) => match[1] ?? "");
}

/** Cases separated by ` ~ `, each put in the place of `$` of the wrapper. */
const cases =
  (wrapper: string) =>
  (text: TemplateStringsArray): string[] =>
    (text[0] ?? "")
      .trim()
      .split(/\s+~\s+/)
      .map((item) => wrapper.split("$").join(item));
const none: string[] = [];

const TABLE: Readonly<Record<string, readonly [readonly string[], readonly string[]]>> = {
  "full-viewport-width": [
    [
      ...cases(".a{$}")`width:100vw ~ inline-size:100VW ~ min-width:100vw ~ width:calc(100vw) ~
        min-inline-size:100dvw ~ width:100svw ~ width:100lvw ~ inline-size:100vi ~
        width:max(100vw, 20rem) ~ width:max(20rem,100vw) ~ width:100vw !important ~
        width:100vw;margin-inline:calc(50% - 50vw) ~ width:100vw;max-width:none ~
        width:100vw;max-width:100vw ~ min-width:100vw;max-width:20rem ~
        position:absolute;width:100vw ~ width:100%;width:100vw ~ width:100vw;max-width:120vw ~
        width:100vw;max-inline-size:calc(110.5dvw) ~ width:100vw;max-width:max(20rem, 150vw) ~
        width:100vw;max-width:initial`,
      ...cases("$")`body{width:100vw} ~ .a{@media (width>40rem){width:100vw}} ~
        .a{position:fixed}.b{width:100vw} ~ .a{position:fixed}.a,.b{width:100vw} ~
        .dialog-page{width:100vw} ~ .a{max-width:20rem}.b .a{width:100vw} ~
        html{scrollbar-gutter:stable}.a{width:100vw} ~ html{overflow-y:scroll}.a{width:100vw} ~
        html:has(dialog:modal){overflow:hidden}.a{width:100vw} ~
        .b{overflow-x:hidden}.a{width:100vw} ~
        @media (width<40rem){html{overflow-x:clip}}.a{width:100vw} ~
        .a{width:100vw}@media print{.a{position:fixed}} ~ .a{width:100vw;@media print{position:fixed}} ~
        @media (width>40rem){.a{max-width:20rem}}.a{width:100vw} ~
        @layer x{.a{width:100vw}}@container (width>40rem){.a{max-width:20rem}}`,
    ],
    [
      ...cases(".a{$}")`inline-size:min(28rem, calc(100vw - 2rem)) ~ max-width:100vw ~
        max-inline-size:100vw ~ width:calc(100vw - 2rem) ~ width:calc(100vw - var(--sidebar)) ~
        width:min(100vw, 40rem) ~ width:min(100%, 100vw) ~ width:clamp(20rem, 100vw, 60rem) ~
        width:clamp(1rem, 1rem + 2vw, 100vw) ~ width:100vw;max-width:100% ~
        inline-size:100vw;max-inline-size:60rem ~ position:fixed;width:100vw ~ width:100% ~
        width:100vw;max-width:90vw ~ width:100vw;max-width:99.5vw ~
        width:100vw;max-width:max(20rem, 50vw) ~ width:50vw ~ width:200vw ~ font-size:100vw ~ --w:100vw ~ width:var(--w, 100vw) ~
        height:100vw ~ width:100vw;width:100% ~ width:max(10rem, calc(100vw - 2rem)) ~
        transform:translateX(100vw) ~ width:max(1rem,2rem) + max(1rem,100vw)`,
      ...cases("$")`.a{position:fixed}@media (width<40rem){.a{width:100vw}} ~
        .a{max-width:100%}@media (width<40rem){.a{width:100vw}} ~ dialog{width:100vw} ~
        @media print{.a{position:fixed;width:100vw}} ~
        @media (width<48rem){.a{position:fixed}}@media (width<30rem){.a{width:100vw}} ~
        @media (width<30rem){.a{width:100vw}}@media (width<48rem){.a{max-width:20rem}} ~
        @layer x{.a{max-width:20rem}}.a{width:100vw} ~
        @supports (width:1dvw){.a{position:fixed}}.a{width:100vw} ~
        .a::backdrop{width:100vw} ~ [popover]{width:100vw} ~ .ui-Dialog.b{width:100vw} ~ #share-modal{width:100vw} ~
        .a::before{width:100vw} ~ @keyframes x{from{width:100vw}} ~ .m dialog.wide{width:100vw} ~
        .a{position:fixed;&.b{gap:0}}.a{@media (width<40rem){width:100vw}} ~
        html{overflow-x:clip}.a{width:100vw} ~ body{overflow-x:hidden}.a{width:100vw} ~
        html,body{overflow-x:clip}.a{width:100vw} ~ :root{overflow:hidden auto}.a{width:100vw} ~
        /* width:100vw */.a{gap:0} ~ .a::after{content:"width:100vw"}`,
    ],
  ],
  "body-scroll-container": [
    cases("$")`html,body{overflow-x:hidden} ~ html{overflow-x:hidden}body{overflow-x:hidden} ~
      body{overflow-x:hidden}html{overflow-y:scroll} ~ :root{overflow-x:clip}body{overflow-x:hidden} ~
      html{overflow-y:auto}body{overflow:hidden} ~ html{overflow:hidden auto}body{overflow:hidden auto} ~
      :where(html, body){overflow-x:hidden} ~ html,body{min-height:100%;overflow-x:hidden} ~
      @layer base{html,body{overflow-x:hidden}} ~ html,body{overflow-inline:hidden} ~
      @media (width<40rem){html,body{overflow-x:hidden}} ~
      html{overflow-y:scroll}@media (width<40rem){body{overflow-x:hidden}} ~
      html,body{height:auto;overflow-x:hidden}`,
    cases("$")`body{overflow-x:hidden} ~ html{overflow-x:hidden} ~ body{overflow:hidden} ~
      html,body{overflow-x:clip} ~ html{overflow-x:hidden}body{overflow-x:clip} ~
      html,body{overflow:hidden} ~ html{overflow:clip}body{overflow-x:hidden} ~
      html,body{height:100%;overflow-x:hidden} ~
      html{overflow:hidden}body{overflow-y:auto;overflow-x:hidden} ~
      html{overflow-x:hidden}body{block-size:100dvh;overflow-x:hidden} ~
      html{overflow:visible}body{overflow-x:hidden} ~
      html{scrollbar-gutter:stable}body{overflow-x:hidden} ~
      html:has(dialog:modal){overflow:hidden}body{overflow-x:hidden} ~
      html{overflow-y:scroll}body.locked{overflow:hidden} ~
      html{overflow-y:scroll}.body,#body,.a body{overflow:hidden} ~
      html{overflow:var(--o)}body{overflow-x:hidden} ~
      html,body{overflow-x:hidden}body{overflow-x:clip} ~
      @media print{html{overflow-x:auto}}@media (width<40rem){body{overflow-x:hidden}}`,
  ],
  "literal-font-family": [
    [
      ...cases(
        ".a{$}",
      )`font-family:"Inter", sans-serif ~ font-family:Inter ~ FONT-FAMILY:Georgia, serif ~
        font-family:"Inter", var(--font-sans) ~ font-family:-apple-system, sans-serif ~
        font:1rem/1.5 "Inter", serif ~ font:italic bold 1rem / 1.5 Inter ~ font:700 1rem Inter ~
        font:var(--w) 1rem/1.5 "Inter" ~ font:1rem/1.5 var(--x), Arial ~ font:1rem monospace ~
        font:oblique 10deg semi-condensed calc(1rem + 1vw) Times New Roman, serif ~
        font-family:monospace ~ font-family:ui-monospace, monospace ~ font-family:'Symbola'`,
      ...cases("$")`body{font-family:"Inter", sans-serif} ~ code{font-family:Menlo, monospace} ~
        @layer base{html{font-family:Arial}} ~ code{&.b{font-family:monospace}}`,
    ],
    [
      ...cases(
        ".a{$}",
      )`font-family:var(--font-sans) ~ font-family:var(--font-sans, "Inter", serif) ~
        font-family:inherit ~ font:inherit ~ font-family:unset ~ font:1rem/1.5 var(--font-sans) ~
        font:var(--text-body) ~ font:var(--w) 1rem/1.5 var(--font-sans) ~ font:menu ~
        font:-apple-system-body ~ font-family:"Material Symbols Outlined" ~
        font-family:FontAwesome ~ --card-font:"Inter" ~ font-size:1rem ~
        font-family:var(--a), var(--b) ~ font-family:var(--font-sans), sans-serif ~
        font:0/0 a ~ font:1rem/1.5 var(--font-mono), monospace`,
      ...cases(
        "$",
      )`@font-face{font-family:"Inter";src:url(a.woff2)} ~ code,pre{font-family:monospace} ~
        code,kbd::before{font:1em ui-monospace, monospace} ~ html{font-family:system-ui, sans-serif} ~
        :where(pre, code){font-family:monospace, monospace} ~
        @layer reset{.a{font-family:monospace}} ~ @layer tokens{.a{font-family:"Inter"}} ~
        /* font-family:Inter */.a{gap:0}`,
    ],
  ],
};

describe("css-audit, the page and its fonts", () => {
  const rows = Object.entries(TABLE).map((row) => [...row] as const);
  test.each(rows)(
    "%s",
    (rule, [violations, correct]) => {
      const reports = (css: string): number => found(rule, { "a.css": css }).length;
      expect(violations.filter((css) => reports(css) !== 1)).toEqual(none);
      expect(correct.filter((css) => reports(css) !== 0)).toEqual(none);
    },
    60_000,
  );

  test("the files of a project are read together", () => {
    const wide = ".a{gap:0}\n.b{width:100vw}";
    expect(found("full-viewport-width", { "a.css": wide })).toEqual(["a.css:2"]);
    expect(
      found("full-viewport-width", { "a.css": wide, "z.css": "body{overflow-x:clip}" }),
    ).toEqual(none);
    const body = "\nbody{overflow-x:hidden}";
    expect(
      found("body-scroll-container", { "a.css": body, "z.css": "html{overflow-y:scroll}" }),
    ).toEqual(["a.css:2"]);
    expect(found("body-scroll-container", { "a.css": body, "z.css": "p{gap:0}" })).toEqual(none);
  });

  test("the token file and a file that is a reset", () => {
    const named = '.a{font-family:"Inter"}';
    const generic = ".code{font-family:monospace}";
    const rule = "literal-font-family";
    expect(found(rule, { "tokens.css": named })).toEqual(none);
    expect(found(rule, { "reset.css": named })).toEqual(["reset.css:1"]);
    expect(found(rule, { "reset.css": generic })).toEqual(none);
    expect(found(rule, { "code.module.css": generic })).toEqual(["code.module.css:1"]);
  });

  const each: readonly (readonly [string, string])[] = [
    ["full-viewport-width", ".a{width:100vw}"],
    ["body-scroll-container", "html,body{overflow-x:hidden}"],
    ["literal-font-family", ".a{font-family:Inter}"],
  ];
  test.each(each)("%s: marker, severity, JSON and the switch", (rule, css) => {
    const at = folder({ "a.css": `\n${css}` });
    expect(run([at]).code).toBe(0);
    expect(run([at, "--fail-on", "warning"]).code).toBe(1);
    const json: unknown = JSON.parse(run([at, "--json"]).out);
    const finding = { rule, severity: "warning", line: 2 };
    expect(json).toMatchObject({ errors: 0, warnings: 1, findings: [finding] });

    const marker = `/* css-audit-ignore ${rule}: the third party asks for it */`;
    expect(run([folder({ "a.css": `${marker}\n${css}` }), "--fail-on", "warning"]).code).toBe(0);
    expect(run([folder({ "a.css": `${marker}\n.a{gap:0}` })]).out).toContain("ignore-unused");

    const text = readFileSync(join(SKILL, "assets/css/audit-rules.json"), "utf8");
    const off = text.replace(
      new RegExp(`("id": "${rule}",\\s+"files": "css",\\s+"severity": )"warning"`),
      '$1"off"',
    );
    expect(off).not.toBe(text);
    const known = readFileSync(join(SKILL, "assets/css/known-properties.json"), "utf8");
    const rules = folder({ "rules.json": off, "known-properties.json": known });
    const args = [at, "--fail-on", "warning", "--rules", join(rules, "rules.json")];
    expect(run(args).code).toBe(0);
  });

  test("the templates and the rules of the skill agree", () => {
    const { out } = run([join(SKILL, "templates"), "--json"]);
    const rules = new Set([...out.matchAll(/"rule": "([\w-]+)"/g)].map((match) => match[1]));
    expect(Object.keys(TABLE).filter((rule) => rules.has(rule))).toEqual(none);
    expect(out).toContain('"files"');
  });
});
