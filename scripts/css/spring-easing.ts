#!/usr/bin/env bun
/**
 * Turns a spring (stiffness, damping, mass) into a CSS linear() easing and
 * its duration, printed as custom properties for the token file: --ease-<name>
 * with a cubic-bezier() for browsers without linear(), which overshoots at
 * most as much as the spring, --duration-<name>, and the zero that
 * --duration-<name> needs under prefers-reduced-motion.
 *
 *   bun spring-easing.ts <name> [--stiffness 300] [--damping 24] [--mass 1]
 *                        [--for large|small] [--error 0.005]
 *                        [--max-duration 2000] [--layer tokens|none] [--json]
 *   bun spring-easing.ts --presets [--json]
 *
 * <name>     a preset (press, slide, sink, pop, wobble, float), or a new name
 *            with --stiffness and --damping. With a preset, each of the three
 *            numbers given replaces that number of the preset.
 * --stiffness, --damping, --mass  the spring in the units of the usual spring
 *            libraries. A higher stiffness is faster, a higher damping
 *            overshoots less. The mass is 1 unless given.
 * --for      what moves. The exit code is then 1 when the spring overshoots
 *            more than the size allows: 2% for large, 20% for small.
 * --error    how far the printed curve may be from the spring at any time, as
 *            a part of the way, 0.0005 to 0.02. The spring counts as settled
 *            when it stays this close to its end. 0.005 is 1px on a way of 200px.
 * --max-duration  the longest settle time in ms that is accepted.
 * --layer    the layer to wrap the block in. Default: tokens. none: no layer.
 * --presets  list the presets with their numbers, and stop.
 * --json     print the numbers and the stops as JSON instead of CSS.
 *
 * What it promises about the printed curve:
 * 1. It is within --error of the spring at every time, also after its end.
 *    The stops lie close where the curve bends and far apart where it is
 *    straight. The first is 0, the last is 1.
 * 2. Every turning point is a stop, so the curve overshoots as much as the
 *    spring. An overshoot below --error is reported and not drawn.
 * 3. With a damping ratio of 1 or more it never falls and never passes 1.
 *
 * The size rule: the eye measures an overshoot in pixels, not in percent. A
 * large surface (a sheet, a dialog, a page) overshoots 1 to 2% at most; a
 * small mark (a check, a badge, a switch) may reach 10 to 20%.
 *
 * Not modelled: a start with a speed (the throw of a gesture), a change of
 * the target on the way (CSS starts the curve again from where the element
 * is, without its speed), a constant friction. These need a script that
 * moves the element.
 *
 * Exit codes:
 *   0  the easing is printed, and the overshoot fits --for when it is given
 *   1  the easing is printed, and it overshoots more than --for allows
 *   2  input error: a bad number or name, numbers too large or too small to
 *      calculate with, a name the token file uses already, a spring that settles after --max-duration, a spring that
 *      swings so often that the curve needs more than 100 stops
 *
 * Needs only Bun. It prints and changes nothing.
 */

const USAGE = `Usage: bun spring-easing.ts <name> [--stiffness 300] [--damping 24] [--mass 1] [--for large|small]
                            [--error 0.005] [--max-duration 2000] [--layer tokens|none] [--json]
       bun spring-easing.ts --presets [--json]

Prints a spring as --ease-<name> (linear() with a cubic-bezier() fallback) and
--duration-<name> for the token file. <name> is a preset, or any name with
--stiffness and --damping.

Examples:
  bun spring-easing.ts slide --for large
  bun spring-easing.ts pop --damping 30
  bun spring-easing.ts card --stiffness 260 --damping 28 --json

Exit codes: 0 printed, 1 printed and it overshoots more than --for allows, 2 input error.`;

class InputError extends Error {}

interface Spring {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}

interface Preset extends Spring {
  readonly feel: string;
}

