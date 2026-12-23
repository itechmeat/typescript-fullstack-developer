#!/usr/bin/env bun
/**
 * Prints a fluid type and space scale as CSS custom properties: one clamp()
 * per step, rem bounds and a rem + vw (or cqi) slope, so the sizes follow
 * the reader's font size and grow with the room without one breakpoint.
 * Each type step is checked against the zoom limit: a fluid font size whose
 * largest value is more than 2.5 times its smallest cannot always reach
 * 200% when the reader zooms to 500% (WCAG 1.4.4).
 *
 *   bun fluid-scale.ts [--min-width 360] [--max-width 1280]
 *                      [--min-size 16] [--max-size 18]
 *                      [--min-ratio 1.2] [--max-ratio 1.25]
 *                      [--steps -2..5] [--space 3xs:0.25,2xs:0.5,...]
 *                      [--unit vw|cqi] [--layer tokens|none] [--json]
 *
 * --min-width, --max-width  the viewport (or container) widths in px between
 *            which the sizes grow. Below and above, they stay at the bounds.
 * --min-size, --max-size  step 0 in px at those widths (16 = 1rem).
 * --min-ratio, --max-ratio  the type scale ratio at those widths. A larger
 *            ratio on wide screens gives headings more contrast there.
 * --steps    the type steps, as a range "from..to". Step 0 is the body size.
 * --space    the space tokens, as name:multiple of step 0, comma separated.
 *            Default: 3xs:0.25,2xs:0.5,xs:0.75,s:1,m:1.5,l:2,xl:3,2xl:4,3xl:6
 * --unit     vw (default) for a page scale, cqi for a scale that follows
 *            the nearest container (the viewport where there is none).
 * --layer    the layer to wrap the block in. Default: tokens. none: no layer.
 * --json     print the steps as JSON instead of CSS.
 *
 * Exit codes:
 *   0  the scale is printed and every type step passes the zoom limit
 *   1  the scale is printed and at least one type step breaks the limit
 *      (named on stderr)
 *   2  input error: a bad number, a bad range, --min-width not below
 *      --max-width, sizes that would shrink as the room grows
 *
 * Needs only Bun. It prints and changes nothing.
 */

const USAGE = `Usage: bun fluid-scale.ts [--min-width 360] [--max-width 1280] [--min-size 16] [--max-size 18]
                         [--min-ratio 1.2] [--max-ratio 1.25] [--steps -2..5]
                         [--space 3xs:0.25,2xs:0.5,xs:0.75,s:1,m:1.5,l:2,xl:3,2xl:4,3xl:6]
                         [--unit vw|cqi] [--layer tokens|none] [--json]

Prints a fluid type and space scale (clamp() custom properties) and checks
every type step against the zoom limit of WCAG 1.4.4.

Examples:
  bun fluid-scale.ts > src/styles/fluid.css
  bun fluid-scale.ts --min-size 17 --max-size 20 --steps -1..6
  bun fluid-scale.ts --unit cqi --layer none --json

Exit codes: 0 printed and within the zoom limit, 1 a type step breaks it, 2 input error.`;

class InputError extends Error {}

interface Options {
  minWidth: number;
  maxWidth: number;
  minSize: number;
  maxSize: number;
  minRatio: number;
  maxRatio: number;
  from: number;
  to: number;
  space: { name: string; multiple: number }[];
  unit: "vw" | "cqi";
  layer: string | null;
  json: boolean;
}

interface Step {
  readonly name: string;
  readonly kind: "type" | "space";
  readonly minPx: number;
  readonly maxPx: number;
  readonly value: string;
  readonly zoomRatio: number;
}

const ZOOM_LIMIT = 2.5;

function parseOptions(argv: readonly string[]): Options {
  const options: Options = {
    minWidth: 360,
    maxWidth: 1280,
    minSize: 16,
    maxSize: 18,
    minRatio: 1.2,
    maxRatio: 1.25,
    from: -2,
    to: 5,
    space: parseSpace("3xs:0.25,2xs:0.5,xs:0.75,s:1,m:1.5,l:2,xl:3,2xl:4,3xl:6"),
    unit: "vw",
    layer: "tokens",
    json: false,
  };
  const number = (flag: string, value: string | undefined): number => {
    const parsed = Number(value);
    if (value === undefined || value.trim() === "" || !Number.isFinite(parsed) || parsed <= 0)
      throw new InputError(`${flag} needs a positive number`);
    return parsed;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    const value = argv[index + 1];
    switch (flag) {
      case "--min-width":
        options.minWidth = number(flag, value);
        index += 1;
        break;
      case "--max-width":
        options.maxWidth = number(flag, value);
        index += 1;
        break;
      case "--min-size":
        options.minSize = number(flag, value);
        index += 1;
        break;
      case "--max-size":
        options.maxSize = number(flag, value);
        index += 1;
        break;
      case "--min-ratio":
        options.minRatio = number(flag, value);
        index += 1;
        break;
      case "--max-ratio":
        options.maxRatio = number(flag, value);
        index += 1;
        break;
      case "--steps": {
        const match = /^(-?\d+)\.\.(-?\d+)$/.exec(value ?? "");
        if (match === null) throw new InputError("--steps needs a range like -2..5");
        options.from = Number(match[1]);
        options.to = Number(match[2]);
        if (options.from > 0 || options.to < 0 || options.from > options.to)
          throw new InputError("--steps must run from 0 or below to 0 or above");
        index += 1;
        break;
      }
      case "--space":
        options.space = parseSpace(value ?? "");
        index += 1;
        break;
      case "--unit":
        if (value !== "vw" && value !== "cqi") throw new InputError("--unit needs vw or cqi");
        options.unit = value;
        index += 1;
        break;
      case "--layer":
        if (value === undefined || !/^[a-z][\w-]*$/.test(value))
          throw new InputError("--layer needs a layer name or none");
        options.layer = value === "none" ? null : value;
        index += 1;
        break;
      case "--json":
        options.json = true;
        break;
      default:
        throw new InputError(`unknown option ${flag}`);
    }
  }
  if (options.minWidth >= options.maxWidth)
    throw new InputError("--min-width must be below --max-width");
  return options;
}

