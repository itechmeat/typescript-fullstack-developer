/**
 * Laws for what the scripts of the topic `shadcn-base-ui` read: violations as
 * projects write them, next to correct code that looks alike.
 * Statements:
 *   U1  component-audit reports each violation of the table under its rule, in
 *       every legal notation, and nothing for the correct look-alikes.
 *   U2  A marker whose only reason is the end of its comment has no reason.
 *   U3  Text in comments, strings and JSX text around the code never changes
 *       the findings.
 *   U4  A banned package is found under an alias, and a root without a
 *       package.json is said to be not checked.
 *   U5  style-hooks-check reports the hooks nobody sets and accepts those the
 *       project sets, and reads a package hoisted to a folder above.
 *   U6  upgrade-check refuses a missing source folder; the shared reader finds
 *       components of the package root and every line of a release note.
 *   U7  Files are judged by the package.json of the package that owns them, and
 *       --root names another one.
 *   U8  A link in a button is a fact only where the button was read.
 *   U9  A library that does not use Base UI is not judged, unless --migrate asks for it.
 *   U10 --skip leaves out the rules it names, says so, and refuses what is no rule.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/cases-shadcn-base-ui.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as ComponentAudit from "../scripts/shadcn-base-ui/component-audit.ts";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCRIPTS = join(SKILL, "scripts/shadcn-base-ui");
// The reader the three scripts share; importing it runs no audit.
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const reader = (await import(join(SCRIPTS, "component-audit.ts"))) as typeof ComponentAudit;

let scratch = "";
beforeAll(() => {
  scratch = mkdtempSync(join(process.cwd(), ".cases-shadcn-"));
});
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let counter = 0;
function project(files: Record<string, string>): string {
  const root = join(scratch, `p${counter++}`);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  }
  return root;
}

function run(script: string, root: string, ...args: string[]) {
  const child = spawnSync(process.execPath, [join(SCRIPTS, script), "--root", root, ...args], {
    cwd: root,
    encoding: "utf8",
  });
  return { code: child.status, out: child.stdout, err: child.stderr };
}

/** The findings of a run by file, each as the text after the severity up to the next colon. */
function byFile(out: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  const line = /^src\/(\S+?):\d+: (?:error|warning) ([^:]+):/gm;
  for (const [, file = "", what = ""] of out.matchAll(line))
    found.set(file, [...(found.get(file) ?? []), what]);
  return found;
}

const POPOVER = 'import { Popover } from "@base-ui/react/popover";\n';
const DIALOG = 'import { Dialog } from "@base-ui/react/dialog";\n';
const WHOLE =
  "export const A = () => <Popover.Root><Popover.Portal><Popover.Positioner><Popover.Popup>x</Popover.Popup></Popover.Positioner></Popover.Portal></Popover.Root>;\n";
const named = (title: string) =>
  `<Dialog.Root><Dialog.Portal><Dialog.Popup>${title}</Dialog.Popup></Dialog.Portal></Dialog.Root>`;