const PRESETS: ReadonlyMap<string, Preset> = new Map([
  ["press", { stiffness: 700, damping: 45, mass: 1, feel: "a key: at once; buttons, menus" }],
  ["slide", { stiffness: 320, damping: 32, mass: 1, feel: "a drawer on rails; sheets, panels" }],
  ["sink", { stiffness: 220, damping: 32, mass: 1, feel: "into a cushion; dialogs, pages" }],
  ["pop", { stiffness: 520, damping: 27, mass: 1, feel: "a cork; badges, check marks" }],
  ["wobble", { stiffness: 380, damping: 19, mass: 1, feel: "a jelly; small playful marks" }],
  ["float", { stiffness: 90, damping: 20, mass: 1, feel: "a feather; slow, calm scenes" }],
]);

/** The names templates/css/tokens.css gives to its own easings and durations. */
const TAKEN = new Set(["fast", "normal", "slow", "out", "in-out"]);
const SIZE_LIMIT = { large: 0.02, small: 0.2 } as const;
type Size = keyof typeof SIZE_LIMIT;
const MAX_STOPS = 100;
const MAX_DURATION = 2000;
const LINE_WIDTH = 100;
/** Positions are printed as a percentage with two digits: the parts of the duration. */
const PARTS = 10_000;

interface Options extends Spring {
  readonly name: string;
  readonly size: Size | undefined;
  readonly error: number;
  readonly maxDuration: number;
  readonly layer: string | null;
  readonly json: boolean;
}

export interface Stop {
  /** The part of the way, 1 at the target. */
  readonly value: number;
  /** The time as a percentage of the duration. */
  readonly position: number;
}

export interface Easing {
  readonly dampingRatio: number;
  /** The time after which the spring stays within the error of its end. */
  readonly settleMs: number;
  /** The settle time in whole milliseconds, rounded up. */
  readonly durationMs: number;
  /** The highest value above 1, as a part of the way. */
  readonly overshoot: number;
  readonly stops: readonly Stop[];
}

const dampingRatio = ({ stiffness, damping, mass }: Spring): number =>
  damping / (2 * Math.sqrt(stiffness * mass));

/**
 * The way that is left at a time in seconds, 1 at the start: the closed
 * solution of m x'' + c x' + k (x - 1) = 0 from rest at x = 0.
 */
export function remaining(spring: Spring, time: number): number {
  const frequency = Math.sqrt(spring.stiffness / spring.mass);
  const ratio = dampingRatio(spring);
  const decay = ratio * frequency;
  if (ratio === 1) return Math.exp(-decay * time) * (1 + decay * time);
  const rate = frequency * Math.sqrt(Math.abs(ratio - 1) * (ratio + 1));
  if (ratio < 1)
    return (
      Math.exp(-decay * time) * (Math.cos(rate * time) + (decay / rate) * Math.sin(rate * time))
    );
  const fast = decay + rate;
  const slow = frequency ** 2 / fast;
  return (fast * Math.exp(-slow * time) - slow * Math.exp(-fast * time)) / (fast - slow);
}

/** Where a function that falls from above 0 at `low` to below 0 at `high` crosses 0. */
function crossing(falling: (at: number) => number, low: number, high: number): number {
  let [from, to] = [low, high];
  for (let step = 0; step < 200 && to - from > 1e-12 * to; step += 1) {
    const middle = (from + to) / 2;
    if (falling(middle) > 0) from = middle;
    else to = middle;
  }
  return to;
}

/** Seconds between two turning points; Infinity for a spring that does not swing. */
function halfSwing(spring: Spring): number {
  const ratio = dampingRatio(spring);
  if (ratio >= 1) return Infinity;
  return Math.PI / Math.sqrt((spring.stiffness / spring.mass) * (1 - ratio) * (1 + ratio));
}

/** The highest value above 1: at the first turning point. */
function overshootOf(spring: Spring): number {
  const ratio = dampingRatio(spring);
  return ratio >= 1 ? 0 : Math.exp((-ratio * Math.PI) / Math.sqrt((1 - ratio) * (1 + ratio)));
}

