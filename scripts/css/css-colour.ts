/**
 * Colours and themes for the scripts that judge a palette. It is a module,
 * not a tool: the scripts import it, an agent never runs it.
 *
 * Three parts:
 *   colours   `readColour` turns the text of a CSS colour into numbers, or
 *             says why it cannot. `parseColour` is the same with null.
 *   contrast  `contrast` and `paint` work on the colour that an sRGB screen
 *             with 8 bits per channel shows, which is how WCAG defines the
 *             ratio. `distance` compares two colours as the eye sees them.
 *   themes    `readSource` and `readThemes` resolve the custom properties
 *             of stylesheets for every theme the page can have.
 *
 * Colours it reads: hex, the named colours, rgb(), hsl(), hwb(), lab(),
 * lch(), oklab(), oklch(), color() in srgb, srgb-linear, display-p3 and xyz,
 * `none`, alpha, calc() with min(), max() and clamp(), color-mix() of two
 * colours in each of these spaces with every hue method, relative colours
 * (`oklch(from ...)`), light-dark() and contrast-color(). Everything else is
 * a reason, never a guess: system colours, currentcolor, the other spaces of
 * color(), the functions of a build tool.
 *
 * How themes are found. The page is two elements, html and body, and a
 * theme is what a page can have on them: a class or an attribute that a
 * selector for the whole page names (`.dark`, `:root[data-theme="x"]`,
 * `body.night`), the colour scheme of the device, and more contrast where a
 * query asks for it. A class or an attribute without `:root`, `html` or
 * `body` counts when its text has `dark`, `light`, `theme`, `scheme` or
 * `mode`; any other one is a component, or is named in `extra`. The cascade
 * is computed for each state: layers in their order, !important,
 * specificity, order, inheritance from html to body, var() with fallbacks
 * and cycles, and light-dark() by the colour scheme in use. States with the
 * same colours are one theme.
 *
 * What it assumes: @supports holds, unless it is a `not`; the screen is
 * sRGB; the reader asks for no reduced motion, transparency or forced
 * colours; every cascade layer is named first where its name first stands,
 * also inside a query that does not hold. What it cannot decide is reported
 * and never dropped: `unread` has the rules of a theme that could not be
 * applied, `notChecked` every other rule that sets a wanted token and
 * applied in no theme.
 *
 * Laws the scripts rely on: tests/contrast-check.test.ts.
 */

import { statSync } from "node:fs";
import { dirname, join } from "node:path";

import { InputError, parse, readText, splitTop, type Block } from "./css-source.ts";

// ---------------------------------------------------------------- colours

type Space =
  | "srgb"
  | "srgb-linear"
  | "display-p3"
  | "xyz-d65"
  | "xyz-d50"
  | "lab"
  | "lch"
  | "oklab"
  | "oklch"
  | "hsl"
  | "hwb";
type Triple = readonly [number, number, number];
/** null is the keyword `none`. */
type Channel = number | null;
type Channels = readonly [Channel, Channel, Channel];

export type Scheme = "light" | "dark";

interface Raw {
  readonly space: Space;
  readonly channels: Channels;
  readonly alpha: Channel;
}

export interface Colour extends Raw {
  /** Red, green and blue in sRGB, 0 to 1; outside that range when the colour is outside sRGB. */
  readonly srgb: Triple;
  readonly inSrgb: boolean;
  /** Alpha as a number: 1 is opaque. */
  readonly opacity: number;
  /** What an sRGB screen shows, `#rrggbb`, with two more digits when it is translucent. */
  readonly hex: string;
}

export type Reading =
  | { readonly colour: Colour; readonly reason: null }
  | { readonly colour: null; readonly reason: string };

class Unreadable extends Error {
  /** True when a browser knows the value and this module does not. */
  readonly unknown: boolean;
  constructor(reason: string, unknown = false) {
    super(reason);
    this.unknown = unknown;
  }
}
const fail = (reason: string): never => {
  throw new Unreadable(reason);
};

const map = <A, B>(
  [a, b, c]: readonly [A, A, A],
  change: (value: A, index: number) => B,
): readonly [B, B, B] => [change(a, 0), change(b, 1), change(c, 2)];

type Matrix = readonly [Triple, Triple, Triple];
const multiply = (matrix: Matrix, [x, y, z]: Triple): Triple =>
  map(matrix, ([a, b, c]) => a * x + b * y + c * z);

