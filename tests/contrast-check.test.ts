/**
 * Laws and controls for scripts/css/contrast-check.ts and the module it
 * reads colours and themes with, scripts/css/css-colour.ts.
 *
 * Statements:
 *   K1  The ratio is between 1 and 21, 1 for equal colours, 21 for black on
 *       white, the same when text and surface change places, and equal to
 *       the formula of WCAG 2.2 on the 8-bit channels.
 *   K2  One colour written as hex, rgb(), hsl(), hwb(), oklab(), oklch(),
 *       color() or a mix with itself gives the same ratio.
 *   K3  Comments, strings, line breaks and upper case around the tokens
 *       change nothing, whatever the comment says.
 *   K4  A stylesheet without a pair never passes: exit 2.
 *   K5  A theme gives the same ratios through light-dark(), a class, an
 *       attribute, a media query, a nested rule and an imported file.
 *   K6  The order of declarations of different tokens changes nothing.
 *   K7  The exit code is 1 exactly when a ratio is below its minimum, and
 *       the minimum is not reached by rounding.
 *   K8  Translucent text gives the ratio of the colour that is seen.
 * The tables hold the named cases: the cascade, the colours that cannot be
 * evaluated, and the exit code of each kind of input.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/contrast-check.test.ts
 */

import { afterAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const SCRIPT = join(SKILL, "scripts/css/contrast-check.ts");
const scratch = mkdtempSync(join(process.cwd(), ".contrast-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Readonly<Record<string, string>>;
let count = 0;
function run(input: string | Files, args: readonly string[] = []) {
  const dir = join(scratch, String(count++));
  mkdirSync(dir);
  const files = typeof input === "string" ? { "tokens.css": input } : input;
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  const command = [SCRIPT, Object.keys(files)[0] ?? "", "--root", dir, ...args];
  const result = spawnSync("bun", command, { encoding: "utf8", maxBuffer: 2 ** 27 });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
interface Check {
  theme: string;
  text: string;
  surface: string;
  ratio: number | null;
  passes: boolean;
  textColour: string | null;
}
const isCheck = (value: unknown): value is Check =>
  isRecord(value) &&
  typeof value["theme"] === "string" &&
  typeof value["text"] === "string" &&
  typeof value["surface"] === "string" &&
  (value["ratio"] === null || typeof value["ratio"] === "number") &&
  typeof value["passes"] === "boolean" &&
  (value["textColour"] === null || typeof value["textColour"] === "string");
function checksOf(input: string | Files, args: readonly string[] = []): Check[] {
  const { out, err } = run(input, ["--json", ...args]);
  if (out === "") throw new Error(`no output: ${err}`);
  const report: unknown = JSON.parse(out);
  const checks: unknown = isRecord(report) ? report["checks"] : undefined;
  if (!Array.isArray(checks) || !checks.every(isCheck)) throw new Error("no list of checks");
  return checks;
}
const ratios = (checks: readonly Check[]): (number | null)[] => checks.map((check) => check.ratio);
/** What a person sees, without the names of the themes and where a token stands. */
const seen = (checks: readonly Check[]): string[] =>
  checks.map((check) => [check.text, check.surface, check.ratio, check.textColour].join(" "));

// The oracle: the formula of WCAG and the conversions of the specifications, written here again.
type Rgb = readonly [number, number, number];
const hex = (rgb: Rgb): string => `#${rgb.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
const linear = (byte: number): number =>
  byte / 255 <= 0.04045 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4;
const light = ([r, g, b]: Rgb): number =>
  0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b) + 0.05;
const wcag = (a: Rgb, b: Rgb): number =>
  Math.max(light(a), light(b)) / Math.min(light(a), light(b));

function hslOf([r, g, b]: Rgb): readonly [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 510;
  if (max === min) return [0, 0, l * 100];
  const range = max - min;
  const s = range / 255 / (1 - Math.abs(2 * l - 1));
  const h = max === r ? (g - b) / range : max === g ? (b - r) / range + 2 : (r - g) / range + 4;
  return [h * 60, s * 100, l * 100];
}
function oklabOf(rgb: Rgb): readonly [number, number, number] {
  const [r, g, b] = [linear(rgb[0]), linear(rgb[1]), linear(rgb[2])];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
const round = (value: number, places = 6): string => value.toFixed(places);

const NOTATIONS: readonly ((rgb: Rgb) => string)[] = [
  (rgb) => hex(rgb).toUpperCase(),
  (rgb) => `rgb(${rgb.join(" ")})`,
  (rgb) => `rgba(${rgb.join(", ")}, 100%)`,
  (rgb) => `rgb(${rgb.map((v) => `${round((v / 255) * 100)}%`).join(" ")} / 1)`,
  (rgb) => {
    const [h, s, l] = hslOf(rgb);
    return `hsl(${round(h)}deg ${round(s)}% ${round(l)}%)`;
  },
  (rgb) => {
    const [h, s, l] = hslOf(rgb);
    return `hsla(${round(h + 360)}, ${round(s)}%, ${round(l)}%, 1)`;
  },
  (rgb) =>
    `hwb(${round(hslOf(rgb)[0] / 360)}turn ${round(Math.min(...rgb) / 2.55)}% ${round(100 - Math.max(...rgb) / 2.55)}%)`,
  (rgb) =>
    `oklab(${oklabOf(rgb)
      .map((v) => round(v, 8))
      .join(" ")})`,
  (rgb) => {
    const [l, a, b] = oklabOf(rgb);
    const hue = (Math.atan2(b, a) * 180) / Math.PI;
    return `oklch(${round(l * 100)}% ${round(Math.hypot(a, b), 8)} ${round(hue)})`;
  },
  (rgb) => `color(srgb ${rgb.map((v) => round(v / 255, 8)).join(" ")})`,
  (rgb) => `color(srgb-linear ${rgb.map((v) => round(linear(v), 8)).join(" ")})`,
  (rgb) => `rgb(calc(${rgb[0]} * 1) calc(${rgb[1]} + 0) max(0, ${rgb[2]}))`,
  (rgb) => `color-mix(in oklab, ${hex(rgb)}, ${hex(rgb)} 30%)`,
  (rgb) => `color-mix(in hsl, ${hex(rgb)} 100%, red)`,
  (rgb) => `oklch(from ${hex(rgb)} l c h)`,
  (rgb) => `rgb(from ${hex(rgb)} r g b)`,
];

const byte = fc.integer({ min: 0, max: 255 });
const colour: fc.Arbitrary<Rgb> = fc.tuple(byte, byte, byte);
const LITERAL = ["--only-pairs"] as const;
const pairs = (list: readonly string[]): string[] => list.flatMap((pair) => ["--pair", pair]);
const root = (declarations: readonly string[]): string => `:root { ${declarations.join("; ")}; }`;

describe("laws", () => {
  test("K1: symmetric, from 1 to 21, and the formula of WCAG", async () => {
    await fc.assert(
      fc.property(fc.array(fc.tuple(colour, colour), { minLength: 1, maxLength: 40 }), (list) => {
        const css = root(list.map(([a, b], i) => `--a${i}: ${hex(a)}; --b${i}: ${hex(b)}`));
        const named = list.flatMap((_, i) => [`a${i}:b${i}:1`, `b${i}:a${i}:1`, `a${i}:a${i}:1`]);
        const found = ratios(checksOf(css, [...LITERAL, ...pairs(named)]));
        for (const [i, [a, b]] of list.entries()) {
          const [there, back, self] = found.slice(i * 3, i * 3 + 3);
          expect(there).toBeCloseTo(wcag(a, b), 9);
          expect(back).toBe(there ?? null);
          expect(self).toBe(1);
          expect(there ?? 0).toBeGreaterThanOrEqual(1);
          expect(there ?? 22).toBeLessThanOrEqual(21);
        }
      }),
      { numRuns: 15 },
    );
    expect(ratios(checksOf(root(["--a: black", "--b: white"]), pairs(["a:b"])))).toEqual([21]);
  });

  test("K2: the notation of a colour does not matter", async () => {
    await fc.assert(
      fc.property(fc.array(colour, { minLength: 1, maxLength: 12 }), (list) => {
        const tokens = list.flatMap((rgb, i) =>
          [hex, ...NOTATIONS].map((write, k) => `--c${i}-${k}: ${write(rgb)}`),
        );
        const named = list.flatMap((_, i) =>
          [hex, ...NOTATIONS].map((_write, k) => `c${i}-${k}:#ffffff:1`),
        );
        const found = checksOf(root(tokens), [...LITERAL, ...pairs(named)]);
        const size = NOTATIONS.length + 1;
        for (const [i, rgb] of list.entries())
          for (const check of found.slice(i * size, i * size + size))
            expect([check.text, check.textColour]).toEqual([check.text, hex(rgb)]);
      }),
      { numRuns: 15 },
    );
  });

  const sheet = (a: Rgb, b: Rgb, c: Rgb, d: Rgb): string[] => [
    `--foreground: ${hex(a)}`,
    `--background: ${hex(b)}`,
    `--card: ${hex(c)}`,
    `--card-foreground: var(--ink, ${hex(d)})`,
  ];

  test("K3: comments, strings, line breaks and case do not matter", async () => {
    const noise = fc.constantFrom(
      "/* --foreground: #fff; } .dark { --background: red } */",
      '--label: "; --background: red; }";',
      "/* { */\n\n",
      "--icon: url(data:x;--card:#fff);",
      "\n\t/* ' */",
    );
    await fc.assert(
      fc.property(colour, colour, colour, colour, fc.array(noise, { maxLength: 6 }), (...input) => {
        const [a, b, c, d, extra] = input;
        const plain = sheet(a, b, c, d);
        const noisy = plain
          .map(
            (text, i) =>
              `${extra[i] ?? ""}${text.replace(": ", " :\n /* x */ ").replace("var(", "VAR( ")};`,
          )
          .join(extra[5] ?? "");
        const css = `@charset "utf-8";\n:root /* .dark */ {${noisy}}`;
        expect(seen(checksOf(css))).toEqual(seen(checksOf(root(plain))));
      }),
      { numRuns: 20 },
    );
  });

  test("K4: a stylesheet without a pair never passes", async () => {
    const part = fc.constantFrom(
      "",
      ":root { --foreground: #000 }",
      ":root { --radius: 1rem; --shadow: 0 0 1px red }",
      ".a { color: red; background: white }",
      "/* :root { --foreground: #000; --background: #fff } */",
      ".dark { --border: #000 }",
      '@import "somewhere";',
      "@keyframes x { to { --background: #fff } }",
      "@media (prefers-color-scheme: dark) { :root { --ring: #fff } }",
    );
    await fc.assert(
      fc.property(fc.array(part, { maxLength: 5 }), (parts) => {
        const { code, err } = run(parts.join("\n"));
        expect(code).toBe(2);
        expect(err).not.toBe("");
      }),
      { numRuns: 25 },
    );
  });

  test("K5: every way to write a theme gives the same ratios", async () => {
    await fc.assert(
      fc.property(fc.array(colour, { minLength: 8, maxLength: 8 }), (list) => {
        const [a = [0, 0, 0], b = [1, 1, 1], c = a, d = b, e = b, f = a, g = d, h = c] = list;
        const day = sheet(a, b, c, d);
        const night = sheet(e, f, g, h);
        const both = day.map((text, i) => {
          const [name = "", ...rest] = text.split(": ");
          const other = night[i]?.split(": ")[1] ?? "";
          return `${name}: light-dark(${rest.join(": ")}, ${other})`;
        });
        const scheme = "color-scheme: light dark";
        const forms: (string | Files)[] = [
          `${root(day)} .dark { ${night.join(";")} }`,
          `${root(day)} :root.dark { ${night.join(";")} }`,
          `${root(day)} [data-theme="dark"] { ${night.join(";")} }`,
          `${root(day)} html[data-mode='dark'] { ${night.join(";")} }`,
          `${root(day)} @media (prefers-color-scheme: dark) { ${root(night)} }`,
          `${root(day)} @media screen and (prefers-color-scheme:dark) { :root:not(.light) { ${night.join(";")} } }`,
          `:root { ${day.join(";")}; &.dark { ${night.join(";")} } }`,
          `:root { ${day.join(";")}; @media (prefers-color-scheme: dark) { ${night.join(";")} } }`,
          `@layer a, b; @layer b { .dark { ${night.join(";")} } } @layer a { ${root(day)} }`,
          root([...both, scheme]),
          `${root(both)} :root.dark { color-scheme: dark } :root.light { color-scheme: light }`,
          root(both),
          {
            "main.css": '@import "./day.css";\n@import "./night.css";',
            "day.css": root(day),
            "night.css": `.dark{${night.join(";")}}`,
          },
        ];
        const [first, ...others] = forms.map((form) => seen(checksOf(form)));
        const same = seen(checksOf(root(day)));
        // Two equal themes are one.
        expect(first).toEqual(
          first?.length === same.length ? same : [...same, ...seen(checksOf(root(night)))],
        );
        for (const other of others) expect(other).toEqual(first ?? []);
      }),
      { numRuns: 6 },
    );
  }, 60_000);

  test("K6: the order of declarations of different tokens does not matter", async () => {
    await fc.assert(
      fc.property(
        fc.tuple(colour, colour, colour, colour).chain((four) => {
          const all = [...sheet(...four), "--ink: var(--foreground)", "--gap: 1rem"];
          return fc.tuple(fc.constant(all), fc.shuffledSubarray(all, { minLength: all.length }));
        }),
        ([all, shuffled]) => {
          const sorted = (css: string): string[] => seen(checksOf(css)).toSorted();
          expect(sorted(root(shuffled))).toEqual(sorted(root(all)));
        },
      ),
      { numRuns: 15 },
    );
  });

  test("K7: the exit code follows the ratio, which is not rounded", async () => {
    await fc.assert(
      fc.property(
        colour,
        colour,
        fc.double({ min: -0.002, max: 0.002, noNaN: true }),
        (a, b, step) => {
          const ratio = wcag(a, b);
          const min = Math.min(21, Math.max(1, ratio + (Math.abs(step) < 1e-6 ? 1e-3 : step)));
          const { code, out } = run(
            root([`--a: ${hex(a)}`, `--b: ${hex(b)}`]),
            pairs([`a:b:${min}`]),
          );
          expect(code).toBe(ratio < min ? 1 : 0);
          expect(out.startsWith("FAIL")).toBe(ratio < min);
          const printed = /(?:FAIL {2}light: |lowest )(\d+\.\d\d)/.exec(out)?.[1];
          expect(Number(printed)).toBeLessThanOrEqual(ratio + 1e-9);
          expect(Number(printed)).toBeGreaterThan(ratio - 0.0100001);
        },
      ),
      { numRuns: 25 },
    );
  });

  test("K8: a translucent colour counts as it is seen", async () => {
    const alpha = fc.integer({ min: 0, max: 100 });
    await fc.assert(
      fc.property(colour, colour, colour, alpha, alpha, (text, surface, page, one, two) => {
        const over = (top: Rgb, below: Rgb, percent: number): Rgb => {
          const mix = (i: 0 | 1 | 2): number =>
            Math.round((top[i] * percent) / 100 + below[i] * (1 - percent / 100));
          return [mix(0), mix(1), mix(2)];
        };
        const css = root([
          `--a: rgb(${text.join(" ")} / ${one}%)`,
          `--b: color-mix(in srgb, ${hex(surface)} ${two}%, transparent)`,
          `--background: ${hex(page)}`,
        ]);
        const [found, named] = checksOf(css, [
          ...LITERAL,
          ...pairs(["a:b:1", "a:b over background:1"]),
        ]);
        const back = over(surface, page, two);
        expect(found?.ratio).toBeCloseTo(wcag(over(text, back, one), back), 0);
        expect(named?.ratio).toBe(found?.ratio ?? null);
      }),
      { numRuns: 20 },
    );
  });
});