/** The time in seconds after which the spring stays within `error` of its end. */
function settleTime(spring: Spring, error: number): number {
  const half = halfSwing(spring);
  if (half === Infinity) {
    let high = 1 / Math.sqrt(spring.stiffness / spring.mass);
    while (remaining(spring, high) > error && high < 1e9) high *= 2;
    return crossing((time) => remaining(spring, time) - error, 0, high);
  }
  // The swing n is overshoot^n high. Between the last one above the error and the next it falls once.
  const swings = Math.max(1, Math.ceil(Math.log(error) / Math.log(overshootOf(spring))));
  const sign = swings % 2 === 1 ? 1 : -1;
  return crossing(
    (time) => sign * remaining(spring, time) - error,
    (swings - 1) * half,
    swings * half,
  );
}

const round = (value: number, places = 4): number => Number(value.toFixed(places)) + 0;

/**
 * The stops of the curve. Every segment is checked against the closed
 * solution with the numbers that are printed, so rounding cannot break the
 * promise. Undefined when more than MAX_STOPS are needed.
 */
function stopsOf(spring: Spring, duration: number, error: number): Stop[] | undefined {
  const at = (part: number): number => 1 - remaining(spring, (part / PARTS) * duration);
  const value = (part: number): number => (part === PARTS ? 1 : round(at(part)));
  const fits = (from: number, to: number): boolean => {
    const [start, end] = [value(from), value(to)];
    const samples = 64;
    for (let index = 0; index <= samples; index += 1) {
      const share = index / samples;
      const line = start + (end - start) * share;
      if (Math.abs(line - at(from + (to - from) * share)) > error + 1e-9) return false;
    }
    return true;
  };
  const half = halfSwing(spring);
  const knots: number[] = [];
  for (let turn = half; turn < duration && knots.length <= MAX_STOPS; turn += half) {
    const part = Math.round((turn / duration) * PARTS);
    if (part > (knots.at(-1) ?? 0) && part < PARTS) knots.push(part);
  }
  knots.push(PARTS);

  const parts = [0];
  let from = 0;
  for (const knot of knots) {
    while (from < knot) {
      if (parts.length >= MAX_STOPS) return undefined;
      // The longest segment that fits: `good` fits, `bad` does not.
      let good = fits(from, knot) ? knot : from;
      let bad = knot;
      while (good < knot && bad - good > 1) {
        const middle = Math.floor((good + bad) / 2);
        if (fits(from, middle)) good = middle;
        else bad = middle;
      }
      if (good === from) return undefined;
      parts.push(good);
      from = good;
    }
  }
  return parts.map((part) => ({ value: value(part), position: part / (PARTS / 100) }));
}

/** The easing of a spring, or an InputError that says why there is none. */
export function easingOf(spring: Spring, error: number, maxDuration: number): Easing {
  const ratio = dampingRatio(spring);
  const settle = settleTime(spring, error) * 1000;
  const extreme = "the numbers of the spring are too large or too small to calculate with";
  // A frequency that is too large leaves a finite time, and no value at that time.
  const isKnown = Number.isFinite(settle) && Number.isFinite(remaining(spring, settle / 1000));
  if (!(Number.isFinite(ratio) && ratio > 0 && isKnown)) throw new InputError(extreme);
  if (settle > maxDuration) {
    const advice =
      ratio > 1.2
        ? "it creeps to its end: lower the damping or raise the stiffness"
        : ratio < 0.3
          ? "it swings for a long time: raise the damping"
          : "it is slow: raise the stiffness, and the damping with it";
    throw new InputError(
      `the spring settles after ${Math.ceil(settle)}ms, the limit is ${maxDuration}ms (--max-duration); with a damping ratio of ${round(ratio, 3)} ${advice}`,
    );
  }
  const durationMs = Math.max(1, Math.ceil(settle));
  // Turning points closer than the printed positions: there may be more than can be walked through.
  if (halfSwing(spring) * 1000 * PARTS < durationMs) throw new InputError(extreme);
  const stops = stopsOf(spring, durationMs / 1000, error);
  if (stops === undefined)
    throw new InputError(
      `the curve needs more than ${MAX_STOPS} stops to stay within ${error} of the spring; with a damping ratio of ${round(ratio, 3)} it swings too often: raise the damping`,
    );
  return {
    dampingRatio: ratio,
    settleMs: settle,
    durationMs,
    overshoot: overshootOf(spring),
    stops,
  };
}