/** The .tsx sources each rule reports; "" holds the correct look-alikes. */
const CODE: Readonly<Record<string, readonly string[]>> = {
  "button-render-link": [
    "const a = <Button onClick={() => go()} render={<a href='/d' />}>D</Button>;",
    "const a = <Button\n  nativeButton={false}\n  render={<a href='/d' />}\n>D</Button>;",
    "const a = <Dialog.Close render={<a href='/d' />}>D</Dialog.Close>;",
    "const a = <DialogTrigger render={<NavLink to='/d' />}>D</DialogTrigger>;",
    'import { Button as Press } from "@base-ui/react/button";\nconst a = <Press render={<a href="/d" />} />;',
  ],
  "popup-without-positioner": [
    'import { Popover } from "@base-ui/react";\nconst a = <Popover.Portal><Popover.Popup>x</Popover.Popup></Popover.Portal>;',
    'import * as Base from "@base-ui/react";\nconst a = <Base.Popover.Portal><Base.Popover.Popup /></Base.Popover.Portal>;',
  ],
  "popup-without-portal": [
    `${POPOVER}${WHOLE.replace(">x<", "><Popover.Root><Popover.Positioner><Popover.Popup /></Popover.Positioner></Popover.Root><")}`,
    `${POPOVER}${WHOLE}const b = <Popover.Root><Popover.Positioner><Popover.Popup>x</Popover.Popup></Popover.Positioner></Popover.Root>;`,
    `${POPOVER}const b = <Popover.Root><Popover.Portal><i /></Popover.Portal><Popover.Positioner><Popover.Popup>x</Popover.Popup></Popover.Positioner></Popover.Root>;`,
    `${POPOVER}const b = <Popover.Root><Popover.Positioner><Popover.Portal><Popover.Popup>x</Popover.Popup></Popover.Portal></Popover.Positioner></Popover.Root>;`,
  ],
  "dialog-without-title": [
    `${DIALOG}const a = <Dialog.Portal><Dialog.Popup>x${named("<Dialog.Title>T</Dialog.Title>")}</Dialog.Popup></Dialog.Portal>;`,
    `${DIALOG}const a = ${named("<Dialog.Title>T</Dialog.Title>")};\nconst b = ${named("text")};`,
  ],
  "radix-import": [
    'const D = import("@radix-ui/react-dialog");',
    'import{Slot}from"@radix-ui/react-slot";',
    'import { Dialog } from\n  "radix-ui/dialog";',
  ],
  "old-package-name": ['const D = require("@base-ui-components/react/dialog");'],
  "utility-class-helper": ['const m = require("tailwind-merge");'],
  "utility-classes": [
    'const a = <div className={cn("flex items-center gap-2 p-4", c)} />;',
    'const a = <div className={c ? "flex items-center" : "grid gap-2"} />;',
    "const a = <div className={`\n  flex\n  items-center\n`} />;",
    'const a = <div className="absolute inset-0 border shadow-md" />;',
    'const a = <div className="md:flex hover:bg-muted" />;',
    'const a = createElement("div", { className: "flex items-center" });',
  ],
  "cli-cn": ['import {\n  cn,\n  other,\n} from "@/lib/utils";'],
  "state-attribute": [
    'const p = { "data-state": "open" };',
    "const a = <i className={`data-[state=open]:x`} />;",
    `const a = document.querySelector('[data-state="active"]');`,
  ],
  "as-child": [
    "const a = <p>and // or <B asChild /></p>;",
    "const a = <p>src/*.ts, don't</p>;\nconst b = <B asChild />;\n/* end */",
    "type F = <T>(x: T) => void;\nconst id = <T,>(x: T) => x;\nconst b = 1 < 2 && <B asChild />;",
  ],
  "": [
    'const a = <tr data-state={row.on ? "selected" : undefined} className="data-[state=selected]:x" />;',
    'import { useRender } from "@base-ui/react/use-render";\nfunction ItemButton(p) {\n  return useRender(p);\n}\nconst a = <ItemButton render={<a href="/d" />}>D</ItemButton>;',
    `${DIALOG}const DialogPortal = Dialog.Portal;\nconst C = () => <DialogPortal><Dialog.Popup aria-label="a">x</Dialog.Popup></DialogPortal>;`,
    "const a = <Tooltip.Trigger render={<a href='/d' />}>D</Tooltip.Trigger>;",
    'import { PreviewCard as Card } from "@base-ui/react/preview-card";\nconst a = <Card.Trigger render={<Link to="/d" />} />;',
    "const a = <Button render={<a.div />}>D</Button>;",
    "const a = <Button render={<span><a href='/d' /></span>}>D</Button>;",
    POPOVER + WHOLE,
    `${POPOVER}const Box = () => <Popover.Popup>x</Popover.Popup>;\nconst b = <Popover.Portal><Popover.Positioner><Box /></Popover.Positioner></Popover.Portal>;`,
    `${DIALOG}const a = <Dialog.Portal><Dialog.Popup aria-label="Search">x</Dialog.Popup></Dialog.Portal>;`,
    `${DIALOG}const T = () => <Dialog.Title />;\nconst C = ({ children }) => <Dialog.Portal><Dialog.Popup>{children}</Dialog.Popup></Dialog.Portal>;`,
    'const a = <div className="grid-item flex-child" />;',
    'const a = <div className="block hidden" title="flex items-center" />;',
    'const a = <p>Use render, not asChild.</p>;\nconst b = "asChild";',
  ],
};

