/**
 * Laws of scripts/css/spring-easing.ts.
 *
 * Statements:
 *   S1  For every spring, the closed solution the script calculates with is
 *       what a numeric integration of the same spring gives, at every time.
 *   S2  For every spring that gets a curve, the printed curve is within the
 *       error of the integrated spring at every time, also after its end; it
 *       starts at 0, ends at 1, and its stops move forward.
 *   S3  The overshoot that is reported is the highest point of the integrated
 *       spring, and of the printed curve when it is larger than the error. The
 *       cubic-bezier() for old browsers overshoots as much, and never more.
 *   S4  With a damping ratio of 1 or more the overshoot is 0 and the curve
 *       never falls and never passes 1.
 *   S5  The settle time is the first after which the spring stays within the
 *       error, and at the same damping ratio a stiffer spring settles sooner.
 *   S6  A stop is there because it is needed: without it the curve breaks the
 *       error, or it is a turning point.
 *   S7  A spring that settles after the limit, or needs too many stops, is an
 *       input error with the reason, and so are numbers that leave no value to
 *       calculate with, however large: the script always ends. No curve is cut off.
 *   S8  The block that is printed holds the same curve as the JSON, stops under
 *       reduced motion, and passes the two audits of the topic, alone and
 *       behind the token file of the skill.
 *
 * Run from a scratch project that has fast-check installed:
 *   cp -r <skill>/tests . && SKILL_ROOT=<skill> bun test tests/spring-easing.test.ts
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

const SKILL = resolve(process.env["SKILL_ROOT"] ?? join(import.meta.dir, ".."));
const script = (name: string): string => join(SKILL, "scripts/css", name);
const scratch = mkdtempSync(join(process.cwd(), ".spring-easing-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

interface Spring {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
}
interface Stop {
  readonly value: number;
  readonly position: number;
}
interface Easing {
  readonly dampingRatio: number;
  readonly settleMs: number;
  readonly durationMs: number;
  readonly overshoot: number;
  readonly stops: readonly Stop[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function numberIn(from: Record<string, unknown>, key: string): number {
  const value = from[key];
  if (typeof value !== "number" || !Number.isFinite(value)) throw new Error(`no number ${key}`);
  return value;
}
/** The result of the script, from its function or its JSON, checked field by field. */
function easingFrom(value: unknown): Easing {
  if (!isRecord(value) || !Array.isArray(value["stops"])) throw new Error("no easing");
  const stops = value["stops"].map((stop: unknown) => {
    if (!isRecord(stop)) throw new Error("no stop");
    return { value: numberIn(stop, "value"), position: numberIn(stop, "position") };
  });
  return {
    dampingRatio: numberIn(value, "dampingRatio"),
    settleMs: numberIn(value, "settleMs"),
    durationMs: numberIn(value, "durationMs"),
    overshoot: numberIn(value, "overshoot"),
    stops,
  };
}

let module: Record<string, unknown> = {};
beforeAll(async () => {
  const loaded: unknown = await import(script("spring-easing.ts"));
  if (!isRecord(loaded)) throw new Error("the script exports nothing");
  module = loaded;
});
function call(name: string, ...args: readonly unknown[]): unknown {
  const value = module[name];
  if (typeof value !== "function") throw new Error(`the script exports no function ${name}`);
  return Reflect.apply(value, undefined, args);
}
/** The curve, or undefined when the script refuses the spring because it swings too often. */
function easingOf(spring: Spring, error: number): Easing | undefined {
  try {
    return easingFrom(call("easingOf", spring, error, Infinity));
  } catch (refusal) {
    if (refusal instanceof Error && refusal.message.includes("stops")) return undefined;
    throw refusal;
  }
}

function run(name: string, args: readonly string[]) {
  const result = spawnSync("bun", [script(name), ...args], {
    encoding: "utf8",
    cwd: scratch,
    timeout: 30_000,
  });
  return { code: result.status, out: result.stdout, err: result.stderr };
}

/** The spring at equal steps from 0 to `until` seconds, by the classic Runge-Kutta method. */
function integrate(spring: Spring, until: number, steps: number): number[] {
  const { stiffness, damping, mass } = spring;
  const pull = (x: number, v: number): number => (stiffness * (1 - x) - damping * v) / mass;
  const fastest = damping / mass + Math.sqrt(stiffness / mass);
  const inner = Math.max(1, Math.ceil(((until / steps) * fastest) / 0.02));
  const h = until / steps / inner;
  let [x, v] = [0, 0];
  const values = [0];
  for (let step = 0; step < steps; step += 1) {
    for (let part = 0; part < inner; part += 1) {
      const [v1, a1] = [v, pull(x, v)];
      const [v2, a2] = [v + (h / 2) * a1, pull(x + (h / 2) * v1, v + (h / 2) * a1)];
      const [v3, a3] = [v + (h / 2) * a2, pull(x + (h / 2) * v2, v + (h / 2) * a2)];
      const [v4, a4] = [v + h * a3, pull(x + h * v3, v + h * a3)];
      x += (h / 6) * (v1 + 2 * v2 + 2 * v3 + v4);
      v += (h / 6) * (a1 + 2 * a2 + 2 * a3 + a4);
    }
    values.push(x);
  }
  return values;
}