function parseSpace(text: string): { name: string; multiple: number }[] {
  const items = text.split(",").filter((item) => item.trim() !== "");
  if (items.length === 0) throw new InputError("--space needs name:multiple pairs");
  return items.map((item) => {
    const [name, multiple] = item.split(":");
    const parsed = Number(multiple);
    if (name === undefined || !/^[\w-]+$/.test(name) || !Number.isFinite(parsed) || parsed <= 0)
      throw new InputError(`bad space token "${item}"`);
    return { name, multiple: parsed };
  });
}

const round = (value: number, places = 4): number => Number(value.toFixed(places));
const rem = (px: number): string => `${round(px / 16)}rem`;

/** clamp(lower, intercept + slope * unit, upper) through the two points. */
function fluid(minPx: number, maxPx: number, o: Options): string {
  if (round(minPx, 3) === round(maxPx, 3)) return rem(minPx);
  const slope = (maxPx - minPx) / (o.maxWidth - o.minWidth);
  const intercept = minPx - slope * o.minWidth;
  const sign = intercept < 0 ? "-" : "+";
  const preferred = `${round(slope * 100)}${o.unit} ${sign} ${rem(Math.abs(intercept))}`;
  return `clamp(${rem(minPx)}, ${preferred}, ${rem(maxPx)})`;
}

function build(o: Options): Step[] {
  const steps: Step[] = [];
  for (let n = o.from; n <= o.to; n += 1) {
    const minPx = o.minSize * o.minRatio ** n;
    // Below step 0 both ends use the small ratio, so a small size never
    // shrinks as the screen grows.
    const maxPx = n < 0 ? o.maxSize * o.minRatio ** n : o.maxSize * o.maxRatio ** n;
    steps.push({
      name: `--step-${n}`,
      kind: "type",
      minPx,
      maxPx,
      value: fluid(minPx, maxPx, o),
      zoomRatio: maxPx / minPx,
    });
  }
  for (const { name, multiple } of o.space) {
    const minPx = o.minSize * multiple;
    const maxPx = o.maxSize * multiple;
    steps.push({
      name: `--space-${name}`,
      kind: "space",
      minPx,
      maxPx,
      value: fluid(minPx, maxPx, o),
      zoomRatio: maxPx / minPx,
    });
  }
  return steps;
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseOptions(argv);
  const steps = build(options);
  const shrinking = steps.find((step) => step.minPx > step.maxPx * 1.000001);
  if (shrinking !== undefined)
    throw new InputError(
      `${shrinking.name} would shrink from ${round(shrinking.minPx, 2)}px to ${round(shrinking.maxPx, 2)}px; --min-size and --min-ratio must not be above --max-size and --max-ratio`,
    );
  const broken = steps.filter(
    (step) => step.kind === "type" && round(step.zoomRatio, 3) > ZOOM_LIMIT,
  );
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          options: { ...options, json: undefined },
          zoomLimit: ZOOM_LIMIT,
          steps: steps.map((s) => ({
            ...s,
            minPx: round(s.minPx, 3),
            maxPx: round(s.maxPx, 3),
            zoomRatio: round(s.zoomRatio, 3),
          })),
        },
        null,
        2,
      ),
    );
  } else {
    const flags = `--min-width ${options.minWidth} --max-width ${options.maxWidth} --min-size ${options.minSize} --max-size ${options.maxSize} --min-ratio ${options.minRatio} --max-ratio ${options.maxRatio} --steps ${options.from}..${options.to} --unit ${options.unit}`;
    const indent = options.layer === null ? "" : "  ";
    const lines = [
      `/* Generated by scripts/css/fluid-scale.ts ${flags}`,
      ` * SUBJECT: the flags. Change them and generate again; never edit a value by hand.`,
      ` * Reading: references/css/responsive.md */`,
      ...(options.layer === null ? [] : [`@layer ${options.layer} {`]),
      `${indent}:root {`,
      ...steps.map(
        (step) =>
          `${indent}  ${step.name}: ${step.value}; /* ${round(step.minPx, 2)}px to ${round(step.maxPx, 2)}px */`,
      ),
      `${indent}}`,
      ...(options.layer === null ? [] : ["}"]),
    ];
    console.log(lines.join("\n"));
  }
  for (const step of broken) {
    console.error(
      `zoom limit: ${step.name} grows ${round(step.zoomRatio, 2)} times (limit ${ZOOM_LIMIT}); lower --max-ratio or --max-size, or drop the step`,
    );
  }
  return broken.length > 0 ? 1 : 0;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