const CSS: Readonly<Record<string, readonly string[]>> = {
  important: [
    '.a::before { content: "/*"; }\n.b { color: var(--x) !important; }\n/* end */',
    ".a { color: var(--x) ! IMPORTANT; }",
  ],
  "high-z-index": [".a { z-index : 9999; }"],
  "theme-block-in-module": [":global .dark .a { color: var(--x); }"],
  "css-framework-at-rule": [
    '@import url("tailwindcss");',
    '@import\n  "tailwindcss";',
    '@reference "../app.css";',
    ".a { @variant dark { color: var(--x); } }",
  ],
  "radix-variable": ['.a[ data-state = "open" ] { color: var(--x); }'],
  "literal-colour": [
    ".a { color: white }",
    ".a { border: 1px solid red; }",
    ".a { color: hwb(12 50% 0%); }",
    ".a { color: color(display-p3 1 0 0); }",
    ".a { color: RGB(1 2 3); }",
  ],
  "": [
    '.a[data-state="loading"] { color: var(--x); }',
    "#fade { color: var(--x); }\n.red:hover, .white { color: var(--white); }",
    '.a { fill: url(#abc123); content: "#fff !important [data-state]"; }',
    ".a { color: oklch(from var(--x) l c h / 50%); }",
    ".a { color: var(\n  --x,\n  #fff\n); white-space: nowrap; }",
    ".a { background: color-mix(in oklch, var(--x), transparent); transition: color 1s; }",
  ],
};

test("U1: each violation is reported under its rule, correct look-alikes are not", () => {
  const list = (table: typeof CODE, end: string) =>
    Object.entries(table).flatMap(([rule, texts]) =>
      texts.map((text, index) => [`${rule}${index}${end}`, rule, text] as const),
    );
  const cases = [...list(CODE, ".tsx"), ...list(CSS, ".module.css")];
  const root = project(Object.fromEntries(cases.map(([file, , text]) => [`src/${file}`, text])));
  const found = byFile(run("component-audit.ts", root).out);
  const show = (rules: (file: string, rule: string) => string) =>
    cases.map(([file, rule, text]) => `${rules(file, rule)} <- ${text}`);
  expect(show((file) => [...new Set(found.get(file))].join())).toEqual(show((_, rule) => rule));
});

test("U1: one cause is reported once, and a link in a button as sure as the code shows", () => {
  const link = (props: string) =>
    `import { Button } from "@base-ui/react/button";\nconst a = <Button ${props} render={<a href="/d" />}>D</Button>;`;
  const root = project({
    "src/a.tsx": `const a = <p>\n${'<i className="flex p-2" />\n'.repeat(7)}</p>;`,
    "src/b.tsx": "function Tip({ asChild }) { return asChild ? 1 : 2; }\nexport { Tip as Hint };",
    "src/c.tsx": "const a = <Hint asChild><b /></Hint>;",
    "src/d.tsx": link("nativeButton={false}"),
    "src/e.tsx": link(""),
  });
  const { out } = run("component-audit.ts", root);
  expect(out).toContain("on 7 lines: 2, 3, 4, 5, 6, ...");
  const found = [...out.matchAll(/^src\/(\w)\S+ (\w+ [\w-]+)/gm)].map(([, a, b]) => `${a} ${b}`);
  const links = "d error button-render-link,e warning button-render-link";
  expect(found.join()).toBe(`a error utility-classes,b error as-child,${links}`);
});

test("U2: the end of a block comment is not a reason", () => {
  const root = project({
    "src/a.tsx": "/* component-audit-ignore as-child: */\nconst a = <B asChild />;",
    "src/b.tsx": "const a = <p>\n{/* component-audit-ignore as-child: */}\n<B asChild /></p>;",
    "src/c.tsx": "/* component-audit-ignore as-child: another library */\nconst a = <B asChild />;",
  });
  const both = ["ignore-without-reason", "as-child"];
  const found = byFile(run("component-audit.ts", root, "--migrate").out);
  expect(Object.fromEntries(found)).toEqual({ "a.tsx": both, "b.tsx": both });
});