/** `0`, `0.12 4.5%`, `1`: the first and the last stop stand at 0% and 100% without saying so. */
function stopTexts(stops: readonly Stop[]): string[] {
  return stops.map(({ value, position }) =>
    position === 0 || position === 100 ? `${value}` : `${value} ${position}%`,
  );
}

/** The declaration of the curve, broken into lines where the formatter of the skill breaks it. */
function curveLines(o: Options, stops: readonly Stop[]): string[] {
  const items = stopTexts(stops);
  const line = `    --ease-${o.name}: linear(${items.join(", ")});`;
  if (line.length + (o.layer === null ? 0 : 2) <= LINE_WIDTH) return [line];
  return [
    `    --ease-${o.name}: linear(`,
    ...items.map((item, index) => `      ${item}${index === items.length - 1 ? "" : ","}`),
    "    );",
  ];
}

/** The highest value of cubic-bezier(0.34, y, 0.64, 1). */
function bezierPeak(y: number): number {
  let peak = 1;
  for (let step = 0; step <= 1000; step += 1) {
    const s = step / 1000;
    peak = Math.max(peak, 3 * (1 - s) ** 2 * s * y + 3 * (1 - s) * s ** 2 + s ** 3);
  }
  return peak;
}

/** For browsers without linear(): a curve that arrives, with one overshoot, never higher than the spring's. */
function fallbackOf(overshoot: number, error: number): string {
  if (overshoot <= error) return "cubic-bezier(0.22, 1, 0.36, 1)";
  const y = crossing((high) => 1 + overshoot - bezierPeak(high), 1, 10);
  // Rounded down: rounded up, a spring that just fits --for would not fit here.
  return `cubic-bezier(0.34, ${Math.floor(y * 100) / 100}, 0.64, 1)`;
}

function parseOptions(argv: readonly string[]): Options {
  let name: string | undefined;
  let size: Size | undefined;
  let layer: string | null = "tokens";
  let json = false;
  const numbers = new Map<string, number>();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    const value = argv[index + 1];
    switch (flag) {
      case "--stiffness":
      case "--damping":
      case "--mass":
      case "--error":
      case "--max-duration": {
        const parsed = Number(value);
        if (value === undefined || value.trim() === "" || !Number.isFinite(parsed) || parsed <= 0)
          throw new InputError(`${flag} needs a positive number`);
        numbers.set(flag, parsed);
        index += 1;
        break;
      }
      case "--for":
        if (value !== "large" && value !== "small")
          throw new InputError("--for needs large or small");
        size = value;
        index += 1;
        break;
      case "--layer":
        if (value === undefined || !/^[a-z][\w-]*$/.test(value))
          throw new InputError("--layer needs a layer name or none");
        layer = value === "none" ? null : value;
        index += 1;
        break;
      case "--json":
        json = true;
        break;
      default:
        if (flag.startsWith("-")) throw new InputError(`unknown option ${flag}`);
        if (name !== undefined) throw new InputError(`two names: ${name} and ${flag}`);
        name = flag;
    }
  }
  if (name === undefined) throw new InputError("a name is needed: a preset or a new one");
  if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(name))
    throw new InputError(`the name "${name}" needs lower-case letters, digits and single hyphens`);
  if (TAKEN.has(name))
    throw new InputError(`the token file has --ease-${name} or --duration-${name}: take another`);
  const preset = PRESETS.get(name);
  const stiffness = numbers.get("--stiffness") ?? preset?.stiffness;
  const damping = numbers.get("--damping") ?? preset?.damping;
  if (stiffness === undefined || damping === undefined)
    throw new InputError(
      `${name} is no preset (${[...PRESETS.keys()].join(", ")}): give --stiffness and --damping`,
    );
  const error = numbers.get("--error") ?? 0.005;
  if (error < 0.0005 || error > 0.02) throw new InputError("--error must be 0.0005 to 0.02");
  return {
    name,
    size,
    layer,
    json,
    error,
    stiffness,
    damping,
    mass: numbers.get("--mass") ?? preset?.mass ?? 1,
    maxDuration: numbers.get("--max-duration") ?? MAX_DURATION,
  };
}

const percent = (part: number): string => `${round(part * 100, 2)}%`;