/** What a browser shows at a percentage of the duration: straight lines, and rest at the end. */
function shown(stops: readonly Stop[], position: number): number {
  const next = stops.findIndex((stop) => stop.position >= position);
  if (next === -1) return stops.at(-1)?.value ?? NaN;
  const [from, to] = [stops[Math.max(0, next - 1)], stops[next]];
  if (from === undefined || to === undefined) return NaN;
  if (from === to) return to.value;
  const share = (position - from.position) / (to.position - from.position);
  return from.value + (to.value - from.value) * share;
}

/** The largest distance between the curve and the integrated spring, up to 1.5 durations. */
function distance(spring: Spring, easing: Easing): number {
  const steps = 1500;
  const values = integrate(spring, (1.5 * easing.durationMs) / 1000, steps);
  return Math.max(
    ...values.map((value, step) => Math.abs(value - shown(easing.stops, (150 * step) / steps))),
  );
}

const springWith = (frequency: number, ratio: number, mass: number): Spring => ({
  stiffness: mass * frequency ** 2,
  damping: 2 * ratio * mass * frequency,
  mass,
});
const real = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const ratios = fc.oneof(
  real(0.08, 1),
  real(1, 8),
  // Where the three forms of the solution meet.
  fc.constantFrom(1, 1 - 1e-15, 1 + 1e-15, 1 - 1e-9, 1 + 1e-9, 1 - 1e-5, 1 + 1e-5, 0.999, 1.001),
);
const springs = fc
  .tuple(real(3, 80), ratios, real(0.1, 10))
  .map(([frequency, ratio, mass]) => springWith(frequency, ratio, mass));
const errors = fc.constantFrom(0.0005, 0.002, 0.005, 0.02);
/** The rounding of the printed values, and what the samples of the check can miss. */
const ROUNDING = 1e-4;

test("S1: the closed solution is what the integration gives", async () => {
  await fc.assert(
    fc.property(springs, (spring) => {
      const until = 12 / Math.sqrt(spring.stiffness / spring.mass);
      const values = integrate(spring, until, 200);
      for (const [step, value] of values.entries()) {
        const left = call("remaining", spring, (until * step) / 200);
        expect(Math.abs(1 - Number(left) - value)).toBeLessThan(1e-6);
      }
    }),
    { numRuns: 150 },
  );
});

test("S2: the curve is within the error of the spring at every time", async () => {
  let curves = 0;
  await fc.assert(
    fc.property(springs, errors, (spring, error) => {
      const easing = easingOf(spring, error);
      if (easing === undefined) return;
      curves += 1;
      expect(distance(spring, easing)).toBeLessThan(error + ROUNDING);
      expect(easing.stops[0]).toEqual({ value: 0, position: 0 });
      expect(easing.stops.at(-1)).toEqual({ value: 1, position: 100 });
      const positions = easing.stops.map((stop) => stop.position);
      expect(positions.every((at, index) => index === 0 || at > (positions[index - 1] ?? 0))).toBe(
        true,
      );
    }),
    { numRuns: 200 },
  );
  expect(curves).toBeGreaterThan(150);
});

test("S3: the overshoot is the one of the spring, of the curve and of the fallback", async () => {
  await fc.assert(
    fc.property(springs, (spring) => {
      const easing = easingOf(spring, 0.005);
      if (easing === undefined) return;
      const highest = Math.max(...integrate(spring, easing.durationMs / 500, 4000)) - 1;
      expect(Math.abs(easing.overshoot - Math.max(0, highest))).toBeLessThan(ROUNDING);
      const drawn = Math.max(...easing.stops.map((stop) => stop.value)) - 1;
      if (easing.overshoot > 0.005)
        expect(Math.abs(easing.overshoot - drawn)).toBeLessThan(2 * ROUNDING);
    }),
    { numRuns: 100 },
  );
  // The last one fits a large surface by a hair.
  for (const [stiffness, damping] of [
    ["520", "8"],
    ["520", "19"],
    ["520", "30"],
    ["100", "15.6"],
  ] as const) {
    const flags = ["card", "--stiffness", stiffness, "--damping", damping, "--json"];
    const { out } = run("spring-easing.ts", flags);
    const json: unknown = JSON.parse(out);
    const y = isRecord(json) ? /0\.34, ([\d.]+), 0\.64, 1\)/.exec(String(json["fallback"])) : null;
    const peak = Math.max(
      ...Array.from({ length: 1001 }, (_, step) => {
        const s = step / 1000;
        return 3 * (1 - s) ** 2 * s * Number(y?.[1]) + 3 * (1 - s) * s ** 2 + s ** 3;
      }),
    );
    const { overshoot } = easingFrom(json);
    expect(Math.abs(peak - 1 - overshoot)).toBeLessThan(0.005);
    expect(peak - 1).toBeLessThanOrEqual(overshoot);
  }
});