describe("the cascade", () => {
  /** The colour of --x in each theme. */
  const cases: readonly (readonly [string, string, Readonly<Record<string, string>>])[] = [
    ["the last one wins", ":root{--x:#111111;--x:#222222}", { light: "#222222" }],
    [
      "specificity",
      ":root.dark{--x:#111111}.dark{--x:#222222}:root{--x:#333333}",
      { light: "#333333", dark: "#111111" },
    ],
    [
      ":where() weighs nothing",
      ".dark{--x:#111111}:where(:root.dark){--x:#222222}:root{--x:#333333}:where(.dark){--x:#444444}",
      { light: "#333333" },
    ],
    [
      "layers in their order",
      "@layer b,a;@layer a{:root{--x:#111111}}@layer b{html:root{--x:#222222}}",
      { light: "#111111" },
    ],
    [
      "no layer wins over a layer",
      ":root{--x:#111111}@layer a{html:root{--x:#222222}}",
      { light: "#111111" },
    ],
    [
      "!important turns the layers round",
      "@layer a{:root{--x:#111111!important}}@layer b{:root{--x:#222222!important}}:root{--x:#333333!important}",
      { light: "#111111" },
    ],
    [
      "!important wins in its own layer",
      ":root{--x:#111111!important}:root{--x:#222222}",
      { light: "#111111" },
    ],
    [
      "a layer inside a layer comes first",
      "@layer a{:root{--x:#111111}@layer b{:root{--x:#222222}}}",
      { light: "#111111" },
    ],
    [
      "a fallback for a missing name",
      ":root{--x:var(--no,var(--no2,#111111))}",
      { light: "#111111" },
    ],
    [
      "no fallback for a name that has a value",
      ":root{--y:#111111;--x:var(--y,#222222)}",
      { light: "#111111" },
    ],
    [
      "a cycle has no value, a fallback outside it counts",
      ":root{--a:var(--b,#111111);--b:var(--a,#222222);--x:var(--a,#333333)}",
      { light: "#333333" },
    ],
    [
      "a cycle behind a value that cannot be read is still a cycle",
      ":root{--a:var(--no) var(--b);--b:var(--a,#222222);--x:var(--b,#333333)}",
      { light: "#333333" },
    ],
    ["initial leaves nothing", ":root{--a:initial;--x:var(--a,#333333)}", { light: "#333333" }],
    [
      "var() inside a function",
      ":root{--h:264;--l:0.55;--x:oklch(var(--l) 0.2 var(--h))}",
      { light: "#3266e4" },
    ],
    [
      "body inherits what is computed on html",
      ":root{--a:#111111;--x:var(--a)}body.dark{--a:#222222}",
      { light: "#111111" },
    ],
    [
      "body overrides html",
      ":root{--x:#111111}.dark body{--x:#222222}",
      { light: "#111111", dark: "#222222" },
    ],
    [
      "a component is not the page",
      ":root{--x:#111111}.card,.dark .card{--x:#222222}",
      { light: "#111111" },
    ],
    [
      "print is not the screen",
      ":root{--x:#111111}@media print{:root{--x:#222222}}",
      { light: "#111111" },
    ],
    [
      "@supports holds",
      ":root{--x:#111111}@supports (color:oklch(0 0 0)){:root{--x:#222222}}@supports not (color:oklch(0 0 0)){:root{--x:#333333}}",
      { light: "#222222" },
    ],
    [
      "a registered name has a first value",
      '@property --x{syntax:"<color>";inherits:true;initial-value:#111111}.dark{--x:#222222}',
      { light: "#111111", dark: "#222222" },
    ],
    [
      "dark by itself, light by a class",
      ":root{--x:#111111}.light{--x:#222222}",
      { dark: "#111111", light: "#222222" },
    ],
    [
      "another colour theme, alone and with dark",
      ':root{--x:#111111}.dark{--x:#222222}[data-theme="sea"]{--x:#333333}.dark[data-theme="sea"]{--x:#444444}',
      {
        light: "#111111",
        dark: "#222222",
        '[data-theme="sea"]': "#333333",
        '.dark[data-theme="sea"]': "#444444",
      },
    ],
    [
      "more contrast",
      ":root{--x:#111111}@media (prefers-contrast:more){:root{--x:#222222}}",
      { light: "#111111", "light, more contrast": "#222222" },
    ],
    [
      "a class that sets no color-scheme does not turn light-dark()",
      ":root{color-scheme:light dark;--x:light-dark(#111111,#222222)}.dark{--y:#fff}",
      { light: "#111111", dark: "#222222" },
    ],
    [
      "color-scheme through var()",
      ":root{--s:dark;color-scheme:var(--s);--x:#111111}",
      { dark: "#111111" },
    ],
  ];
  test.each(cases)("%s", (_, css, themes) => {
    const checks = checksOf(css, [...LITERAL, "--pair", "x:#ffffff:1"]);
    expect(Object.fromEntries(checks.map((check) => [check.theme, check.textColour]))).toEqual(
      themes,
    );
  });
});