/** What the size rule says about an overshoot, for the reader of the token file. */
function sizeAdvice(overshoot: number): string {
  if (overshoot <= SIZE_LIMIT.large) return "for every size";
  if (overshoot <= SIZE_LIMIT.small) return "for small marks only, not for a large surface";
  return "too much for every size";
}

function printCss(o: Options, easing: Easing): void {
  const { dampingRatio: ratio, durationMs, overshoot, stops } = easing;
  const longer = o.maxDuration === MAX_DURATION ? "" : ` --max-duration ${o.maxDuration}`;
  const flags = `${o.name} --stiffness ${o.stiffness} --damping ${o.damping} --mass ${o.mass} --error ${o.error}${longer}`;
  const block = [
    ":root {",
    `  --ease-${o.name}: ${fallbackOf(overshoot, o.error)};`,
    `  --duration-${o.name}: ${durationMs}ms;`,
    "}",
    "",
    "@supports (transition-timing-function: linear(0, 1)) {",
    "  :root {",
    ...curveLines(o, stops),
    "  }",
    "}",
    "",
    "@media (prefers-reduced-motion: reduce) {",
    "  :root {",
    `    --duration-${o.name}: 0s;`,
    "  }",
    "}",
  ];
  const lines = [
    `/* Generated by scripts/css/spring-easing.ts ${flags}`,
    ` * SUBJECT: the flags. Change them and generate again; never edit a value by hand.`,
    ` * Damping ratio ${round(ratio, 3)}, settles in ${durationMs}ms, overshoots ${percent(overshoot)}: ${sizeAdvice(overshoot)}.`,
    ` * Reading: references/css/motion.md */`,
    ...(o.layer === null
      ? block
      : [`@layer ${o.layer} {`, ...block.map((line) => (line === "" ? "" : `  ${line}`)), "}"]),
  ];
  console.log(lines.join("\n"));
}

function printPresets(json: boolean): void {
  const rows = [...PRESETS].map(([name, { feel, ...spring }]) => {
    const { dampingRatio: ratio, durationMs, overshoot } = easingOf(spring, 0.005, Infinity);
    return {
      name,
      ...spring,
      feel,
      dampingRatio: round(ratio),
      durationMs,
      overshoot: round(overshoot),
    };
  });
  if (json) console.log(JSON.stringify(rows, null, 2));
  else
    for (const row of rows)
      console.log(
        `${row.name.padEnd(7)} stiffness ${row.stiffness}, damping ${row.damping}: ${row.durationMs}ms, overshoots ${percent(row.overshoot)}; ${row.feel}`,
      );
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  if (argv.includes("--presets")) {
    const other = argv.find((flag) => flag !== "--presets" && flag !== "--json");
    if (other !== undefined) throw new InputError(`--presets takes no ${other}`);
    printPresets(argv.includes("--json"));
    return 0;
  }
  const options = parseOptions(argv);
  const easing = easingOf(options, options.error, options.maxDuration);
  const { name, stiffness, damping, mass, error, size } = options;
  const limit = size === undefined ? undefined : SIZE_LIMIT[size];
  if (options.json)
    console.log(
      JSON.stringify(
        {
          name,
          spring: { stiffness, damping, mass },
          error,
          dampingRatio: easing.dampingRatio,
          settleMs: easing.settleMs,
          durationMs: easing.durationMs,
          overshoot: easing.overshoot,
          sizeAdvice: sizeAdvice(easing.overshoot),
          ...(size === undefined ? {} : { for: size, overshootLimit: limit }),
          ease: `linear(${stopTexts(easing.stops).join(", ")})`,
          fallback: fallbackOf(easing.overshoot, error),
          stops: easing.stops,
        },
        null,
        2,
      ),
    );
  else printCss(options, easing);
  if (limit === undefined || easing.overshoot <= limit) return 0;
  console.error(
    `size rule: ${name} overshoots ${percent(easing.overshoot)}, a ${size} surface at most ${percent(limit)}; raise --damping`,
  );
  return 1;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`input error: ${error.message}\n\n${USAGE}`);
      process.exit(2);
    }
    throw error;
  }
}
