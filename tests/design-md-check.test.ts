/**
 * Laws of scripts/design/design-md-check.ts: a file written from the tokens
 * agrees with them, one changed value is found in its theme, and a file that
 * could not be compared never passes. A value that is lost or counts something
 * else is broken, also where the CSS has the same. The template agrees with the token
 * templates of the topic css.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as Check from "../scripts/design/design-md-check.ts";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(SKILL, "scripts/design/design-md-check.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const { entriesOf, frontMatter, readAmount } = (await import(SCRIPT)) as typeof Check;

let folder = "";
beforeAll(() => {
  folder = mkdtempSync(join(process.cwd(), ".design-md-"));
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

let runs = 0;
function check(design: string, ...sheets: readonly string[]) {
  const id = ++runs;
  const file = join(folder, `${id}.md`);
  writeFileSync(file, design);
  const css = sheets.flatMap((sheet, index) => {
    const path = join(folder, `${id}-${index}.css`);
    writeFileSync(path, sheet);
    return ["--css", path];
  });
  const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, SCRIPT, file, ...css]);
  return { exitCode, out: stdout.toString(), reason: stderr.toString().split("\n", 1).join("") };
}
const design = (yaml: string) => `---\nname: Sample\n${yaml}\n---\n\n## Overview\n`;
const wrongLines = (out: string) => out.split("\n").filter((line) => line.startsWith("wrong"));

const NAMES = ["ink", "ground", "accent", "hint"] as const;
const toHex = (parts: readonly number[]) =>
  `#${parts.map((part) => part.toString(16).padStart(2, "0")).join("")}`;
const channel = fc.integer({ min: 0, max: 255 });
const hex = fc.tuple(channel, channel, channel).map(toHex);
const colours = fc.array(hex, { minLength: NAMES.length, maxLength: NAMES.length });
const palette = fc.record({
  light: colours,
  dark: colours,
  radius: fc.integer({ min: 1, max: 40 }),
  time: fc.integer({ min: 1, max: 900 }),
});

interface Palette {
  readonly light: readonly string[];
  readonly dark: readonly string[];
  readonly radius: number;
  readonly time: number;
}

const tokens = (values: readonly string[]) =>
  NAMES.map((name, index) => `--${name}: ${values[index]};`).join(" ");
const styles: readonly ((value: Palette) => string)[] = [
  ({ light, dark }) =>
    `:root { color-scheme: light dark; ${tokens(light.map((value, index) => `light-dark(${value}, ${dark[index]})`))} }`,
  ({ light, dark }) =>
    `:root { ${tokens(light)} } @media (prefers-color-scheme: dark) { :root { ${tokens(dark)} } }`,
  ({ light, dark }) =>
    `:root { ${tokens(light)} } :root[data-theme="dark"] { color-scheme: dark; ${tokens(dark)} }`,
];
const sizes = ({ radius, time }: Palette) =>
  `:root { --base: ${radius / 32}rem; --radius-lg: calc(var(--base) * 2); --duration-fast: ${time / 1000}s; }`;
const lines = (values: readonly string[], indent: string) =>
  NAMES.map((name, index) => `${indent}${name}: "${values[index]}"`).join("\n");
const written = ({ light, dark, radius, time }: Palette) =>
  design(
    `colors:\n${lines(light, "  ")}\n  dark:\n${lines(dark, "    ")}\nrounded:\n  lg: ${radius}px\nmotion:\n  fast:\n    duration: ${time}ms`,
  );

test("a file written from the tokens agrees with them, however the CSS makes its themes", async () => {
  await fc.assert(
    fc.property(palette, fc.constantFrom(...styles), (value, style) => {
      const result = check(written(value), style(value), sizes(value));
      expect(result.reason).toBe("");
      expect(result.out).toContain("ok: 12 values compared");
      expect(result.exitCode).toBe(0);
    }),
    { numRuns: 40 },
  );
});

test("one colour changed in one theme is found there, and nowhere else", async () => {
  await fc.assert(
    fc.property(
      palette,
      fc.constantFrom(...styles),
      fc.constantFrom("light" as const, "dark" as const),
      fc.nat(NAMES.length - 1),
      (value, style, scheme, index) => {
        const old = value[scheme][index] ?? "";
        const turned = toHex(
          [1, 3, 5].map((at) => (Number.parseInt(old.slice(at, at + 2), 16) + 128) % 256),
        );
        const changed = { ...value, [scheme]: value[scheme].with(index, turned) };
        const result = check(written(value), style(changed), sizes(value));
        expect(result.exitCode).toBe(1);
        expect(wrongLines(result.out)).toHaveLength(1);
        expect(result.out).toContain(
          `${scheme}: the file has ${old}, --${NAMES[index]} is ${turned}`,
        );
      },
    ),
    { numRuns: 40 },
  );
});

test("a size, a time and an alpha that differ are found, a size inside a clamp() is right", () => {
  const css =
    ":root { --radius-lg: 8px; --duration-fast: 120ms; --veil: rgb(0 0 0 / 40%); --space-s: clamp(1rem, 2vw, 1.5rem); }";
  const file = (radius: string, time: string, veil: string, space: string) =>
    design(
      `colors:\n  veil: "${veil}"\nrounded:\n  lg: ${radius}\nspacing:\n  s: ${space}\nmotion:\n  fast:\n    duration: ${time}`,
    );
  for (const space of ["1rem", "20px", "24px"])
    expect(check(file("0.5rem", "0.12s", "#00000066", space), css).exitCode).toBe(0);
  for (const [path, changed] of [
    ["rounded.lg", file("9px", "0.12s", "#00000066", "1rem")],
    ["motion.fast.duration", file("8px", "0.12ms", "#00000066", "1rem")],
    ["colors.veil", file("8px", "120ms", "#000000", "1rem")],
    ["spacing.s", file("8px", "120ms", "#00000066", "25px")],
  ] as const) {
    const result = check(changed, css);
    expect(result.exitCode).toBe(1);
    expect(wrongLines(result.out)).toHaveLength(1);
    expect(wrongLines(result.out)[0]).toContain(`differs   ${path} `);
  }
});

test("a name without a token, a reference to nothing, a circle and an invalid colour are wrong", () => {
  const css = ":root { --ink: #000; }";
  const file = (line: string) => design(`colors:\n  ink: "#000"\n  ${line}`);
  for (const [line, kind] of [
    ['invented: "#123456"', "missing"],
    ['other: "{colors.nothing}"', "leads nowhere"],
    ['a: "{colors.b}"\n  b: "{colors.a}"', "leads nowhere"],
    ['other: "blueish"', "broken"],
    ['dark:\n    ink: "#fff"', "differs"],
  ] as const) {
    const result = check(file(line), css);
    expect(result.exitCode).toBe(1);
    expect(wrongLines(result.out)[0]).toContain(kind);
  }
  expect(check(file('other: "{colors.ink}"'), `${css} :root { --other: #000; }`).exitCode).toBe(0);
});

test("a value that YAML does not read as text or number is broken, an empty group is not", () => {
  const css = ":root { --ink: #000; --primary: #123456; --radius-lg: 8px; --duration-fast: 0s; }";
  const file = (rest: string) => design(`colors:\n  ink: "#000"\n${rest}`);
  for (const [path, rest] of [
    ["colors.primary", "  primary: #fff"],
    ["colors.primary", '  primary: ["#123456"]'],
    ["colors.primary", "  primary: true"],
    ["colors.brand.primary", "  brand:\n    primary:"],
    ["colors.dark.ink", "  dark:\n    ink: #000"],
    ["colors.light", '  light: "#fff"'],
    ["rounded.lg", "rounded:\n  lg:"],
    ["motion.fast.duration", "motion:\n  fast:\n    duration: null"],
    ["typography.body.fontSize", "typography:\n  body:\n    fontSize: [1rem, 2rem]"],
  ] as const) {
    const result = check(file(rest), css);
    expect([rest, result.exitCode]).toEqual([rest, 1]);
    expect(wrongLines(result.out)).toHaveLength(1);
    expect(wrongLines(result.out)[0]).toContain(`broken    ${path} `);
  }
  for (const rest of ["rounded:", "spacing: {}", "typography:\n  body:\n    fontWeight:"])
    expect(check(file(rest), css)).toMatchObject({ exitCode: 0, reason: "" });
});

test("a value that counts something else is broken, also when the CSS has the same", () => {
  const names = {
    "rounded.lg": "--radius-lg",
    "spacing.s": "--space-s",
    "motion.fast.duration": "--duration-fast",
    "typography.body.lineHeight": "--leading-body",
  };
  const run = (path: keyof typeof names, value: string) => {
    const keys = path.split(".");
    const yaml = keys.map((key, depth) => `${"  ".repeat(depth)}${key}:`).join("\n");
    return check(design(`${yaml} ${value}`), `:root { ${names[path]}: ${value}; }`);
  };
  for (const [path, value] of [
    ["motion.fast.duration", "12px"],
    ["motion.fast.duration", "50%"],
    ["rounded.lg", "3s"],
    ["rounded.lg", "12pxx"],
    ["spacing.s", "90deg"],
    ["typography.body.lineHeight", "5ms"],
  ] as const) {
    const result = run(path, value);
    expect([path, value, result.exitCode]).toEqual([path, value, 1]);
    expect(wrongLines(result.out)[0]).toContain(`broken    ${path}  "${value}" is no `);
  }
  for (const [path, value] of [
    ["motion.fast.duration", "0.12s"],
    ["motion.fast.duration", "0"],
    ["rounded.lg", "50%"],
    ["rounded.lg", "0.5em"],
    ["spacing.s", "2cqi"],
    // The format allows a plain number, for a scale that calc() multiplies.
    ["spacing.s", "4"],
    ["typography.body.lineHeight", "1.5"],
    ["typography.body.lineHeight", "24px"],
  ] as const)
    expect([path, value, run(path, value).exitCode]).toEqual([path, value, 0]);
});

test("a colour with one value in the file has to hold in both themes", () => {
  const css =
    ":root { color-scheme: light dark; --ink: light-dark(#000, #fff); --brand: #123456; }";
  const result = check(design('colors:\n  ink: "#000"\n  brand: "#123456"'), css);
  expect(result.exitCode).toBe(1);
  expect(result.out).toContain("dark: the file has #000, --ink is #ffffff");
  expect(result.out).not.toContain("brand");
});

test("the dark theme is found by its scheme, by its name and when it equals the light one", () => {
  const file = (dark: string) => design(`colors:\n  ink: "#000"\n  dark:\n    ink: "${dark}"`);
  for (const [css, dark] of [
    [
      ':root { --ink: #000; } :root[data-theme="night"] { color-scheme: dark; --ink: #fff; }',
      "#fff",
    ],
    [":root { --ink: #000; } .dark { --ink: #fff; }", "#fff"],
    [':root { --ink: #000; } :root[data-theme="dark-blue"] { --ink: #fff; }', "#fff"],
    [
      ":root { --ink: #000; } @media (prefers-color-scheme: dark) { :root { --ink: #000; } }",
      "#000",
    ],
  ] as const) {
    expect(check(file(dark), css)).toMatchObject({ exitCode: 0, reason: "" });
    expect(check(file("#123456"), css).out).toContain("dark: the file has #123456");
  }
});

test("a role of the CSS that the file does not name is listed and is no fault", () => {
  const css =
    ":root { color-scheme: light dark; --ink: light-dark(#000, #eee); --card: light-dark(#fff, #111); --red: #f00; }";
  const result = check(design('colors:\n  ink: "#000"\n  dark:\n    ink: "#eee"'), css);
  expect(result.exitCode).toBe(0);
  expect(result.out).toContain("not in the file: --card\n");
});

test("a file that cannot be compared is an input error and never a pass", () => {
  const css = ":root { --ink: #000; }";
  for (const [reason, file, sheet] of [
    ["no front matter", "# Design\n", css],
    ["no front matter", "", css],
    ["not YAML", "---\na: [\n---\n", css],
    ["to compare", design(""), css],
    ["to compare", design("colors: {}"), css],
    ["no colour", design("typography:\n  body:\n    fontWeight: 400"), css],
    ["are the names", design("typography:\n  body:\n    fontSize: 1rem"), css],
  ] as const) {
    const result = check(file, sheet);
    expect(result).toMatchObject({ exitCode: 2, out: "" });
    expect(result.reason).toContain(reason);
  }
  const run = (...args: string[]) => Bun.spawnSync([process.execPath, SCRIPT, ...args]).exitCode;
  expect(run("missing.md", "--css", "missing.css")).toBe(2);
  expect(run()).toBe(2);
  expect(run("a.md")).toBe(2);
  expect(run("a.md", "--css")).toBe(2);
  expect(run("--help")).toBe(0);
});

test("a stylesheet without tokens never lets a file pass", () => {
  const result = check(design('colors:\n  ink: "#000"'), "");
  expect(result.exitCode).toBeGreaterThan(0);
});

test("a size reads the same in px and rem and after calc(), and nonsense is never a size", async () => {
  await fc.assert(
    fc.property(fc.integer({ min: 1, max: 400 }), fc.integer({ min: 1, max: 9 }), (px, times) => {
      for (const text of [
        `${px * times}px`,
        `${(px * times) / 16}rem`,
        `calc(${px}px * ${times})`,
        `calc(${times} * ${px / 16}rem)`,
        `calc(${px * times * 2}px / 2)`,
        `calc(${px * times + 3}px - 3px)`,
        `calc(${px * times - 6}px + 2 * 3px)`,
      ]) {
        const amount = readAmount(text);
        expect(amount?.unit).toBe("px");
        expect(amount?.value).toBeCloseTo(px * times);
      }
    }),
  );
  const nonsense = [
    "",
    "auto",
    "1px 2px",
    "calc(1px + 1s)",
    "calc(1px * 1px)",
    "calc(1px",
    "1px)",
    "calc(1px / 0)",
    "var(--x)",
  ];
  for (const text of nonsense) expect(readAmount(text)).toBeNull();
});

test("names in camel case are looked for with hyphens, and DEFAULT is the bare token", () => {
  const yaml = 'colors:\n  onSurface: "#000"\n  brand:\n    500: "#111"\nrounded:\n  DEFAULT: 4px';
  const { entries } = entriesOf(frontMatter(design(yaml)));
  expect(entries.map((entry) => entry.tokens)).toEqual([
    ["--onSurface", "--color-onSurface", "--on-surface", "--color-on-surface"],
    ["--brand-500", "--color-brand-500"],
    ["--radius", "--rounded"],
  ]);
});

test("the template agrees with the token templates", () => {
  const { exitCode, stdout } = Bun.spawnSync([
    process.execPath,
    SCRIPT,
    join(SKILL, "templates/design/DESIGN.md"),
    ...["tokens", "fluid"].flatMap((name) => ["--css", join(SKILL, `templates/css/${name}.css`)]),
  ]);
  expect(stdout.toString()).toMatch(/^ok: \d{2} values compared$/m);
  expect(exitCode).toBe(0);
});