describe("colours", () => {
  // Each value was read back from the pixels of a page in Chromium 161, on white.
  const painted: readonly (readonly [string, string])[] = [
    ["rebeccapurple", "#663399"],
    ["#f0c8", "#ff77e4"],
    ["hwb(20 80% 60%)", "#929292"],
    ["hwb(20 120% 10%)", "#ebebeb"],
    ["hsl(20 130% 50%)", "#ff4800"],
    ["hsl(20, 120%, 50%)", "#ff5500"],
    ["hsl(20, calc(100% + 20%), 50%)", "#ff5500"],
    ["oklch(0.7 0.4 30)", "#ff0000"],
    ["oklch(0.741 0.314 none / 89%)", "#ff1cad"],
    ["color(display-p3 0 1 0)", "#00ff00"],
    ["lab(50 none 20)", "#807655"],
    ["color-mix(in oklch, red, blue)", "#ba00c2"],
    ["color-mix(in oklch longer hue, red, blue)", "#009300"],
    ["color-mix(in oklch, white, blue 30%)", "#aac9ff"],
    ["color-mix(in hsl, white, blue)", "#9f9fdf"],
    ["color-mix(in srgb, red 20%, blue 20%)", "#cc99cc"],
    ["oklch(from red calc(l - 0.2) c h)", "#b40000"],
    ["contrast-color(#767676)", "#000000"],
    ["contrast-color(#757575)", "#ffffff"],
  ];
  test.each(painted)("%s is painted as %s", (text, expected) => {
    const args = [...LITERAL, "--pair", "x:#ffffff:1", "--pair", `var(--no, ${text}):#ffffff:1`];
    const checks = checksOf(root([`--x: ${text}`]), args);
    expect(checks.map((check) => check.textColour)).toEqual([expected, expected]);
  });

  const refused = [
    "canvastext",
    "currentcolor",
    "1rem",
    "rgb(1 2)",
    "rgb(1, 2, 3 4)",
    "hsl(20, 50, 50)",
    "oklch(0.5 0.1 calc(180 + 20deg))",
    "color(rec2020 1 0 0)",
    "color-mix(in oklch, red, blue, green)",
    "light-dark(red, 1px)",
    "--alpha(red / 10%)",
    "red blue",
    "var(--nothing)",
    "revert-layer",
  ];
  test.each(refused)("%s is not evaluated, and that is no success", (text) => {
    const css = root([`--foreground: ${text}`, "--background: #fff"]);
    const { code, out } = run(css);
    expect(code).toBe(2);
    expect(out).toContain("NOT EVALUATED");
  });
});