test("S4: a spring with a damping ratio of 1 or more arrives without passing its end", async () => {
  await fc.assert(
    fc.property(real(3, 80), fc.oneof(fc.constant(1), real(1, 8)), real(0.1, 10), (f, z, m) => {
      const easing = easingOf(springWith(f, z * (1 + 1e-12), m), 0.005);
      if (easing === undefined) throw new Error("refused");
      expect(easing.overshoot).toBe(0);
      const values = easing.stops.map((stop) => stop.value);
      expect(values.every((v, index) => v <= 1 && v >= (values[index - 1] ?? 0))).toBe(true);
    }),
    { numRuns: 200 },
  );
});

test("S5: the settle time is the first one, and shorter for a stiffer spring", async () => {
  await fc.assert(
    fc.property(springs, errors, real(1.05, 9), (spring, error, factor) => {
      const easing = easingOf(spring, error);
      if (easing === undefined) return;
      const settle = easing.settleMs / 1000;
      const left = (time: number): number => Math.abs(Number(call("remaining", spring, time)));
      expect(left(settle * (1 - 1e-6))).toBeGreaterThan(error);
      for (let step = 0; step <= 400; step += 1)
        expect(left(settle * (1 + step / 100))).toBeLessThanOrEqual(error * (1 + 1e-6));
      expect(easing.durationMs).toBe(Math.max(1, Math.ceil(easing.settleMs)));
      const stiffer = easingOf(
        {
          ...spring,
          stiffness: spring.stiffness * factor,
          damping: spring.damping * Math.sqrt(factor),
        },
        error,
      );
      expect(stiffer?.dampingRatio).toBeCloseTo(easing.dampingRatio, 9);
      expect(stiffer?.settleMs).toBeLessThan(easing.settleMs);
    }),
    { numRuns: 100 },
  );
});

test("S6: no stop can be left out", async () => {
  await fc.assert(
    fc.property(springs, (spring) => {
      const easing = easingOf(spring, 0.005);
      if (easing === undefined) return;
      const { stops } = easing;
      for (let index = 1; index < stops.length - 1; index += 1) {
        const [before, here, after] = [stops[index - 1], stops[index], stops[index + 1]];
        if (before === undefined || here === undefined || after === undefined) continue;
        const turns = (here.value - before.value) * (after.value - here.value) <= 0;
        if (turns) continue;
        // The straight line over the gap, against the spring, between the two neighbours only:
        // elsewhere the curve uses the whole error already.
        const gap = Array.from({ length: 401 }, (_, step) => {
          const position = before.position + ((after.position - before.position) * step) / 400;
          const time = ((position / 100) * easing.durationMs) / 1000;
          const spot = 1 - Number(call("remaining", spring, time));
          return Math.abs(shown([before, after], position) - spot);
        });
        // Where the curve changes its bend, a longer segment can fit again by a hair.
        expect(Math.max(...gap)).toBeGreaterThan(0.0048);
      }
    }),
    { numRuns: 60 },
  );
});

test("S7: what has no honest curve is an input error with its reason", () => {
  const refused: readonly (readonly [string, RegExp])[] = [
    ["--stiffness 1 --damping 100", /settles after 529\d{3}ms.*lower the damping/],
    ["--stiffness 5000 --damping 1", /settles after \d+ms.*raise the damping/],
    ["--stiffness 100000 --damping 10", /more than 100 stops.*raise the damping/],
    ["--stiffness 5000 --damping 1 --max-duration 60000", /more than 100 stops/],
    ["--stiffness 10 --damping 6", /settles after \d+ms.*raise the stiffness/],
    ["--stiffness 300 --damping 24 --max-duration 100", /limit is 100ms/],
    ["--stiffness 1e308 --damping 1 --mass 1e308", /too large or too small/],
    // A frequency that is infinite, with a swing and without one; and one that is only enormous.
    ["--stiffness 1e300 --damping 1e140 --mass 1e-20", /too large or too small/],
    ["--stiffness 1e300 --damping 1e150 --mass 1e-20", /too large or too small/],
    ["--stiffness 1e300 --damping 1.7e308", /too large or too small/],
    ["--stiffness 1e200 --damping 1e100", /too large or too small/],
    ["--stiffness 1e24 --damping 20", /too large or too small/],
  ];
  for (const [flags, reason] of refused) {
    const { code, out, err } = run("spring-easing.ts", ["card", ...flags.split(" ")]);
    expect([flags, code, out]).toEqual([flags, 2, ""]);
    expect(err).toMatch(reason);
  }
  // The slow one gets its curve when the limit allows it, without a jump at the end.
  const slow = "slow-one --stiffness 1 --damping 100 --max-duration 600000 --json".split(" ");
  const { code, out } = run("spring-easing.ts", slow);
  expect(code).toBe(0);
  const last = easingFrom(JSON.parse(out)).stops.at(-2);
  expect(last?.value).toBeGreaterThan(0.95);
});