test("U2: a marker reaches the next line only when no code stands beside it", () => {
  const reason = "component-audit-ignore as-child: another library";
  const bad = "const a = <B asChild />;";
  const files = {
    "a.tsx": `if (b) {\n  f();\n} // ${reason}\n${bad}`,
    "b.tsx": `const f = () =>\n{ // ${reason}\n${bad} }`,
    "c.tsx": `const a = <p>\n{/* ${reason} */}\n<B asChild /></p>;`,
    "d.tsx": `/* a note\n${reason} */\n${bad}`,
    "e.tsx": `const a = <p>\n{/* a note\n${reason} */}\n<B asChild /></p>;`,
    // The bare word is a marker that is not finished; a sentence about it is none.
    "f.tsx": `// component-audit-ignore\n${bad}`,
    "g.tsx": `const a = <p>\n{/* component-audit-ignore */}\n<B asChild /></p>;`,
    "h.tsx": `// Write component-audit-ignore\nf();`,
  };
  const root = project(
    Object.fromEntries(Object.entries(files).map(([name, text]) => [`src/${name}`, text])),
  );
  const missed = ["ignore-unused", "as-child"];
  const bare = ["ignore-without-reason", "as-child"];
  const found = byFile(run("component-audit.ts", root, "--migrate").out);
  expect(Object.fromEntries(found)).toEqual({
    "a.tsx": missed,
    "b.tsx": missed,
    "f.tsx": bare,
    "g.tsx": bare,
  });
});