function invert([[a, b, c], [d, e, f], [g, h, i]]: Matrix): Matrix {
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  return [
    [(e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det],
    [(f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det],
    [(d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det],
  ];
}

// The matrices of CSS Color 4.
const SRGB_TO_XYZ: Matrix = [
  [506752 / 1228815, 87881 / 245763, 12673 / 70218],
  [87098 / 409605, 175762 / 245763, 12673 / 175545],
  [7918 / 409605, 87881 / 737289, 1001167 / 1053270],
];
const P3_TO_XYZ: Matrix = [
  [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
  [35783 / 156275, 247089 / 357200, 198249 / 2500400],
  [0, 32229 / 714400, 5220557 / 5000800],
];
const D65_TO_D50: Matrix = [
  [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
  [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
  [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371],
];
const XYZ_TO_LMS: Matrix = [
  [0.819022437996703, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309],
];
const LMS_TO_OKLAB: Matrix = [
  [0.210454268309314, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.4285922420485799, 0.450593709617411],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774],
];
const XYZ_TO_SRGB = invert(SRGB_TO_XYZ);
const XYZ_TO_P3 = invert(P3_TO_XYZ);
const D50_TO_D65 = invert(D65_TO_D50);
const LMS_TO_XYZ = invert(XYZ_TO_LMS);
const OKLAB_TO_LMS = invert(LMS_TO_OKLAB);
const D50_WHITE: Triple = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

/** The transfer curve of sRGB and Display P3, mirrored for negative values. */
const toLinear = (value: number): number => {
  const size = Math.abs(value);
  return size <= 0.04045 ? value / 12.92 : Math.sign(value) * ((size + 0.055) / 1.055) ** 2.4;
};
const toGamma = (value: number): number => {
  const size = Math.abs(value);
  return size <= 0.0031308 ? value * 12.92 : Math.sign(value) * (1.055 * size ** (1 / 2.4) - 0.055);
};

const LAB_KAPPA = 24389 / 27;
const LAB_EPSILON = 216 / 24389;
const labCurve = (value: number): number =>
  value > LAB_EPSILON ? Math.cbrt(value) : (LAB_KAPPA * value + 16) / 116;
const labCurveBack = (value: number): number =>
  value ** 3 > LAB_EPSILON ? value ** 3 : (116 * value - 16) / LAB_KAPPA;

const degrees = (hue: number): number => ((hue % 360) + 360) % 360;
const toPolar = ([light, a, b]: Triple): Triple => [
  light,
  Math.hypot(a, b),
  degrees((Math.atan2(b, a) * 180) / Math.PI),
];
const fromPolar = ([light, chroma, hue]: Triple): Triple => [
  light,
  chroma * Math.cos((hue * Math.PI) / 180),
  chroma * Math.sin((hue * Math.PI) / 180),
];

const hslToSrgb = ([hue, saturation, lightness]: Triple): Triple => {
  const s = saturation / 100;
  const l = lightness / 100;
  const at = (n: number): number => {
    const k = (n + degrees(hue) / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [at(0), at(8), at(4)];
};
const hueOf = ([r, g, b]: Triple): number => {
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  if (range === 0) return 0;
  if (max === r) return degrees(60 * ((g - b) / range));
  return max === g ? 60 * ((b - r) / range + 2) : 60 * ((r - g) / range + 4);
};
const srgbToHsl = (rgb: Triple): Triple => {
  const max = Math.max(...rgb);
  const min = Math.min(...rgb);
  const light = (max + min) / 2;
  const room = Math.min(light, 1 - light);
  const saturation = max === min || room === 0 ? 0 : (max - light) / room;
  const hue = hueOf(rgb);
  // A colour far outside sRGB has a negative saturation: the same colour, seen from the other side.
  return saturation < 0
    ? [degrees(hue + 180), -saturation * 100, light * 100]
    : [hue, saturation * 100, light * 100];
};
const hwbToSrgb = ([hue, white, black]: Triple): Triple => {
  const w = white / 100;
  const b = black / 100;
  if (w + b >= 1) return [w / (w + b), w / (w + b), w / (w + b)];
  return map(hslToSrgb([hue, 100, 50]), (value) => value * (1 - w - b) + w);
};

const srgbToHwb = (rgb: Triple): Triple => [
  hueOf(rgb),
  Math.min(...rgb) * 100,
  (1 - Math.max(...rgb)) * 100,
];

const labToXyz = ([light, a, b]: Triple): Triple => {
  const y = (light + 16) / 116;
  const [wx, wy, wz] = D50_WHITE;
  const [cx, cy, cz] = map([y + a / 500, y, y - b / 200], labCurveBack);
  return multiply(D50_TO_D65, [cx * wx, cy * wy, cz * wz]);
};
const xyzToLab = (xyz: Triple): Triple => {
  const [wx, wy, wz] = D50_WHITE;
  const [x, y, z] = multiply(D65_TO_D50, xyz);
  const [fx, fy, fz] = map([x / wx, y / wy, z / wz], labCurve);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
};
const oklabToXyz = (lab: Triple): Triple =>
  multiply(
    LMS_TO_XYZ,
    map(multiply(OKLAB_TO_LMS, lab), (part) => part ** 3),
  );
const xyzToOklab = (xyz: Triple): Triple =>
  multiply(
    LMS_TO_OKLAB,
    map(multiply(XYZ_TO_LMS, xyz), (value) => Math.cbrt(value)),
  );
const srgbToXyz = (rgb: Triple): Triple => multiply(SRGB_TO_XYZ, map(rgb, toLinear));
const xyzToSrgb = (xyz: Triple): Triple => map(multiply(XYZ_TO_SRGB, xyz), toGamma);

type Way = (value: Triple) => Triple;
/** Every space to XYZ with the white of D65, and back. */
const WAYS: Readonly<Record<Space, readonly [Way, Way]>> = {
  srgb: [srgbToXyz, xyzToSrgb],
  "srgb-linear": [(rgb) => multiply(SRGB_TO_XYZ, rgb), (xyz) => multiply(XYZ_TO_SRGB, xyz)],
  "display-p3": [
    (rgb) => multiply(P3_TO_XYZ, map(rgb, toLinear)),
    (xyz) => map(multiply(XYZ_TO_P3, xyz), toGamma),
  ],
  "xyz-d65": [(xyz) => xyz, (xyz) => xyz],
  "xyz-d50": [(xyz) => multiply(D50_TO_D65, xyz), (xyz) => multiply(D65_TO_D50, xyz)],
  lab: [labToXyz, xyzToLab],
  lch: [(lch) => labToXyz(fromPolar(lch)), (xyz) => toPolar(xyzToLab(xyz))],
  oklab: [oklabToXyz, xyzToOklab],
  oklch: [(lch) => oklabToXyz(fromPolar(lch)), (xyz) => toPolar(xyzToOklab(xyz))],
  hsl: [(hsl) => srgbToXyz(hslToSrgb(hsl)), (xyz) => srgbToHsl(xyzToSrgb(xyz))],
  hwb: [(hwb) => srgbToXyz(hwbToSrgb(hwb)), (xyz) => srgbToHwb(xyzToSrgb(xyz))],
};

const SRGB_BASED: ReadonlySet<Space> = new Set(["srgb", "hsl", "hwb"]);
/** srgb, hsl and hwb are one space in other coordinates: no way through XYZ, so nothing is lost. */
function convert(from: Space, to: Space, value: Triple): Triple {
  if (from === to) return value;
  if (!SRGB_BASED.has(from) || !SRGB_BASED.has(to)) return WAYS[to][1](WAYS[from][0](value));
  const rgb = from === "srgb" ? value : from === "hsl" ? hslToSrgb(value) : hwbToSrgb(value);
  if (to === "srgb") return rgb;
  return to === "hsl" ? srgbToHsl(rgb) : srgbToHwb(rgb);
}

/** What each channel stands for: a `none` is carried to the channel of the same meaning. */
const MEANING: Readonly<Record<Space, readonly [string, string, string]>> = {
  srgb: ["red", "green", "blue"],
  "srgb-linear": ["red", "green", "blue"],
  "display-p3": ["red", "green", "blue"],
  "xyz-d65": ["red", "green", "blue"],
  "xyz-d50": ["red", "green", "blue"],
  lab: ["light", "a", "b"],
  oklab: ["light", "a", "b"],
  lch: ["light", "colourful", "hue"],
  oklch: ["light", "colourful", "hue"],
  hsl: ["hue", "colourful", "light"],
  hwb: ["hue", "white", "black"],
};

const zeroed = (channels: Channels): Triple => map(channels, (value) => value ?? 0);

/** The channels in another space, with `none` where the source has it or where a grey has no hue. */
function inSpace(raw: Raw, space: Space): Channels {
  if (raw.space === space) return raw.channels;
  const value = convert(raw.space, space, zeroed(raw.channels));
  const missing = new Set(
    raw.channels.flatMap((held, index) => (held === null ? [MEANING[raw.space][index] ?? ""] : [])),
  );
  const [first, second, third] = value;
  const grey =
    space === "hwb"
      ? second + third >= 100 - 1e-4
      : space === "hsl"
        ? second < 1e-4
        : space === "lch"
          ? second < 0.02
          : space === "oklch" && second < 1e-4;
  if (grey) missing.add("hue");
  return map([first, second, third], (held, index) =>
    missing.has(MEANING[space][index] ?? "") ? null : held,
  );
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(high, Math.max(low, value));
const byte = (value: number): number => Math.round(clamp(value, 0, 1) * 255);
const onScreen = (value: number): number => byte(value) / 255;
const twoDigits = (value: number): string => value.toString(16).padStart(2, "0");
const hexOf = (rgb: Triple): string => `#${rgb.map((value) => twoDigits(byte(value))).join("")}`;

function finish(raw: Raw): Colour {
  const srgb = convert(raw.space, "srgb", zeroed(raw.channels));
  const opacity = raw.alpha ?? 0;
  if (![...srgb, opacity].every(Number.isFinite)) fail("a channel is no finite number");
  return {
    ...raw,
    srgb,
    opacity,
    inSrgb: srgb.every((value) => value > -0.0005 && value < 1.0005),
    hex: hexOf(srgb) + (opacity < 1 ? twoDigits(byte(opacity)) : ""),
  };
}

// The colour an 8-bit value of the old notations stands for.
const legacy = (rgb: Triple, alpha: Channel): Raw => ({
  space: "srgb",
  channels: map(rgb, onScreen),
  alpha,
});

interface Amount {
  readonly value: number;
  readonly unit: "" | "%" | "deg";
}
type Words = Readonly<Record<string, Channel>>;
const TURN: Readonly<Record<string, number>> = {
  deg: 1,
  grad: 0.9,
  rad: 180 / Math.PI,
  turn: 360,
};
const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/;

/** The parts between top-level separators; an empty part is an error, not skipped. */
function pieces(text: string, separator: RegExp, count: string): string[] {
  const marks = splitTop(` ${text.replaceAll(/\s+/g, " ")} `, separator);
  if (new RegExp(`(?:^|${separator.source})\\s*(?:${separator.source}|$)`).test(text.trim()))
    fail(`\`${text}\` has an empty part, expected ${count}`);
  return marks;
}

/** The name and the arguments when the whole text is one function. */
function functionOf(text: string): { name: string; args: string } | null {
  const match = /^(-{0,2}[a-z][\w-]*)\(/.exec(text);
  if (match === null) return null;
  let depth = 0;
  for (let at = match[0].length - 1; at < text.length; at += 1) {
    if (text[at] === "(") depth += 1;
    else if (text[at] === ")") depth -= 1;
    if (depth === 0)
      return at === text.length - 1
        ? { name: match[1] ?? "", args: text.slice(match[0].length, -1).trim() }
        : null;
  }
  return null;
}

/** Numbers, percentages and angles, calc() and its simple relatives. */
function amount(text: string, words: Words): Amount {
  const number = NUMBER.exec(text);
  if (number !== null) {
    const value = Number(number[1]);
    const unit = number[2] ?? "";
    if (unit === "" || unit === "%") return { value, unit };
    return { value: value * (TURN[unit] ?? 1), unit: "deg" };
  }
  const word = Object.hasOwn(words, text) ? words[text] : undefined;
  if (word !== undefined) return { value: word ?? 0, unit: "" };
  if (text === "pi") return { value: Math.PI, unit: "" };
  if (text === "e") return { value: Math.E, unit: "" };
  const call = functionOf(text);
  if (call === null) {
    return text.startsWith("(") && text.endsWith(")")
      ? sum(text.slice(1, -1), words)
      : fail(`\`${text}\` is no number`);
  }
  if (call.name === "calc") return sum(call.args, words);
  if (!["min", "max", "clamp"].includes(call.name)) fail(`${call.name}() is not evaluated here`);
  const values = pieces(call.args, /,/, "arguments").map((part) => sum(part, words));
  const [first] = values;
  if (first === undefined || values.some((value) => value.unit !== first.unit))
    return fail(`\`${text}\` mixes units`);
  const numbers = values.map((value) => value.value);
  if (call.name === "clamp" && numbers.length !== 3) fail("clamp() needs three values");
  const [low = 0, middle = 0, high = 0] = numbers;
  const value =
    call.name === "min"
      ? Math.min(...numbers)
      : call.name === "max"
        ? Math.max(...numbers)
        : Math.max(low, Math.min(middle, high));
  return { value, unit: first.unit };
}

/** A sum of products. `+` and `-` need spaces around them, as in CSS. */
function sum(text: string, words: Words): Amount {
  const tokens = ` ${text.trim()} `;
  const terms = splitTop(tokens, /\s[+-]\s/);
  const signs: number[] = [1];
  let depth = 0;
  for (const match of tokens.matchAll(/[()]|\s([+-])\s/g)) {
    if (match[0] === "(") depth += 1;
    else if (match[0] === ")") depth -= 1;
    else if (depth === 0) signs.push(match[1] === "-" ? -1 : 1);
  }
  if (terms.length !== signs.length) fail(`\`${text.trim()}\` is no calculation`);
  const [first, ...others] = terms.map((term) => product(term, words));
  if (first === undefined) return fail("an empty calculation");
  let { value } = first;
  for (const [index, next] of others.entries()) {
    if (next.unit !== first.unit) fail(`\`${text.trim()}\` mixes units`);
    value += (signs[index + 1] ?? 1) * next.value;
  }
  return { value, unit: first.unit };
}

function product(text: string, words: Words): Amount {
  const factors = splitTop(text, /[*/]/);
  const signs: string[] = ["*"];
  let depth = 0;
  for (const [char] of text.matchAll(/[()*/]/g)) {
    if (char === "(") depth += 1;
    else if (char === ")") depth -= 1;
    else if (depth === 0) signs.push(char);
  }
  if (factors.length !== signs.length) fail(`\`${text}\` is no calculation`);
  let total: Amount = { value: 1, unit: "" };
  for (const [index, factor] of factors.entries()) {
    const next = amount(factor, words);
    const divides = signs[index] === "/";
    if (next.unit !== "" && (divides || total.unit !== "")) fail(`\`${text}\` mixes units`);
    total = {
      value: divides ? total.value / next.value : total.value * next.value,
      unit: next.unit === "" ? total.unit : next.unit,
    };
  }
  return total;
}

/** One channel. `full` is what 100% stands for; null where a percentage is not allowed. */
function channel(text: string, full: number | null, angle: boolean, words: Words): Channel {
  if (text === "none") return null;
  if (Object.hasOwn(words, text)) return words[text] ?? null;
  const { value, unit } = amount(text, words);
  if (unit === "deg" && !angle) fail(`\`${text}\` is an angle, not a number`);
  if (unit !== "%") return value;
  return full === null ? fail(`\`${text}\` is a percentage, not an angle`) : (value / 100) * full;
}

interface Notation {
  readonly space: Space;
  /** The keywords of a relative colour. */
  readonly names: readonly [string, string, string];
  /** What 100% is; null for a hue. */
  readonly full: readonly [number | null, number | null, number | null];
  /** From the unit of the notation to the one of the space. */
  readonly scale: number;
}
const NOTATIONS: Readonly<Record<string, Notation>> = {
  rgb: { space: "srgb", names: ["r", "g", "b"], full: [255, 255, 255], scale: 1 / 255 },
  hsl: { space: "hsl", names: ["h", "s", "l"], full: [null, 100, 100], scale: 1 },
  hwb: { space: "hwb", names: ["h", "w", "b"], full: [null, 100, 100], scale: 1 },
  lab: { space: "lab", names: ["l", "a", "b"], full: [100, 125, 125], scale: 1 },
  lch: { space: "lch", names: ["l", "c", "h"], full: [100, 150, null], scale: 1 },
  oklab: { space: "oklab", names: ["l", "a", "b"], full: [1, 0.4, 0.4], scale: 1 },
  oklch: { space: "oklch", names: ["l", "c", "h"], full: [1, 0.4, null], scale: 1 },
};
const SPACES: Readonly<Record<string, Space>> = {
  srgb: "srgb",
  "srgb-linear": "srgb-linear",
  "display-p3": "display-p3",
  xyz: "xyz-d65",
  "xyz-d65": "xyz-d65",
  "xyz-d50": "xyz-d50",
};
const MIX_SPACES: Readonly<Record<string, Space>> = {
  ...SPACES,
  hsl: "hsl",
  hwb: "hwb",
  lab: "lab",
  lch: "lch",
  oklab: "oklab",
  oklch: "oklch",
};

/** What the space does not hold is moved to its edge: lightness, and a negative chroma. */
function limited(space: Space, channels: Channels): Channels {
  const top = space === "lab" || space === "lch" ? 100 : 1;
  const [first, second, third] = channels;
  if (!["lab", "lch", "oklab", "oklch"].includes(space)) return channels;
  return [
    first === null ? null : clamp(first, 0, top),
    second === null || space === "lab" || space === "oklab" ? second : Math.max(0, second),
    third,
  ];
}

/** `from <colour>` at the start: the colour, and what is left. */
function origin(args: string, scheme: Scheme): { from: Colour | null; rest: string } {
  if (!/^from\s/.test(args)) return { from: null, rest: args };
  const [first = "", ...others] = splitTop(args.slice(5), /\s+/);
  return { from: interpret(first, scheme), rest: others.join(" ") };
}

function alphaOf(text: string | undefined, from: Colour | null): Channel {
  const inherited = from === null ? 1 : from.alpha;
  if (text === undefined) return inherited;
  const value = channel(text, 1, false, from === null ? {} : { alpha: inherited });
  return value === null ? null : clamp(value, 0, 1);
}

function notation(name: string, args: string, scheme: Scheme): Raw {
  const isColor = name === "color";
  const { from, rest } = origin(args, scheme);
  const [body = "", alpha, ...tooMany] = pieces(rest, /\//, "channels / alpha");
  let parts: string[];
  let opacity = alpha;
  const commas = !isColor && from === null && splitTop(body, /,/).length > 1;
  if (commas) {
    if (!["rgb", "hsl"].includes(name) || alpha !== undefined)
      fail(`${name}(${args}) is not valid CSS`);
    const [a = "", b = "", c = "", d, ...more] = pieces(body, /,/, "channels");
    parts = [a, b, c, ...more];
    opacity = d;
    const isPercent = (part: string | undefined): boolean =>
      part !== undefined && part !== "none" && amount(part, {}).unit === "%";
    const kinds = new Set(parts.map(isPercent));
    const [, saturation, lightness] = parts;
    const valid = name === "rgb" ? kinds.size === 1 : isPercent(saturation) && isPercent(lightness);
    if (!valid || parts.includes("none"))
      fail(`${name}(${args}) mixes units: with commas that is not valid CSS`);
  } else parts = splitTop(body, /\s+/);
  let rule = Object.hasOwn(NOTATIONS, name) ? NOTATIONS[name] : undefined;
  if (isColor) {
    const [word = ""] = parts.splice(0, 1);
    const space =
      (Object.hasOwn(SPACES, word) ? SPACES[word] : undefined) ??
      fail(`color(${word} ...) is not evaluated here`);
    rule = {
      space,
      names: space.startsWith("xyz") ? ["x", "y", "z"] : ["r", "g", "b"],
      full: [1, 1, 1],
      scale: 1,
    };
  }
  if (rule === undefined)
    return fail(
      name.startsWith("--")
        ? `${name}() is no function of CSS colours: read the built stylesheet`
        : `${name}() is not evaluated here`,
    );
  const [first, second, third, ...extra] = parts;
  if (
    first === undefined ||
    second === undefined ||
    third === undefined ||
    extra.length > 0 ||
    tooMany.length > 0
  )
    return fail(`${name}(${args}) needs three channels`);
  const { space, names, full, scale } = rule;
  const words: Record<string, Channel> = {};
  if (from !== null) {
    for (const [index, value] of inSpace(from, space).entries())
      words[names[index] ?? ""] = value === null ? null : value / scale;
    words["alpha"] = from.alpha;
  }
  const read = map([first, second, third], (part, index) => {
    const value = channel(part, full[index] ?? null, full[index] === null, words);
    return value === null ? null : value * scale;
  });
  const channels = limited(space, read);
  const strength = alphaOf(opacity, from);
  if (!isColor && from === null && SRGB_BASED.has(space)) {
    // rgb() holds 8 bits per channel. Only the notation with commas stops at 100%.
    const inside = map(channels, (value, index) => {
      if (value === null || names[index] === "h") return value;
      return space === "srgb" ? onScreen(value) : clamp(value, 0, commas ? 100 : Infinity);
    });
    return { space, channels: inside, alpha: strength };
  }
  return { space, channels, alpha: strength };
}

type HueMethod = "shorter" | "longer" | "increasing" | "decreasing";
const isHueMethod = (text: string | undefined): text is HueMethod =>
  text !== undefined && ["shorter", "longer", "increasing", "decreasing"].includes(text);

/** The second hue moved by a full turn where the method asks for it. */
function towards(from: number, to: number, method: HueMethod): number {
  const start = degrees(from);
  const step = degrees(to) - start;
  let turn = 0;
  if (method === "shorter") turn = step > 180 ? -360 : step < -180 ? 360 : 0;
  else if (method === "longer")
    turn = step > 0 && step < 180 ? -360 : step > -180 && step <= 0 ? 360 : 0;
  else if (method === "increasing") turn = step < 0 ? 360 : 0;
  else turn = step > 0 ? -360 : 0;
  return start + step + turn;
}

function mixed(args: string, scheme: Scheme): Raw {
  const parts = pieces(args, /,/, "a space and two colours");
  const words = /^in\s/.test(parts[0] ?? "") ? (parts.shift() ?? "").split(/\s+/) : ["in", "oklab"];
  const [, name = "", method, hue, ...rest] = words;
  const space =
    (Object.hasOwn(MIX_SPACES, name) ? MIX_SPACES[name] : undefined) ??
    fail(`color-mix() in ${name} is not evaluated here`);
  const polar = MEANING[space].includes("hue");
  if (rest.length > 0 || (method !== undefined && !(polar && isHueMethod(method) && hue === "hue")))
    fail(`\`${words.join(" ")}\` is no way to mix`);
  if (parts.length !== 2) fail("color-mix() is evaluated here for two colours only");
  const [one, two] = parts.map((part) => {
    const items = splitTop(part, /\s+/);
    const at = items.findIndex((item) => /%$|^calc\(/.test(item));
    const share = at === -1 ? null : amount(items.splice(at, 1)[0] ?? "", {});
    if (share !== null && (share.unit !== "%" || share.value < 0 || share.value > 100))
      fail(`\`${part}\` needs a share from 0% to 100%`);
    return { colour: interpret(items.join(" "), scheme), share: share?.value ?? null };
  });
  if (one === undefined || two === undefined) return fail("color-mix() needs two colours");
  const first = one.share ?? (two.share === null ? 50 : 100 - two.share);
  const second = two.share ?? 100 - first;
  const total = first + second;
  const weight = total === 0 ? 0.5 : second / total;
  const between = (a: number, b: number): number => a * (1 - weight) + b * weight;

  const left = inSpace(one.colour, space);
  const right = inSpace(two.colour, space);
  const alphaLeft = one.colour.alpha ?? two.colour.alpha;
  const alphaRight = two.colour.alpha ?? one.colour.alpha;
  const alpha = alphaLeft === null || alphaRight === null ? null : between(alphaLeft, alphaRight);
  const channels = map(left, (value, index) => {
    const a = value ?? right[index] ?? null;
    const b = right[index] ?? value;
    if (a === null || b === null) return null;
    if (MEANING[space][index] === "hue")
      return between(degrees(a), towards(a, b, isHueMethod(method) ? method : "shorter"));
    // Channels are mixed as they weigh with their alpha; a hue is an angle and is not.
    if (alpha === null || alpha === 0) return between(a, b);
    return between(a * (alphaLeft ?? 1), b * (alphaRight ?? 1)) / alpha;
  });
  const strength = alpha === null ? null : alpha * Math.min(1, total / 100);
  // hsl and hwb are coordinates of sRGB: the result is an sRGB colour.
  return space === "hsl" || space === "hwb"
    ? { space: "srgb", channels: convert(space, "srgb", zeroed(channels)), alpha: strength }
    : { space, channels, alpha: strength };
}

const SYSTEM =
  /^(?:accentcolor(?:text)?|activetext|button(?:border|face|text)|canvas(?:text)?|field(?:text)?|graytext|highlight(?:text)?|linktext|mark(?:text)?|selecteditem(?:text)?|visitedtext)$/;

function interpret(input: string, scheme: Scheme): Colour {
  const text = input.trim();
  const digits = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (digits !== undefined) {
    const long = digits.length < 5 ? digits.replace(/./g, "$&$&") : digits;
    const at = (index: number): number => Number.parseInt(long.slice(index, index + 2), 16) / 255;
    return finish(legacy([at(0), at(2), at(4)], long.length > 6 ? at(6) : 1));
  }
  if (/^[a-z]+$/.test(text)) {
    if (text === "currentcolor") return fail("currentcolor depends on the element");
    if (SYSTEM.test(text)) return fail(`${text} is a system colour, which the device decides`);
    const named = Bun.color(text, "[rgba]");
    if (named === null) return fail(`\`${text}\` is no colour`);
    const [r, g, b, a] = named;
    return finish(legacy([r / 255, g / 255, b / 255], a / 255));
  }
  const call = functionOf(text);
  if (call === null) return fail(text === "" ? "the value is empty" : `\`${text}\` is no colour`);
  const { name, args } = call;
  if (name === "color-mix") return finish(mixed(args, scheme));
  if (name === "light-dark") {
    const parts = pieces(args, /,/, "two colours");
    const [light, dark] = parts;
    if (light === undefined || dark === undefined || parts.length !== 2)
      return fail("light-dark() needs two colours");
    // One side that is no colour makes the whole value invalid, on both devices.
    const sides = { light: interpret(light, scheme), dark: interpret(dark, scheme) };
    return sides[scheme];
  }
  if (name === "contrast-color") {
    const under = finish(legacy(interpret(args, scheme).srgb, 1));
    const white = contrast(WHITE, under) ?? 0;
    return white >= (contrast(BLACK, under) ?? 0) ? WHITE : BLACK;
  }
  const short = name === "rgba" ? "rgb" : name === "hsla" ? "hsl" : name;
  return finish(notation(short, args, scheme));
}

/** Reads a colour without var(). `scheme` decides light-dark(). */
export function readColour(text: string, scheme: Scheme = "light"): Reading {
  try {
    return { colour: interpret(text.toLowerCase(), scheme), reason: null };
  } catch (error) {
    if (error instanceof Unreadable) return { colour: null, reason: error.message };
    throw error;
  }
}

/** The colour of a CSS text, or null when it is none or cannot be evaluated here. */
export function parseColour(text: string, scheme: Scheme = "light"): Colour | null {
  return readColour(text, scheme).colour;
}

const WHITE = finish(legacy([1, 1, 1], 1));
const BLACK = finish(legacy([0, 0, 0], 1));

// --------------------------------------------------------------- contrast

/**
 * The opaque colour that is seen when the layers lie on each other, the top
 * one first; null when the last one is translucent, because what is under it
 * is not known. Each channel is clipped to sRGB after its alpha is applied
 * and the result is rounded to 8 bits, as Chromium 161 does on an sRGB
 * screen; where layers are translucent a pixel can differ by one step.
 */
export function paint(...layers: readonly Colour[]): Colour | null {
  const last = layers.at(-1);
  if (last === undefined || last.opacity < 1) return null;
  let seen = map(last.srgb, onScreen);
  for (const { srgb, opacity } of layers.slice(0, -1).toReversed())
    seen = map(srgb, (value, index) =>
      onScreen(clamp(value * opacity, 0, 1) + (seen[index] ?? 0) * (1 - opacity)),
    );
  return finish(legacy(seen, 1));
}

const luminance = (colour: Colour): number => {
  const [r, g, b] = map(colour.srgb, (value) => toLinear(clamp(value, 0, 1)));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/**
 * The WCAG 2 contrast ratio, 1 to 21, not rounded. A translucent foreground
 * is laid on the background, a translucent background on `page`. null when
 * the lowest layer is translucent.
 */
export function contrast(foreground: Colour, background: Colour, page?: Colour): number | null {
  const under = page === undefined ? [background] : [background, page];
  const top = paint(foreground, ...under);
  const back = paint(...under);
  if (top === null || back === null) return null;
  const [one, two] = [luminance(top), luminance(back)];
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05);
}

/**
 * How far apart two colours look: the distance in OKLab, 0 for the same
 * colour, 1 from black to white, about 0.02 where a difference begins to
 * show. Colours are compared as they are written, not clipped, and alpha is
 * not part of it: compare `opacity` next to it.
 */
export function distance(one: Colour, two: Colour): number {
  const [a, b] = [one, two].map((colour) => xyzToOklab(srgbToXyz(colour.srgb)));
  if (a === undefined || b === undefined) return Number.NaN;
  return Math.hypot(...map(a, (value, index) => value - (b[index] ?? 0)));
}

// ----------------------------------------------------------------- themes

/** A place in the cascade layers. Layers inside a layer come before its own rules. */
interface Layer {
  readonly children: Map<string, Layer>;
  rank: number;
}
interface Condition {
  readonly at: string;
  readonly text: string;
}
interface Rule {
  readonly property: string;
  readonly value: string;
  readonly important: boolean;
  readonly layer: Layer;
  readonly order: number;
  readonly conditions: readonly Condition[];
  /** The selector list with every outer selector put in the place of `&`. */
  readonly selector: string;
  /** The blocks around it, as a person would name them. */
  readonly chain: string;
  readonly file: string;
  readonly line: number;
}
interface Registration {
  initial: string | null;
  inherits: boolean;
}

/** The stylesheets as read, before any theme is chosen. */
export interface Source {
  /** Every custom property that the files declare, in the order of the files. */
  readonly names: readonly string[];
  /** The files read, the imported ones included. */
  readonly files: readonly string[];
  /** @import statements that name a package or an address, which are not followed. */
  readonly notFollowed: readonly string[];
  readonly rules: readonly Rule[];
  readonly registered: ReadonlyMap<string, Readonly<Registration>>;
}

export interface Token {
  readonly name: string;
  /** The value with every var() put in; null when it has none (`reason` says why). */
  readonly value: string | null;
  readonly colour: Colour | null;
  /** Why there is no colour: not defined, a cycle, not a colour, not evaluated here. */
  readonly reason: string | null;
  /** Where the winning declaration stands; null when no declaration applies in this theme. */
  readonly file: string | null;
  readonly line: number | null;
}

export interface Theme {
  /** `light`, `dark`, or the selector of another theme. Unique in one report. */
  readonly name: string;
  /** Every state of the page with these colours: `:root`, `.dark`, `:root on a dark device`. */
  readonly when: readonly string[];
  readonly scheme: Scheme;
  /** The wanted tokens and every token they read. */
  readonly tokens: ReadonlyMap<string, Token>;
  /** A colour with var() in it, evaluated in this theme. */
  readonly evaluate: (expression: string) => Reading;
}

/** A block of the files that applied in no theme. */
export interface Place {
  readonly file: string;
  readonly line: number;
  /** The selector and the at-rules around it. */
  readonly rule: string;
  /** The wanted tokens it sets. */
  readonly tokens: readonly string[];
}

export interface ThemeReport {
  /** The first one is the page without a theme selector on a light device. */
  readonly themes: readonly Theme[];
  /** Rules of a theme that could not be applied, `@variant dark`: the report is not complete. */
  readonly unread: readonly Place[];
  /** Other rules that set a wanted token and applied in no theme: components, wide screens, P3. */
  readonly notChecked: readonly Place[];
  /** What was assumed, one sentence each. */
  readonly notes: readonly string[];
}

export interface ThemeOptions {
  /**
   * The token names (`--card`) and expressions (`rgb(var(--x))`) that matter.
   * States that differ only in other tokens are one theme. Default: all.
   */
  readonly wanted?: readonly string[];
  /** More selectors on the page to check, as written in the files: `.night`. */
  readonly extra?: readonly string[];
}

const withoutComments = (text: string): string =>
  text
    .replace(
      /("[^"]*"|'[^']*')|\/\*[\s\S]*?\*\//g,
      (_, quoted: string | undefined) => quoted ?? " ",
    )
    .replaceAll(/\s+/g, " ")
    .trim();

// At-rules whose declarations never reach the page as tokens.
const NO_TOKENS =
  /^(?:(?:-\w+-)?keyframes|font-face|font-feature-values|font-palette-values|page|counter-style|position-try|view-transition|property|function|utility|plugin|color-profile)$/;

/** The files in load order, with the relative files they import. Throws InputError. */
export function readSource(files: readonly string[]): Source {
  const root: Layer = { children: new Map(), rank: 0 };
  const rules: Rule[] = [];
  const read: string[] = [];
  const notFollowed = new Set<string>();
  const registered = new Map<string, Registration>();
  let anonymous = 0;

  const layerAt = (base: Layer, name: string): Layer => {
    let layer = base;
    if (name === "") anonymous += 1;
    for (const part of (name === "" ? `(${anonymous})` : name).split(".")) {
      const next = layer.children.get(part) ?? { children: new Map<string, Layer>(), rank: 0 };
      layer.children.set(part, next);
      layer = next;
    }
    return layer;
  };

  const load = (
    path: string,
    base: Layer,
    outer: readonly Condition[],
    parents: readonly string[],
  ): void => {
    if (!path.endsWith(".css")) throw new InputError(`${path} is not a .css file`);
    const stat = statSync(path, { throwIfNoEntry: false });
    if (stat === undefined) throw new InputError(`${path} does not exist`);
    if (!stat.isFile())
      throw new InputError(`${path} is a folder: name the files in the order they load`);
    const source = readText(path);
    const sheet = parse(source);
    if (sheet.unbalanced)
      throw new InputError(`${path} has unbalanced braces: what follows cannot be read`);
    read.push(path);
    const textOf = (offset: number, length: number): string =>
      withoutComments(source.slice(offset, offset + length));

    const layers = new Map<Block, Layer>();
    const layerOf = (context: readonly Block[]): Layer => {
      const block = context.findLast((entry) => entry.atName === "layer");
      if (block !== undefined) return layers.get(block) ?? base;
      return context.some((entry) => entry.atName === "theme") ? layerAt(base, "theme") : base;
    };
    const events = [...sheet.statements, ...sheet.blocks].toSorted((a, b) => a.offset - b.offset);
    for (const event of events) {
      if (event.atName === "layer") {
        const { context } = event;
        if ("prelude" in event)
          layers.set(event, layerAt(layerOf(context), event.prelude.slice(6).trim()));
        else for (const name of splitTop(event.text.slice(6), /,/)) layerAt(layerOf(context), name);
      }
      if (event.atName !== "import" || !("text" in event)) continue;
      const text = textOf(event.offset, event.text.length);
      const [, target = "", after = ""] =
        /^@import\s+(?:url\(\s*)?["']?([^"')\s]+)["']?\s*\)?\s*(.*)$/i.exec(text) ?? [];
      const file = join(dirname(path), target);
      const found = target !== "" && !/^(?:\w+:|\/)/.test(target);
      if (!found || statSync(file, { throwIfNoEntry: false })?.isFile() !== true) {
        if (/^\.\.?\//.test(target))
          throw new InputError(`${path} imports ${target}: no such file`);
        notFollowed.add(target);
        continue;
      }
      if ([...parents, path].includes(file)) continue;
      const layer = /(?:^|\s)layer(?:\(\s*([^)]*?)\s*\))?(?=\s|$)/i.exec(after);
      const query = after
        .replace(/(?:^|\s)layer(?:\([^)]*\))?(?=\s|$)/i, " ")
        .replace(/(?:^|\s)(?:source|theme|prefix)\([^)]*\)/gi, " ")
        .trim();
      load(
        file,
        layer === null ? base : layerAt(base, layer[1] ?? ""),
        query === "" || /^supports\(/i.test(query)
          ? outer
          : [...outer, { at: "media", text: query }],
        [...parents, path],
      );
    }

    const preludes = new Map<Block, string>();
    const preludeOf = (block: Block): string => {
      const known = preludes.get(block) ?? textOf(block.offset, block.prelude.length);
      preludes.set(block, known);
      return known;
    };
    for (const declaration of sheet.declarations) {
      const { context, property } = declaration;
      const holder = context.at(-1);
      if (holder?.atName === "property") {
        const name = holder.prelude.slice(9).trim();
        const entry = registered.get(name) ?? { initial: null, inherits: true };
        registered.set(name, entry);
        if (property === "initial-value") entry.initial = declaration.value;
        if (property === "inherits") entry.inherits = declaration.value.toLowerCase() !== "false";
      }
      if (!property.startsWith("--") && property !== "color-scheme") continue;
      if (context.some((block) => block.kind === "at" && NO_TOKENS.test(block.atName))) continue;
      const conditions = [...outer];
      let selector = "";
      for (const block of context) {
        const prelude = preludeOf(block);
        if (block.kind === "rule") selector = nested(selector, prelude);
        else if (block.atName === "theme") selector = ":root";
        else if (block.atName !== "layer")
          conditions.push({
            at: block.atName,
            text: prelude.slice(block.atName.length + 1).trim(),
          });
      }
      if (selector === "") continue;
      rules.push({
        property,
        value: declaration.value,
        important: declaration.important,
        layer: layerOf(context),
        order: rules.length,
        conditions,
        selector,
        chain: context
          .filter((block) => block.atName !== "layer")
          .map(preludeOf)
          .join(" { "),
        file: path,
        line: declaration.line,
      });
    }
  };
  for (const file of files) load(file, root, [], []);

  let rank = 0;
  const number = (layer: Layer): void => {
    for (const child of layer.children.values()) number(child);
    rank += 1;
    layer.rank = rank;
  };
  number(root);
  const declared = rules.map((rule) => rule.property).filter((name) => name.startsWith("--"));
  return {
    names: [...new Set([...declared, ...registered.keys()])],
    files: read,
    notFollowed: [...notFollowed],
    rules,
    registered,
  };
}

// Selectors, for the two elements html and body.

/** Splits a selector list at the commas outside parentheses, brackets and strings. */
function splitList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (const match of text.matchAll(/"[^"]*"|'[^']*'|[()[\],]/g)) {
    const [found] = match;
    if (found === "(" || found === "[") depth += 1;
    else if (found === ")" || found === "]") depth -= 1;
    else if (found === "," && depth === 0) {
      parts.push(text.slice(start, match.index));
      start = match.index + 1;
    }
  }
  return [...parts, text.slice(start)].map((part) => part.trim());
}

function nested(parent: string, child: string): string {
  if (parent === "") return child;
  return splitList(child)
    .map((part) =>
      part.includes("&") ? part.replaceAll("&", `:is(${parent})`) : `:is(${parent}) ${part}`,
    )
    .join(", ");
}

interface Compound {
  /** How it is bound to the compound before it: "" for the first. */
  readonly combinator: string;
  readonly simples: readonly string[];
}

const compoundCache = new Map<string, readonly Compound[]>();
/** `.a > .b:not(.c)` as compounds of simple selectors. */
function compoundsOf(complex: string): readonly Compound[] {
  const known = compoundCache.get(complex);
  if (known !== undefined) return known;
  const result: { combinator: string; simples: string[] }[] = [];
  const token =
    /\[(?:"[^"]*"|'[^']*'|[^\]"'])*\]|::?[\w-]+|[.#](?:[\w-]|[^\0-\x7F]|\\.)+|[\w-]+|\s*[>+~]\s*|\s+|./gsu;
  let combinator = "";
  let fresh = true;
  const text = complex.trim();
  for (let match = token.exec(text); match !== null; match = token.exec(text)) {
    let [part] = match;
    if (/^\s*[>+~]?\s*$/.test(part)) {
      combinator = part.trim() === "" ? " " : part.trim();
      fresh = true;
      continue;
    }
    if (part.startsWith(":") && text[token.lastIndex] === "(") {
      let depth = 0;
      let at = token.lastIndex;
      do {
        if (text[at] === "(") depth += 1;
        if (text[at] === ")") depth -= 1;
        at += 1;
      } while (depth > 0 && at < text.length);
      part += text.slice(token.lastIndex, at);
      token.lastIndex = at;
    }
    if (fresh) result.push({ combinator, simples: [] });
    fresh = false;
    result.at(-1)?.simples.push(part);
  }
  compoundCache.set(complex, result);
  return result;
}

interface Attribute {
  readonly name: string;
  readonly operator: string;
  readonly value: string;
}
/** `.dark` and `[data-theme="dark" i]` in one form; null for anything else. */
function attributeOf(simple: string): Attribute | null {
  if (simple.startsWith(".")) return { name: "class", operator: "~=", value: simple.slice(1) };
  if (simple.startsWith("#")) return { name: "id", operator: "=", value: simple.slice(1) };
  const match = /^\[\s*([\w-]+)\s*(?:([~|^$*]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+)))?/.exec(
    simple,
  );
  if (match === null) return null;
  const [, name = "", operator = "", double, single, bare] = match;
  return { name: name.toLowerCase(), operator, value: double ?? single ?? bare ?? "" };
}

interface PageElement {
  readonly tag: "html" | "body";
  /** The attributes; `class` holds the classes with a space between them. */
  readonly attributes: ReadonlyMap<string, string>;
  /** Selectors of `extra` that hold as they are written. */
  readonly exact: ReadonlySet<string>;
  readonly parent: PageElement | null;
}

/** How specific the best matching selector is; null: none matches; undefined: not known. */
type Match = number | null | undefined;
const ID = 1_000_000;
const CLASS = 1000;
const FUNCTION = /^:([\w-]+)(?:\((.*)\))?$/s;

function holdsOn({ operator, value }: Attribute, held: string): boolean {
  switch (operator) {
    case "":
      return true;
    case "=":
      return held === value;
    case "~=":
      return held.split(" ").includes(value);
    case "^=":
      return value !== "" && held.startsWith(value);
    case "$=":
      return value !== "" && held.endsWith(value);
    case "*=":
      return value !== "" && held.includes(value);
    default:
      return held === value || held.startsWith(`${value}-`);
  }
}

function matchSimple(simple: string, element: PageElement): Match {
  if (element.exact.has(simple)) return CLASS;
  if (simple === "*") return 0;
  if (simple === ":root" || simple === ":scope") return element.tag === "html" ? CLASS : null;
  const attribute = attributeOf(simple);
  if (attribute !== null) {
    const held = element.attributes.get(attribute.name);
    if (held === undefined || !holdsOn(attribute, held)) return null;
    return simple.startsWith("#") ? ID : CLASS;
  }
  if (simple.startsWith("::") || /^:(?:host|before|after)\b/.test(simple)) return null;
  const [, pseudo = "", inner = ""] = FUNCTION.exec(simple) ?? [];
  if (pseudo === "is" || pseudo === "where") {
    const found = matchList(inner, element);
    return typeof found === "number" && pseudo === "where" ? 0 : found;
  }
  if (pseudo === "not") {
    const found = matchList(inner, element);
    if (found === undefined) return undefined;
    return found === null ? specificityOf(inner) : null;
  }
  if (pseudo !== "") return undefined;
  return simple.toLowerCase() === element.tag ? 1 : null;
}

/** The highest specificity in a list, for :not(), which matches by not matching. */
function specificityOf(list: string): number {
  const one = (simple: string): number => {
    if (simple.startsWith("#")) return ID;
    const [, pseudo = "", inner] = FUNCTION.exec(simple) ?? [];
    if (inner !== undefined && ["is", "not", "where", "has"].includes(pseudo))
      return pseudo === "where" ? 0 : specificityOf(inner);
    if (/^[.[:]/.test(simple)) return CLASS;
    return simple === "*" ? 0 : 1;
  };
  const all = splitList(list).map((complex) => {
    let total = 0;
    for (const { simples } of compoundsOf(complex))
      for (const simple of simples) total += one(simple);
    return total;
  });
  return Math.max(0, ...all);
}

function matchComplex(compounds: readonly Compound[], element: PageElement): Match {
  const last = compounds.at(-1);
  if (last === undefined) return null;
  let total = 0;
  let known = true;
  for (const simple of last.simples) {
    const found = matchSimple(simple, element);
    if (found === null) return null;
    if (found === undefined) known = false;
    else total += found;
  }
  if (compounds.length > 1) {
    if (element.parent === null || !/^[ >]$/.test(last.combinator)) return null;
    const above = matchComplex(compounds.slice(0, -1), element.parent);
    if (above === null) return null;
    if (above === undefined) known = false;
    else total += above;
  }
  return known ? total : undefined;
}

function matchList(list: string, element: PageElement): Match {
  let best: Match = null;
  for (const complex of splitList(list)) {
    const found = element.exact.has(complex) ? CLASS : matchComplex(compoundsOf(complex), element);
    if (typeof found === "number") best = Math.max(best ?? 0, found);
    else if (found === undefined && best === null) best = undefined;
  }
  return best;
}

// Queries. Three values: undefined is "not known here".

interface Device {
  readonly scheme: Scheme;
  readonly contrast: boolean;
}
type Truth = boolean | undefined;

const anyOf = (values: readonly Truth[]): Truth =>
  values.includes(true) ? true : values.includes(undefined) ? undefined : false;
const allOf = (values: readonly Truth[]): Truth =>
  values.includes(false) ? false : values.includes(undefined) ? undefined : true;

const isFeature = (text: string): boolean => /^[\w-]+\s*(?:$|[:<>=])/.test(text);

function evaluateQuery(text: string, leaf: (text: string) => Truth): Truth {
  const query = text.trim();
  const either = splitTop(query, /\bor\b/);
  if (either.length > 1) return anyOf(either.map((part) => evaluateQuery(part, leaf)));
  if (/^not\b/i.test(query)) {
    const value = evaluateQuery(query.slice(3), leaf);
    return value === undefined ? undefined : !value;
  }
  const all = splitTop(query, /\band\b/);
  if (all.length > 1) return allOf(all.map((part) => evaluateQuery(part, leaf)));
  if (query.startsWith("(") && query.endsWith(")")) {
    const inner = query.slice(1, -1).trim();
    return isFeature(inner) ? leaf(inner) : evaluateQuery(inner, leaf);
  }
  return leaf(query);
}

// What a page is taken to be shown on, apart from the scheme and more contrast.
const USUAL: ReadonlyMap<string, string> = new Map([
  ["prefers-reduced-motion", "no-preference"],
  ["prefers-reduced-transparency", "no-preference"],
  ["prefers-reduced-data", "no-preference"],
  ["forced-colors", "none"],
  ["inverted-colors", "none"],
  ["dynamic-range", "standard"],
  ["color-gamut", "srgb"],
  ["scripting", "enabled"],
]);

function mediaFeature(text: string, device: Device): Truth {
  const [name = "", value] = text
    .toLowerCase()
    .replace(/^only\s+/, "")
    .split(":")
    .map((part) => part.trim());
  if (name === "all" || name === "screen") return true;
  if (name === "print" || name === "speech") return false;
  if (name === "prefers-color-scheme") return value === undefined || value === device.scheme;
  if (name === "prefers-contrast") {
    if (value === undefined || value === "more") return device.contrast;
    return value === "no-preference" && !device.contrast;
  }
  const usual = USUAL.get(name);
  if (usual === undefined) return undefined;
  return value === undefined ? usual === "srgb" || usual === "enabled" : value === usual;
}

function conditionHolds({ at, text }: Condition, device: Device): Truth {
  if (at === "supports") return evaluateQuery(text, () => true);
  if (at === "media")
    return anyOf(
      splitTop(text, /,/).map((query) =>
        evaluateQuery(query, (part) => mediaFeature(part, device)),
      ),
    );
  return at === "starting-style" ? false : undefined;
}

const DEVICES: readonly Device[] = [
  { scheme: "light", contrast: false },
  { scheme: "dark", contrast: false },
  { scheme: "light", contrast: true },
  { scheme: "dark", contrast: true },
];
/** Known to hold on none of the screens that are looked at: print, P3, forced colours. */
const holdsNever = (condition: Condition): boolean =>
  DEVICES.every((device) => conditionHolds(condition, device) === false);

// The states of the page.

interface Marks {
  readonly html: readonly string[];
  readonly body: readonly string[];
}
interface State extends Marks {
  readonly device: Device;
  /** A colour scheme that nothing in the files sets, to read the other side of light-dark(). */
  readonly forced: Scheme | null;
}

const LIGHT = /(?<![a-z])light(?![a-z])/i;
const DARK = /dark/i;
const THEME_WORD = /dark|theme|scheme|(?<![a-z])(?:light|mode)(?![a-z])/i;
const PAGE = /(?<![\w.#-])(?::root|html)(?![\w-])/i;
const BODY = /(?<![\w.#-])body(?![\w-])/i;

/** The marks a compound puts on its element, one list for each alternative of :is() and :not(). */
function alternatives(simples: readonly string[]): string[][] {
  let sets: string[][] = [[]];
  const apart: string[][] = [];
  for (const simple of simples) {
    const [, pseudo = "", inner] = FUNCTION.exec(simple) ?? [];
    if (inner !== undefined && ["is", "where", "not"].includes(pseudo)) {
      const choices = splitList(inner).flatMap((complex) => {
        const [only, ...others] = compoundsOf(complex);
        return only === undefined || others.length > 0 ? [] : alternatives(only.simples);
      });
      if (pseudo === "not") apart.push(...choices);
      else if (choices.length > 0)
        sets = sets.flatMap((set) => choices.map((choice) => [...set, ...choice]));
    } else if (attributeOf(simple) !== null) sets = sets.map((set) => [...set, simple]);
  }
  return [...sets, ...apart];
}

/** True when the compound names the element, also inside :is() or :where(). */
const isOn = ({ simples }: Compound, element: RegExp): boolean =>
  simples.some((simple) => {
    const [, pseudo = "", inner = ""] = FUNCTION.exec(simple) ?? [];
    return element.test(["is", "where"].includes(pseudo) ? inner : (simple.split("(")[0] ?? ""));
  });

/** The marks that make a selector hold on html or body; none for the selector of a component. */
function marksOf(complex: string): Marks[] {
  const [first, second, ...others] = compoundsOf(complex);
  if (first === undefined || others.length > 0) return [];
  const above = alternatives(first.simples);
  if (second !== undefined) {
    if (!isOn(second, BODY) && second.simples.some((simple) => simple !== "*")) return [];
    const below = alternatives(second.simples);
    return above.flatMap((html) => below.map((body) => ({ html, body })));
  }
  if (isOn(first, BODY)) return above.map((body) => ({ html: [], body }));
  return above
    .filter((html) => isOn(first, PAGE) || html.some((mark) => THEME_WORD.test(mark)))
    .map((html) => ({ html, body: [] }));
}

const textOfMarks = ({ html, body }: Marks): string =>
  [html.join(""), body.length === 0 ? "" : `body${body.join("")}`]
    .filter((part) => part !== "")
    .join(" ");
const keyOf = ({ html, body }: Marks): string =>
  `${[...new Set(html)].toSorted().join("")}|${[...new Set(body)].toSorted().join("")}`;
/** True for `.dark` and `[data-theme="light"]`, false for `.blue` and for no mark. */
const isMode = ({ html, body }: Marks): boolean =>
  html.length + body.length > 0 &&
  [...html, ...body].every((mark) => DARK.test(mark) || LIGHT.test(mark));

/** The attributes a list of marks needs; null when two of them contradict each other. */
function attributesOf(marks: readonly string[]): Map<string, string> | null {
  const held = new Map<string, string>();
  for (const mark of marks) {
    const attribute = attributeOf(mark);
    if (attribute === null) continue;
    const { name, operator, value } = attribute;
    const before = held.get(name);
    if (name === "class") held.set(name, before === undefined ? value : `${before} ${value}`);
    else if (before === undefined || before === "") held.set(name, value);
    else if (operator !== "" && before !== value) return null;
  }
  return held;
}

/** Every combination of marks that the selectors name, the empty one first. */
function statesOf(rules: readonly Rule[], extra: readonly string[]): Marks[] {
  const sets = new Map<string, Marks>();
  const add = (marks: Marks): void => {
    if (attributesOf(marks.html) === null || attributesOf(marks.body) === null) return;
    if (!sets.has(keyOf(marks))) sets.set(keyOf(marks), marks);
  };
  add({ html: [], body: [] });
  for (const selector of new Set(rules.map((rule) => rule.selector)))
    for (const complex of splitList(selector)) for (const marks of marksOf(complex)) add(marks);
  for (const selector of extra) {
    const [only, ...others] = compoundsOf(selector);
    const plain =
      only !== undefined &&
      others.length === 0 &&
      only.simples.every((s) => attributeOf(s) !== null || PAGE.test(s));
    const known = marksOf(selector).filter((marks) => textOfMarks(marks) !== "");
    if (known.length > 0) for (const marks of known) add(marks);
    else
      add({
        html: plain ? only.simples.filter((s) => attributeOf(s) !== null) : [selector],
        body: [],
      });
  }
  // A colour theme next to a light or dark mark: `.blue` and `.dark` on one page.
  const all = [...sets.values()];
  for (const one of all) {
    if (keyOf(one) === "|" || [...one.html, ...one.body].some((m) => DARK.test(m) || LIGHT.test(m)))
      continue;
    for (const mode of all.filter(isMode))
      add({ html: [...one.html, ...mode.html], body: [...one.body, ...mode.body] });
  }
  return [...sets.values()];
}

// Values.

interface Resolved {
  readonly value: string | null;
  readonly reason: string | null;
  /** True when a browser knows the value and this module does not: no fallback is taken. */
  readonly unknown: boolean;
  readonly rule: Rule | null;
}
type Find = (name: string) => Resolved;

const references = (text: string): string[] =>
  [...text.matchAll(/(?<![\w-])var\(\s*(--[^\s,)]+)/gi)].map((match) => match[1] ?? "");

/** Puts the values of var() into a text. Throws Unreadable with the reason. */
function substitute(text: string, find: Find): string {
  const at = /(?<![\w-])var\(/i.exec(text);
  if (at === null) return text.trim();
  const open = at.index + 4;
  let depth = 1;
  let end = open;
  for (; end < text.length && depth > 0; end += 1) {
    if (text[end] === "(") depth += 1;
    if (text[end] === ")") depth -= 1;
  }
  const inside = text.slice(open, end - 1);
  const comma = inside.indexOf(",");
  const name = (comma === -1 ? inside : inside.slice(0, comma)).trim();
  const found = find(name);
  const usesFallback = found.value === null && !found.unknown && comma !== -1;
  let front: string | Unreadable;
  try {
    front = usesFallback ? substitute(inside.slice(comma + 1), find) : (found.value ?? "");
  } catch (error) {
    if (!(error instanceof Unreadable)) throw error;
    front = error;
  }
  if (found.value === null && !usesFallback)
    front = new Unreadable(found.reason ?? `${name} has no value`, found.unknown);
  // The rest is read in any case: a reference there may close a cycle.
  const rest = substitute(text.slice(end), find);
  if (front instanceof Unreadable) throw front;
  // The spaces keep two values from becoming one word.
  return `${text.slice(0, at.index)} ${front} ${rest}`.trim();
}

/** The computed custom properties of one element. */
function compute(
  winners: ReadonlyMap<string, Rule>,
  registered: Source["registered"],
  parent: Find | null,
): Find {
  const missing = (name: string): Resolved => {
    const { initial = null, inherits = true } = registered.get(name) ?? {};
    if (parent !== null && inherits) return parent(name);
    const reason = initial === null ? `${name} is not defined` : null;
    return { value: initial, reason, unknown: false, rule: null };
  };
  // The names being resolved, and those that were met again while they were: a cycle has no value,
  // and a fallback counts only when it is used, as in Chromium.
  const open: string[] = [];
  const cyclic = new Set<string>();
  const done = new Map<string, Resolved>();
  const resolve = (name: string, rule: Rule | undefined): Resolved => {
    if (rule === undefined) return missing(name);
    const none = (reason: string, unknown = false): Resolved => ({
      value: null,
      reason,
      unknown,
      rule,
    });
    // A name in a cycle has no value: its fallbacks are not looked at, its other references are,
    // because they may close a cycle too.
    const inner: Find = (used) => {
      const found = find(used);
      return cyclic.has(name) ? { ...found, value: "" } : found;
    };
    try {
      const value = substitute(rule.value, inner);
      if (cyclic.has(name)) return none(`${name} refers to itself`);
      const word = value.toLowerCase();
      if (word === "inherit" || word === "unset") return missing(name);
      if (word === "initial") return none(`${name} is \`initial\``);
      if (word === "revert" || word === "revert-layer")
        return none(`${name}: ${word} is not evaluated here`, true);
      return { value, reason: null, unknown: false, rule };
    } catch (error) {
      if (!(error instanceof Unreadable)) throw error;
      if (cyclic.has(name)) return none(`${name} refers to itself`);
      return none(error.message, error.unknown);
    }
  };
  const find: Find = (name) => {
    const known = done.get(name);
    if (known !== undefined) return known;
    const again = open.indexOf(name);
    if (again !== -1) {
      for (const each of open.slice(again)) cyclic.add(each);
      return { value: null, reason: `${name} refers to itself`, unknown: false, rule: null };
    }
    open.push(name);
    const result = resolve(name, winners.get(name));
    open.pop();
    done.set(name, result);
    return result;
  };
  return find;
}

/** Themes of the older shadcn kind hold the channels of hsl() without the function. */
const BARE_HSL = /^-?[\d.]+(?:deg)?\s+[\d.]+%\s+[\d.]+%(?:\s*\/\s*[\d.]+%?)?$/;

function evaluate(expression: string, find: Find, scheme: Scheme): Reading {
  try {
    const text = substitute(expression, find);
    return readColour(BARE_HSL.test(text) ? `hsl(${text})` : text, scheme);
  } catch (error) {
    if (error instanceof Unreadable) return { colour: null, reason: error.message };
    throw error;
  }
}

/** The colour scheme an element sets; null when it sets none. */
function schemeOf(rule: Rule | undefined, find: Find, device: Device): Scheme | null {
  if (rule === undefined) return null;
  let words: string[];
  try {
    words = substitute(rule.value, find).toLowerCase().split(/\s+/);
  } catch (error) {
    if (error instanceof Unreadable) return "light";
    throw error;
  }
  if (words.includes("inherit") || words.includes("unset")) return null;
  if (words.includes("dark") && words.includes("light")) return device.scheme;
  return words.includes("dark") ? "dark" : "light";
}

const elementOf = (
  state: State,
  tag: "html" | "body",
  parent: PageElement | null,
): PageElement => ({
  tag,
  attributes: attributesOf(state[tag]) ?? new Map<string, string>(),
  exact: new Set(state[tag].filter((mark) => attributeOf(mark) === null)),
  parent,
});

interface Page {
  readonly state: State;
  readonly find: Find;
  readonly scheme: Scheme;
  /** The same text for two states with the same wanted colours. */
  readonly signature: string;
}

const ON_DARK = " on a dark device";
const WITH_MORE = " with more contrast";
function describe(state: State): string {
  const { device, forced } = state;
  const marks = textOfMarks(state);
  return [
    marks === "" ? ":root" : marks,
    forced === null ? "" : ` with color-scheme: ${forced}`,
    device.contrast ? WITH_MORE : "",
    device.scheme === "dark" && forced === null ? ON_DARK : "",
  ].join("");
}
/** The states of a theme; one that holds on both devices is named without the device, and so on. */
function describeAll(group: readonly Page[]): string[] {
  const all = new Set(group.map((page) => describe(page.state)));
  return [...all].filter((text) =>
    [ON_DARK, WITH_MORE].every((end) => !text.includes(end) || !all.has(text.replace(end, ""))),
  );
}

/** A name for each group of states: light, dark or the selector. */
function nameAll(groups: readonly (readonly Page[])[]): string[] {
  const used = new Set<string>();
  const [base] = groups;
  const lightElsewhere = groups.some(
    (group) => group !== base && group.some(({ state }) => LIGHT.test(textOfMarks(state))),
  );
  return groups.map((group) => {
    const [first] = group;
    if (first === undefined) return "";
    const marks = textOfMarks(first.state);
    const plain = group.filter(({ state }) => isMode(state) || textOfMarks(state) === "");
    let name = marks;
    if (group === base) name = first.scheme === "dark" || lightElsewhere ? "dark" : "light";
    else if (plain.length > 0) {
      const texts = plain.map(({ state }) => textOfMarks(state));
      const isDark =
        texts.some((text) => DARK.test(text)) ||
        (!texts.some((text) => LIGHT.test(text)) &&
          plain.every(({ state }) => state.device.scheme === "dark"));
      name = isDark ? "dark" : "light";
    }
    if (group.every((page) => page.state.device.contrast)) name += ", more contrast";
    if (used.has(name)) name = `${name} (${describeAll(group)[0] ?? ""})`;
    used.add(name);
    return name;
  });
}

/** Resolves the tokens for every theme the page can have. */
export function readThemes(source: Source, options: ThemeOptions = {}): ThemeReport {
  const wanted = options.wanted ?? source.names;
  const { registered } = source;
  const byName = Map.groupBy(source.rules, (rule) => rule.property);
  const relevant = new Set<string>();
  const schemeRules = byName.get("color-scheme") ?? [];
  const queue = [
    ...wanted.flatMap((item) => (item.startsWith("--") ? [item] : references(item))),
    ...schemeRules.flatMap((rule) => references(rule.value)),
  ];
  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (relevant.has(name)) continue;
    relevant.add(name);
    for (const rule of byName.get(name) ?? []) queue.push(...references(rule.value));
    queue.push(...references(registered.get(name)?.initial ?? ""));
  }
  // @supports is taken to hold, so what is written for a browser without the feature is left out.
  const rules = source.rules.filter(
    (rule) =>
      (relevant.has(rule.property) || rule.property === "color-scheme") &&
      !rule.conditions.some((condition) => condition.at === "supports" && holdsNever(condition)),
  );

  const applied = new Set<Rule>();
  const undecided = new Set<Rule>();
  const queries = new Map<string, Truth>();
  const holds = (rule: Rule, device: Device): Truth =>
    allOf(
      rule.conditions.map((condition) => {
        const key = [device.scheme, device.contrast, condition.at, condition.text].join(" ");
        if (!queries.has(key)) queries.set(key, conditionHolds(condition, device));
        return queries.get(key);
      }),
    );
  /** The winning declaration of each property on one element. */
  const cascade = (element: PageElement, device: Device): Map<string, Rule> => {
    const winners = new Map<string, Rule>();
    const weights = new Map<string, readonly number[]>();
    for (const rule of rules) {
      const condition = holds(rule, device);
      const specificity = condition === false ? null : matchList(rule.selector, element);
      if (specificity === null) continue;
      if (condition === undefined || specificity === undefined) {
        undecided.add(rule);
        continue;
      }
      applied.add(rule);
      const { important, layer, order, property } = rule;
      const weight = [Number(important), important ? -layer.rank : layer.rank, specificity, order];
      const before = weights.get(property);
      const at = weight.findIndex((value, index) => value !== before?.[index]);
      if (before !== undefined && (weight[at] ?? 0) < (before[at] ?? 0)) continue;
      weights.set(property, weight);
      winners.set(property, rule);
    }
    return winners;
  };
  const pageOf = (state: State): Page => {
    const html = elementOf(state, "html", null);
    const above = cascade(html, state.device);
    const own = cascade(elementOf(state, "body", html), state.device);
    const outer = compute(above, registered, null);
    const find = compute(own, registered, outer);
    const scheme =
      state.forced ??
      schemeOf(own.get("color-scheme"), find, state.device) ??
      schemeOf(above.get("color-scheme"), outer, state.device) ??
      "light";
    const signature = wanted.map((item) => {
      const isName = item.startsWith("--");
      const { colour } = evaluate(isName ? `var(${item})` : item, find, scheme);
      if (colour !== null) return [colour.srgb, colour.opacity];
      const text = isName ? find(item).value : null;
      return [text, text !== null && /light-dark\(/i.test(text) ? scheme : ""];
    });
    return { state, find, scheme, signature: JSON.stringify(signature) };
  };

  const notes: string[] = [];
  const states = statesOf(rules, options.extra ?? []);
  const asksContrast = rules.some((rule) =>
    rule.conditions.some((condition) => /prefers-contrast/i.test(condition.text)),
  );
  const devices = DEVICES.filter((device) => asksContrast || !device.contrast);
  const pages = states.flatMap((marks) =>
    devices.map((device) => pageOf({ ...marks, device, forced: null })),
  );
  const usesLightDark = rules.some((rule) => /(?<![\w-])light-dark\(/i.test(rule.value));
  for (const scheme of ["light", "dark"] as const) {
    if (!usesLightDark || pages.some((page) => page.scheme === scheme)) continue;
    const word = scheme === "dark" ? DARK : LIGHT;
    const marked = states.filter((marks) => isMode(marks) && word.test(textOfMarks(marks)));
    for (const marks of marked.length > 0 ? marked : [{ html: [], body: [] }])
      pages.push(pageOf({ ...marks, device: { scheme, contrast: false }, forced: scheme }));
    notes.push(
      `no file read sets color-scheme: ${scheme}; the ${scheme} side of light-dark() was read as if one did`,
    );
  }

  const groups = [...Map.groupBy(pages, (page) => page.signature).values()];
  const titles = nameAll(groups);
  const themes = groups.flatMap((group, index): Theme[] => {
    const [page] = group;
    if (page === undefined) return [];
    const { find, scheme } = page;
    const tokens = new Map<string, Token>();
    for (const name of relevant) {
      const { value, reason, rule } = find(name);
      const reading =
        value === null ? { colour: null, reason } : evaluate(`var(${name})`, find, scheme);
      const { file = null, line = null } = rule ?? {};
      tokens.set(name, { name, value, ...reading, file, line });
    }
    return [
      {
        name: titles[index] ?? "",
        when: describeAll(group),
        scheme,
        tokens,
        evaluate: (expression) => evaluate(expression, find, scheme),
      },
    ];
  });

  // What applied in no state. A rule of a theme among them makes the report incomplete.
  const isUnread = (rule: Rule): boolean => {
    if (undecided.has(rule)) {
      const open = rule.conditions.filter((condition) =>
        DEVICES.some((device) => conditionHolds(condition, device) === undefined),
      );
      const asked = open.length === 0 ? [rule.selector] : open.map(({ text }) => text);
      return asked.some((text) => THEME_WORD.test(text));
    }
    if (rule.conditions.some(holdsNever)) return false;
    return splitList(rule.selector).some((complex) =>
      (compoundsOf(complex).at(-1)?.simples ?? []).some(
        (simple) => attributeOf(simple) !== null && THEME_WORD.test(simple),
      ),
    );
  };
  const idle = Object.groupBy(
    rules.filter((rule) => !applied.has(rule)),
    (rule) => (isUnread(rule) ? "unread" : "notChecked"),
  );
  const places = (list: readonly Rule[] = []): Place[] =>
    [...Map.groupBy(list, (rule) => `${rule.file}\n${rule.chain}`).values()].flatMap((group) => {
      const [first] = group;
      if (first === undefined) return [];
      const { file, line, chain } = first;
      return [{ file, line, rule: chain, tokens: [...new Set(group.map((r) => r.property))] }];
    });
  return {
    themes,
    unread: places(idle.unread),
    notChecked: places(idle.notChecked?.filter((rule) => rule.property !== "color-scheme")),
    notes,
  };
}