test("the exit codes, the names and the options", () => {
  const code = (args: string): number | null =>
    run("spring-easing.ts", args.split(" ").filter(Boolean)).code;
  const table: Readonly<Record<string, number>> = {
    "--help": 0,
    "--presets": 0,
    "--presets --json": 0,
    pop: 0,
    "slide --for large": 0,
    "pop --for small": 0,
    "pop --for large": 1,
    "pop --damping 8 --for small": 1,
    "card --stiffness 300 --damping 24 --layer none": 0,
    "": 2,
    card: 2,
    "card --stiffness 300": 2,
    "pop slide": 2,
    "fast --stiffness 300 --damping 24": 2,
    "in-out --stiffness 300 --damping 24": 2,
    "Pop --stiffness 300 --damping 24": 2,
    "a}b --stiffness 300 --damping 24": 2,
    "pop --stiffness": 2,
    "pop --stiffness 0": 2,
    "pop --damping -1": 2,
    "pop --mass x": 2,
    "pop --error 0.5": 2,
    "pop --for page": 2,
    "pop --layer }": 2,
    "pop --points 9": 2,
    "--presets pop": 2,
  };
  expect(Object.fromEntries(Object.keys(table).map((args) => [args, code(args)]))).toEqual(table);
  const { err } = run("spring-easing.ts", ["pop", "--for", "large"]);
  expect(err).toContain("size rule: pop overshoots 9.95%");
});

test("S8: the printed block", () => {
  const listed: unknown = JSON.parse(run("spring-easing.ts", ["--presets", "--json"]).out);
  if (!Array.isArray(listed)) throw new Error("no presets");
  const names = listed.map((preset: unknown) => (isRecord(preset) ? String(preset["name"]) : ""));
  expect(names.length).toBeGreaterThan(3);
  const tokens = readFileSync(join(SKILL, "templates/css/tokens.css"), "utf8");
  for (const [index, name] of names.entries()) {
    const css = run("spring-easing.ts", [name]).out;
    const json = easingFrom(JSON.parse(run("spring-easing.ts", [name, "--json"]).out));
    const flat = css.replace(/\s+/g, " ").replaceAll("( ", "(").replaceAll(" )", ")");

    const curve =
      /@supports \(transition-timing-function: linear\(0, 1\)\) \{ :root \{ --ease-([\w-]+): linear\(([^)]+)\); \} \}/.exec(
        flat,
      );
    expect(curve?.[1]).toBe(name);
    const items = (curve?.[2] ?? "").split(", ").map((item) => item.split(" "));
    const stops = items.map(([value, position], at) => ({
      value: Number(value),
      position: position === undefined ? (at === 0 ? 0 : 100) : Number(position.replace("%", "")),
    }));
    expect(stops).toEqual([...json.stops]);
    expect(flat).toMatch(/@layer tokens \{ :root \{ --ease-[\w-]+: cubic-bezier\([^)]+\);/);
    expect(flat).toContain(`--duration-${name}: ${json.durationMs}ms; }`);
    expect(flat).toContain(
      `@media (prefers-reduced-motion: reduce) { :root { --duration-${name}: 0s; } }`,
    );

    const use = `.a{transition:translate var(--duration-${name}) var(--ease-${name})}`;
    for (const [part, text] of [css, `${tokens}\n${css}`].entries()) {
      const dir = join(scratch, `${index}-${part}`);
      mkdirSync(dir);
      writeFileSync(join(dir, "tokens.css"), `@layer tokens, components;\n${text}`);
      writeFileSync(join(dir, "a.css"), `@layer components{${use}}`);
      const audit = run("css-audit.ts", [dir, "--fail-on", "warning"]);
      expect([audit.code, audit.out]).toEqual([0, "2 file(s), 0 error(s), 0 warning(s)\n"]);
      expect(run("baseline-check.ts", [dir]).code).toBe(0);
    }
  }
});