test("U3: comments, strings and JSX text never change the code that is read", async () => {
  const word = fc.constantFrom("asChild", "//", "/*", "'", '"', "<", "a", "`", "\n", "&");
  const noise = fc.array(word).map((list) => list.join(" "));
  await fc.assert(
    fc.property(noise, (raw) => {
      const inline = raw.replaceAll("\n", " ");
      const text = raw.replaceAll("<", "");
      const comment = `/* ${raw} */`;
      const code = `const s = ${JSON.stringify(inline)};${comment}\nconst a = <p>${text}<B asChild /></p>;`;
      const source = reader.readCode(code, true);
      expect(source.code.length).toBe(code.length);
      expect(source.code.match(/asChild/g)).toHaveLength(1);
      expect(source.elements.map((element) => element.name)).toEqual(["p", "B"]);
      const css = `.a { content: ${JSON.stringify(inline)}; ${comment} color: red; }`;
      expect(reader.readCss(css).code.replace(/\s+/g, " ")).toMatch(
        /^\.a \{ content: " ?; color: red; \}$/,
      );
    }),
  );
});

test("U4: banned packages under an alias, and a root without package.json", () => {
  const root = project({
    "package.json":
      '{"dependencies":{"tailwind-variants":"4","prims":"npm:@radix-ui/react-slot@1","ok":"npm:zod@4"}}',
    "src/a.ts": "export const a = 1;",
  });
  const banned = run("component-audit.ts", root, "--migrate");
  const names = [...banned.out.matchAll(/((?:banned|utility)-package: [\w-]+)/g)];
  expect(names.map(([, name]) => name)).toEqual([
    "utility-package: tailwind-variants",
    "banned-package: prims",
  ]);
  const src = join(root, "src");
  const bare = run("component-audit.ts", src, src, "--json", "--migrate");
  expect(bare.err).toContain("packages not checked");
  expect(bare.out).toContain('"packagesChecked": false');
});

test("U7: a path from the workspace root is judged by its own package", () => {
  const banned = { dependencies: { "radix-ui": "1", "@base-ui/react": "1" } };
  const root = project({
    "package.json": '{"workspaces":["packages/*"],"devDependencies":{"tailwindcss":"4"}}',
    "packages/ui/package.json": JSON.stringify({ name: "ui", ...banned }),
    "packages/ui/src/package.json": '{ "type": "module" }',
    "packages/ui/src/a.ts": "export const a = 1;",
    "packages/ok/package.json": '{ "name": "ok" }',
    "packages/ok/src/a.ts": "export const a = 1;",
  });
  const audit = (...args: string[]) => {
    const file = join(SCRIPTS, "component-audit.ts");
    const { stdout, stderr } = spawnSync(process.execPath, [file, ...args, "--migrate"], {
      cwd: root,
      encoding: "utf8",
    });
    const found = [...stdout.matchAll(/^(\S+):1: error (?:banned|utility)-package: (\S+):/gm)];
    return [found.map(([, path, name]) => `${path} ${name}`).join(), stderr];
  };
  expect(audit("packages/ui/src")).toEqual(["packages/ui/package.json radix-ui", ""]);
  expect(audit("packages")[0]).toBe("packages/ui/package.json radix-ui");
  expect(audit("packages/ok/src")[0]).toBe("");
  expect(audit("packages/ui/src", "--root", ".")[0]).toBe("package.json tailwindcss");
});

test("U8: a link in a button is a fact only where the button was read", () => {
  const link = (name: string, from: string) =>
    `import { ${name} } from "${from}";\nconst a = <${name} nativeButton={false} render={<a href="/d" />}>D</${name}>;`;
  const root = project({
    "src/button.tsx":
      'import { Button as Base } from "@base-ui/react/button";\nexport const PressButton = (p) => <Base {...p} />;',
    "src/wide.tsx": "export function WideButton({ ...p }) { return <PressButton {...p} />; }",
    "src/box.tsx": "export const BoxButton = (p) => <div><i /></div>;",
    "src/known.tsx": link("Button", "@base-ui/react/button"),
    "src/read.tsx": link("PressButton", "./button"),
    "src/outer.tsx": link("WideButton", "./wide"),
    "src/other.tsx": link("BoxButton", "./box"),
    "src/unread.tsx": link("KitButton", "@acme/kit"),
  });
  const { out } = run("component-audit.ts", root);
  const line = /^src\/(\w+)\S+ (\w+) button-render-link: (With|A link rendered through)/gm;
  expect([...out.matchAll(line)].map(([, ...found]) => found.join(" "))).toEqual([
    "known error With",
    "other warning A link rendered through",
    "outer error With",
    "read error With",
    "unread warning A link rendered through",
  ]);
  expect(out).toContain("Look at the rendered element first");
});

const FRAMEWORK = [
  "utility-classes",
  "utility-class-helper",
  "utility-package",
  "animation-utility",
  "cli-cn",
  "css-framework-at-rule",
];
const skip = (rules: readonly string[]) => rules.flatMap((rule) => ["--skip", rule]);
/** The rules of a run, each once. */
const rulesOf = (out: string) =>
  [...new Set([...out.matchAll(/^\S+:\d+: (?:error|warning) ([\w-]+):/gm)].map(([, it]) => it))]
    .toSorted((a = "", b = "") => a.localeCompare(b))
    .join();

test("U9: a library without Base UI is judged only with --migrate", () => {
  const files = { "package.json": "{}", "src/a.tsx": "const a = <B asChild />;" };
  const sentence = "no @base-ui/react in the package.json or the code";
  const bare = run("component-audit.ts", project(files));
  expect([bare.code, bare.out]).toEqual([2, ""]);
  expect(bare.err).toContain(sentence);
  expect(bare.err).toContain("--migrate");
  expect(run("component-audit.ts", project({ ...files, "src/a.tsx": "f();" })).code).toBe(2);
  const moving = run("component-audit.ts", project(files), "--migrate");
  expect([moving.code, rulesOf(moving.out)]).toEqual([1, "as-child"]);
  expect(moving.err).toContain(sentence);
  const manifest = (name: string, range: string) => ({
    "package.json": JSON.stringify({ dependencies: { [name]: range } }),
  });
  const other = manifest("ui", "npm:@other/base-ui@1.10.0");
  expect(run("component-audit.ts", project({ ...files, ...other })).code).toBe(2);
  for (const more of [
    manifest("@base-ui/react", "1"),
    manifest("ui", "npm:@base-ui/react@1.10.0"),
    { "src/b.tsx": POPOVER },
  ]) {
    const used = run("component-audit.ts", project({ ...files, ...more }));
    expect([used.code, rulesOf(used.out), used.err]).toEqual([1, "as-child", ""]);
  }
});

test("U10: --skip leaves out what it names, says so, and refuses what is no rule", () => {
  const root = project({
    "package.json":
      '{"dependencies":{"@base-ui/react":"1","tailwindcss":"4","tailwind-merge":"3","radix-ui":"1"}}',
    "components.json": "{}",
    "src/a.tsx":
      'import { cva } from "class-variance-authority";\nconst a = <i className="flex p-2 text-sm" />;\nconst b = <B asChild />;',
    "src/a.css": '@import "tailwindcss";\n@theme { --a: b; }\n',
  });
  const all = run("component-audit.ts", root);
  for (const rule of ["as-child", "banned-package", "utility-package", "utility-classes"])
    expect(rulesOf(all.out)).toContain(rule);
  expect(rulesOf(all.out)).toContain("css-framework-at-rule");
  const kept = run("component-audit.ts", root, ...skip(FRAMEWORK));
  expect([kept.code, rulesOf(kept.out)]).toEqual([1, "as-child,banned-package,cli-config"]);
  expect(kept.out).toContain("banned-package: radix-ui");
  expect(kept.err).toBe(`component-audit: left out by --skip: ${FRAMEWORK.join(", ")}\n`);
  const rest = [...FRAMEWORK, "as-child", "banned-package", "cli-config"];
  expect(run("component-audit.ts", root, ...skip(rest)).code).toBe(0);
  expect(run("component-audit.ts", root, "--json", "--skip", "as-child").out).toContain(
    '"skipped": [\n    "as-child"\n  ]',
  );
  const unknown = run("component-audit.ts", root, "--skip", "utility");
  expect([unknown.code, unknown.out]).toEqual([2, ""]);
  expect(unknown.err).toContain("--skip utility: no such rule; the rules are ");
  expect(run("component-audit.ts", root, "--skip").code).toBe(2);
  // Every rule of the header of the usage is one, and the marker of a skipped rule is not unused.
  const { out } = run("component-audit.ts", root, "--help");
  for (const rule of FRAMEWORK) expect(out).toContain(`--skip ${rule}`);
  const marked = project({
    "src/a.tsx": `${POPOVER}const a = <B asChild />; // component-audit-ignore as-child: another library`,
  });
  expect(run("component-audit.ts", marked, "--skip", "as-child").code).toBe(0);
});

test("U10: every rule that the script decides itself can be left out", () => {
  const text = readFileSync(join(SCRIPTS, "component-audit.ts"), "utf8");
  const own = [...text.matchAll(/\brule: (?:[^",\n]*\? )?"([\w-]+)"(?: : "([\w-]+)")?/g)]
    .flatMap(([, ...ids]) => ids)
    .filter((id) => id !== undefined && !id.startsWith("ignore-"));
  expect(own).toContain("utility-package");
  const root = project({ "src/a.tsx": `${POPOVER}f();` });
  for (const id of own)
    expect([id, run("component-audit.ts", root, "--skip", id).code]).toEqual([id, 0]);
});

/** What style-hooks-check reports, the stylesheet, and the code or tokens next to it. */
const HOOKS: readonly (readonly [string, string, string?])[] = [
  ["unknown-attribute data-opened", '.a::before { content: "/*"; }\n.b[data-opened] {}\n/* end */'],
  ["unknown-variable --anchr", "/* --anchr: 1px; */ .a { width: var(--anchr); }"],
  ["unknown-attribute data-nobody", ".a[data-nobody] {}", "// data-nobody"],
  ["", ".a[data-tone='x'] {}", "useRender({ render, state: { tone } });"],
  ["", ".a[data-foo-bar] {}", "element.dataset.fooBar = '1';"],
  ["", ".a { height: var(--own-height); }", "export const s = `--own-height: 1px`;"],
  ["", '@property --reg { syntax: "*"; inherits: false; }\n.a { width: var(--reg); }'],
  ["", '.a::before { content: "[data-foo] var(--nope)"; }'],
  ["", "@supports (color: var(--anything)) { .a { color: red; } }"],
];

test("U5: hooks nobody sets are reported, hooks of the project are not", () => {
  const files = HOOKS.flatMap(([, css, code = ""], index): [string, string][] => [
    [`src/h${index}.css`, css],
    [`src/h${index}.ts`, code],
  ]);
  const result = run("style-hooks-check.ts", project(Object.fromEntries<string>(files)));
  const found = byFile(result.out);
  expect(HOOKS.map((_, index) => (found.get(`h${index}.css`) ?? []).join())).toEqual(
    HOOKS.map(([expected]) => expected),
  );
  expect(result.err).toContain("list of");
});

test("U5: an unknown attribute stops a module, and is a warning in a global stylesheet", () => {
  const css = ".a[data-nobody] {}";
  const exits = ["src/layout.css", "src/a.module.css"].map((file) => {
    const result = run("style-hooks-check.ts", project({ [file]: css }));
    return [result.code, result.out.includes("unknown-attribute")];
  });
  expect(exits).toEqual([
    [0, true],
    [1, true],
  ]);
});

const PACKAGE = "node_modules/@base-ui/react";
test("U5: a package hoisted to a folder above is the one that is read", () => {
  const root = project({
    [`${PACKAGE}/package.json`]: '{ "version": "1.9.0" }',
    [`${PACKAGE}/docs/react/components/x.md`]: "**Root Data Attributes:**\n\n| `data-old` | x |\n",
    "packages/ui/src/a.css": ".a[data-old] {} .b[data-revealed] {}",
  });
  const result = run("style-hooks-check.ts", join(root, "packages/ui"));
  expect(byFile(result.out).get("a.css")).toEqual(["unknown-attribute data-revealed"]);
  expect(result.err).toBe("");
});

test("U5: the variables of an imported package are read, and named when it is not installed", () => {
  const css = '@import "kit";\n.a { color: var(--kit-red); width: var(--kit-rde); }';
  const kit = {
    "node_modules/kit/package.json": '{ "exports": { ".": { "style": "./index.css" } } }',
    "node_modules/kit/index.css": '@import "./theme.css";',
    "node_modules/kit/theme.css": "@theme { --kit-red: red; }",
  };
  const { out } = run("style-hooks-check.ts", project({ ...kit, "src/a.css": css }));
  expect(byFile(out).get("a.css")).toEqual(["unknown-variable --kit-rde"]);
  const { err } = run("style-hooks-check.ts", project({ "src/a.css": css }));
  expect(err).toContain("not read: kit. Variables that may come from there");
});

test("U5: data-state is Radix's unless the project sets it", () => {
  const files = (code: string) => ({ "src/a.css": "[data-state=on] {}", "src/a.tsx": code });
  const check = (code: string) => run("style-hooks-check.ts", project(files(code))).code;
  expect(check("const s = '[data-state=\"on\"]';")).toBe(1);
  expect(check("const a = <i data-state={state} />;")).toBe(0);
});

test("U6: a missing source folder is an input error", () => {
  const root = project({
    [`${PACKAGE}/package.json`]: '{ "version": "1.0.0" }',
    "package.json": "{}",
  });
  const { code, err } = run("upgrade-check.ts", root, "--src", "nope");
  expect([code, err.includes("path not found")]).toEqual([2, true]);
});

test("U6: components of the package root and whole notes are read", () => {
  const found = reader.baseUiImports(
    'import { AlertDialog as A, OTPField, type Select } from "@base-ui/react";\nimport * as Base from "@base-ui/react";',
  );
  expect([...found.names].join(" ")).toBe("A,alert-dialog OTPField,otp-field Select,select");
  expect([...found.namespaces]).toEqual(["Base"]);
  const headings = ["useRender", "CSP Provider", "Alert Dialog"].map(reader.componentName);
  expect(headings.join()).toBe("use-render,csp-provider,alert-dialog");
  const note =
    "## Drawer\n\n- **Breaking change:** renamed<br />\n  import it as `Drawer` ([#1](u))\n- Fix\n";
  const lines = ["**Breaking change:** renamed import it as `Drawer`", "Fix"];
  expect([...reader.releaseSections(note)]).toEqual([["Drawer", lines]]);
});