describe("exit codes", () => {
  const good = ":root{--foreground:#000;--background:#fff}";
  const cases: readonly (readonly [string, string | Files, readonly string[], number, RegExp])[] = [
    ["every pair passes", good, [], 0, /1 pairs, 0 below/],
    [
      "4.499 is not 4.5",
      ":root{--foreground:#6c7b67;--background:#fff}",
      ["--pair", "foreground:background:4.5"],
      1,
      /FAIL {2}light: 4\.49, needs 4\.5/,
    ],
    [
      "a failure in the dark theme only",
      `${good}[data-theme=dark]{--background:#111}`,
      [],
      1,
      /FAIL {2}dark/,
    ],
    ["stock control borders", `${good}:root{--input:oklch(0.922 0 0)}`, [], 1, /needs 3: --input/],
    [
      "a skipped pair is named",
      `${good}:root{--input:#eee}`,
      ["--skip-pair", "input:background"],
      0,
      /skipped:\n {2}--input over --background/,
    ],
    [
      "a pair that is no default cannot be skipped",
      good,
      ["--skip-pair", "background:foreground"],
      2,
      /is no default pair/,
    ],
    [
      "a named pair with an unknown token",
      good,
      ["--pair", "foreground:crad"],
      2,
      /no file defines --crad/,
    ],
    [
      "a named pair that is missing in one theme",
      `${good}.dark{--card:#fff}`,
      ["--pair", "foreground:card"],
      2,
      /NOT EVALUATED {2}light: .*--card is not defined/,
    ],
    [
      "a default pair without a value",
      `${good}:root{--card:var(--x);--card-foreground:#000}`,
      [],
      2,
      /--x is not defined/,
    ],
    [
      "a dark theme that cannot be read",
      `${good}@variant dark{:root{--background:#000}}`,
      [],
      2,
      /NOT READ/,
    ],
    [
      "a dark theme on an element of the page",
      `${good}.app .dark{--background:#000}`,
      [],
      2,
      /NOT READ/,
    ],
    [
      "a dark theme behind a selector that is not known",
      `${good}:root:has(#dark:checked){--background:#000}`,
      [],
      2,
      /NOT READ/,
    ],
    [
      "with a failure and an unread theme the failure wins",
      ":root{--foreground:#ccc;--background:#fff}@variant dark{:root{--background:#000}}",
      [],
      1,
      /not complete/,
    ],
    [
      "a component is listed, not lost",
      `${good}.card{--background:#000}`,
      [],
      0,
      /not checked:\n {2}\.card sets --background/,
    ],
    [
      "a wide gamut override is listed",
      `${good}@media (color-gamut:p3){:root{--foreground:red}}`,
      [],
      0,
      /not checked:\n {2}@media/,
    ],
    [
      "a theme with a name of its own is listed",
      `${good}.night{--background:#111}`,
      [],
      0,
      /not checked:\n {2}\.night/,
    ],
    [
      "and checked when it is named",
      `${good}.night{--background:#111}`,
      ["--theme", ".night"],
      1,
      /FAIL {2}\.night/,
    ],
    ["a theme selector that no rule has", good, ["--theme", ".night"], 2, /no rule with a token/],
    [
      "a token outside sRGB is listed",
      ":root{--foreground:oklch(0.4 0.4 264);--background:#fff}",
      [],
      0,
      /outside sRGB, checked as clipped:\n {2}--foreground/,
    ],
    [
      "a translucent page is not known",
      ":root{--foreground:#000;--background:#fff8}",
      [],
      2,
      /translucent/,
    ],
    [
      "the side of light-dark() that no file turns on",
      ":root{--foreground:light-dark(#000,#222);--background:light-dark(#fff,#111)}",
      [],
      1,
      /FAIL {2}dark: .*[\s\S]*assumed:/,
    ],
    [
      "the channels of an older theme",
      ":root{--foreground:0 0% 40%;--background:0 0% 100%}",
      [],
      0,
      /lowest 5\.74/,
    ],
    [
      "the names of a build",
      ":root{--color-foreground:#000;--color-background:#fff}",
      [],
      0,
      /1 pairs/,
    ],
    [
      "a build that repeats the names counts them once",
      `${good}@theme inline{--color-foreground:var(--foreground);--color-background:var(--background)}`,
      [],
      0,
      /1 pairs/,
    ],
    [
      "a build whose names have other colours has both pairs",
      `${good}:root{--color-foreground:#fff;--color-background:#fff}`,
      [],
      1,
      /^FAIL {2}light: 1\.00, needs 4\.5: --color-foreground .*\n\nlight .*: 2 pairs, 1 below/,
    ],
    [
      "a build whose names have other colours in one theme",
      `${good}@theme{--color-foreground:var(--foreground);--color-background:var(--background)}.dark{--foreground:#fff;--background:#000;--color-foreground:#111}`,
      [],
      1,
      /^FAIL {2}dark: .*--color-foreground .*\n\nlight .*: 1 pairs, 0 below.*\ndark .*: 2 pairs, 1 below/,
    ],
    [
      "a skipped pair is skipped under both names",
      `${good}:root{--color-background:#fff;--input:#eee;--color-input:#eeeeee}`,
      ["--skip-pair", "input:background"],
      0,
      /^light .*: 1 pairs/,
    ],
    [
      "a named minimum holds for both names",
      ":root{--foreground:#777;--background:#fff;--color-foreground:#777;--color-background:#fff}",
      ["--pair", "foreground:background:4"],
      0,
      /^light .*: 1 pairs/,
    ],
    [
      "a translucent surface lies on the page of its own kind of name",
      `${good}:root{--card:#fff;--card-foreground:#000;--color-background:#000;--color-card:#fff0;--color-card-foreground:#000}`,
      [],
      1,
      /^FAIL {2}light: 1\.00, needs 4\.5: --color-card-foreground #000000 on --color-card #000000/,
    ],
    [
      "the names of a build make no theme of a page without tokens",
      "@theme inline{--color-foreground:var(--foreground);--color-background:var(--background)}.theme-a{--foreground:#000;--background:#fff}",
      ["--pair", "foreground:background:5"],
      0,
      /^\.theme-a [^\n]*: 1 pairs, 0 below[^\n]*\n$/,
    ],
    [
      "a token outside sRGB is listed once for both names",
      ":root{--foreground:oklch(0.4 0.4 264);--background:#fff;--color-foreground:var(--foreground);--color-background:#fff}",
      [],
      0,
      /clipped:\n {2}--foreground in light\n$/,
    ],
    [
      "a named pair with a fallback, in the theme without the token",
      ":root{--other:#000}.dark{--ink:#000}",
      ["--only-pairs", "--pair", "var(--ink, #fff):#fff"],
      1,
      /^FAIL {2}light: 1\.00.*\n\nlight .*: 1 pairs, 1 below.*\ndark .*: 1 pairs, 0 below/,
    ],
    [
      "a named pair without a fallback, in a page that nobody sees",
      ".dark{--foreground:#fff;--background:#000}.theme-a{--foreground:#000;--background:#fff}",
      [
        "--only-pairs",
        "--pair",
        "foreground:background",
        "--pair",
        "var(--foreground, #000):#fff0 over #000",
      ],
      1,
      /^FAIL {2}(?![^]*NOT EVALUATED)[^]*\nlight .*: 1 pairs, 1 below/,
    ],
    ["an open brace", ":root{--foreground:#000;--background:#fff", [], 2, /unbalanced/],
    [
      "an import with a layer and a query",
      {
        "main.css": `@import "./night.css" layer(x) (prefers-color-scheme: dark); @layer y { ${good} }`,
        "night.css": ":root{--foreground:#999!important}",
      },
      [],
      1,
      /^FAIL {2}dark: 2\.84.*\n\nlight/,
    ],
    ["no token at all", "a{color:red}", [], 2, /no pair to check/],
    ["an import that is not there", '@import "./no.css";', [], 2, /no such file/],
    ["another kind of file", { "tokens.scss": good }, [], 2, /not a \.css file/],
    ["a minimum that is no ratio", good, ["--pair", "foreground:background:0"], 2, /from 1 to 21/],
    ["only the named pairs, and none named", good, ["--only-pairs"], 2, /needs at least one/],
    ["an unknown option", good, ["--fix"], 2, /unknown option/],
    ["the help", good, ["--help"], 0, /^Usage/],
  ];
  test.each(cases)("%s", (_, input, args, code, output) => {
    const result = run(input, args);
    expect(`${result.out}${result.err}`).toMatch(output);
    expect(result.code).toBe(code);
  });

  test("no file, a folder and a missing file are input errors", () => {
    for (const args of [[], [scratch], ["no-such-file.css"]])
      expect(spawnSync("bun", [SCRIPT, ...args]).status).toBe(2);
  });

  test("the token template passes in both themes", () => {
    const result = spawnSync("bun", [SCRIPT, join(SKILL, "templates/css/tokens.css")], {
      encoding: "utf8",
    });
    expect(result.stdout).toMatch(/^light .*\d\d pairs, 0 below.*\ndark .*\d\d pairs, 0 below/);
    expect(result.status).toBe(0);
  });
});
