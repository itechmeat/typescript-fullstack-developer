#!/usr/bin/env bun
/**
 * Checks the contrast of the colour tokens in every theme: text on its
 * surface against 4.5:1 (WCAG 2.2, 1.4.3), the edge of an input and the
 * focus ring on the surfaces they touch against 3:1 (1.4.11).
 *
 *   bun contrast-check.ts <files...> [--root <dir>]
 *                         [--pair <text>:<surface>[:<min>]]... [--only-pairs]
 *                         [--skip-pair <text>:<surface>]...
 *                         [--theme <selector>]... [--all] [--json]
 *
 * files      the stylesheets with the tokens, in the order they load.
 *            Relative @import statements are followed, so the entry file is
 *            enough where it imports the others.
 * --root     start in this folder: the files are named from it.
 * --pair     check this pair too. A side is a token (`muted-foreground`, with
 *            or without `--`) or a colour with var() in it
 *            (`color-mix(in oklch, var(--primary), black 12%)`). A surface
 *            that lets another one through is written `overlay over card`.
 *            The minimum is 4.5 when it is left out. A pair that is also a
 *            default pair replaces it. Repeatable.
 * --only-pairs  leave the default pairs out.
 * --skip-pair   leave one default pair out: the two colours never meet in
 *            this project. The output names it. Repeatable.
 * --theme    also check the page with this selector on it (`.night`). Needed
 *            only for a theme whose selector has no `:root`, `html` or `body`
 *            and none of the words dark, light, theme, scheme and mode.
 * --all      print every pair, not only those that fail.
 * --json     print one JSON object with every pair.
 *
 * The default pairs, each where both tokens exist: --foreground on
 * --background; every --x-foreground on --x; --muted-foreground, --primary
 * (links) and --destructive (error text) on --background and --card, the
 * first also on --popover; --input and --ring on --background, --card and
 * --popover, and --sidebar-ring on --sidebar, against 3. The names may have the
 * prefix `--color-`. A pair that stands with it and without it is checked under
 * both names where the colours are not the same, else once, and a skipped or
 * replaced one stands for both. --border is not checked: a line that only
 * decorates needs no contrast; name it with --pair where it is the edge of a
 * control.
 * The pairs follow the names. In a kit that gives a name another meaning
 * (--destructive-foreground as error text on the page) skip the default
 * pair and name the real one.
 *
 * Themes are found, not named: css-colour.ts says how. A theme that defines no
 * token of a pair is a page nobody sees and is left out, but for a --pair whose
 * var() all have a fallback: that one is checked there. The ratio is the one
 * of the 8-bit colours an sRGB screen shows, a translucent colour laid on
 * what is under it (the surface, then --background). It is not rounded:
 * 4.499 fails 4.5, and the printed value is cut, not rounded up. A token
 * outside sRGB is listed: it is checked as clipped, and a wide screen shows
 * another colour.
 *
 * Not modelled: tokens set on an element inside the page, opacity, images,
 * gradients, high contrast modes, forced colours, tokens that change with
 * the width of the page or on a P3 screen, and a cascade layer whose first
 * name stands inside a query that does not hold. A rule that sets a token of
 * a pair and was applied in no theme is listed as not checked. The pairs are
 * the ones that are named here: which colours meet on the page, only the
 * rendered page shows (axe, rule color-contrast).
 *
 * Exit codes:
 *   0  at least one pair was checked, every pair was evaluated in every
 *      theme that defines tokens, and none is below its minimum
 *   1  at least one pair is below its minimum (listed first)
 *   2  input error (a missing file, a bad argument, a --pair with a token
 *      that no file defines), or a check that is not complete: no pair to
 *      check, a pair that could not be evaluated in a theme, rules of a
 *      theme that could not be applied (`@variant dark`). Findings go
 *      first: with both, the code is 1 and stderr says that the check is
 *      not complete
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { statSync } from "node:fs";

import { contrast, paint, readSource, readThemes, type Colour, type Theme } from "./css-colour.ts";
import { InputError, splitTop } from "./css-source.ts";

const USAGE = `Usage: bun contrast-check.ts <files...> [--root <dir>] [--pair <text>:<surface>[:<min>]]... [--only-pairs]
                              [--skip-pair <text>:<surface>]... [--theme <selector>]... [--all] [--json]

Checks the contrast of the colour tokens in every theme of the stylesheets.
Name the files in the order they load; relative imports are followed.

Examples:
  bun contrast-check.ts src/styles/tokens.css
  bun contrast-check.ts src/styles/global.css --pair foreground:sidebar --pair chart-1:card:3
  bun contrast-check.ts tokens.css --pair 'foreground:overlay over card' --skip-pair primary:card

Exit codes: 0 every pair passes, 1 a pair is below its minimum, 2 input error or a check that is not complete.`;

const TEXT = 4.5;
const EDGE = 3;

interface Pair {
  /** A token name with `--`, or a colour with var() in it. */
  readonly text: string;
  /** The surface first, then what is under it. */
  readonly surfaces: readonly string[];
  readonly min: number;
  readonly named: boolean;
  /** True for `--color-a` on `--color-b` next to `--a` on `--b`. */
  readonly isTwin?: boolean;
}

interface Options {
  files: string[];
  pairs: Pair[];
  skipped: Pair[];
  themes: string[];
  onlyPairs: boolean;
  all: boolean;
  json: boolean;
}

interface Check {
  readonly theme: string;
  readonly text: string;
  readonly surface: string;
  readonly min: number;
  /** Not rounded; null when the pair could not be evaluated. */
  readonly ratio: number | null;
  readonly passes: boolean;
  readonly reason: string | null;
  /** What is seen, translucent colours laid on what is under them. */
  readonly textColour: string | null;
  readonly surfaceColour: string | null;
  /** Where the text colour is declared. */
  readonly at: string | null;
}

const isToken = (side: string): boolean => /^--[^\s(]+$/.test(side);

function sideOf(text: string, flag: string): string {
  const side = text.trim();
  if (isToken(side) || side.includes("(") || side.startsWith("#")) return side;
  if (!/^[\w-]+$/.test(side))
    throw new InputError(`${flag}: \`${side}\` is no token and no colour`);
  return `--${side}`;
}

function parsePair(value: string | undefined, flag: string): Pair {
  const [text, surface, min, ...rest] = splitTop(value ?? "", /:/);
  if (text === undefined || surface === undefined || rest.length > 0)
    throw new InputError(`${flag} needs text:surface, as in muted-foreground:card`);
  const limit = min === undefined ? TEXT : Number(min);
  if (!(limit >= 1 && limit <= 21)) throw new InputError(`${flag}: the minimum is from 1 to 21`);
  const surfaces = splitTop(surface, /\s+over\s+/).map((side) => sideOf(side, flag));
  return { text: sideOf(text, flag), surfaces, min: limit, named: true };
}

function parseOptions(argv: readonly string[]): Options {
  const options: Options = {
    files: [],
    pairs: [],
    skipped: [],
    themes: [],
    onlyPairs: false,
    all: false,
    json: false,
  };
  let root: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index] ?? "";
    const value = argv[index + 1];
    switch (flag) {
      case "--root":
        if (root !== null) throw new InputError("--root is given twice");
        if (
          value === undefined ||
          statSync(value, { throwIfNoEntry: false })?.isDirectory() !== true
        )
          throw new InputError("--root needs a folder");
        root = value;
        index += 1;
        break;
      case "--pair":
        options.pairs.push(parsePair(value, flag));
        index += 1;
        break;
      case "--skip-pair":
        options.skipped.push(parsePair(value, flag));
        index += 1;
        break;
      case "--theme":
        if (value === undefined || !/^[.#:[a-z]/i.test(value))
          throw new InputError("--theme needs a selector, as in .night");
        options.themes.push(value);
        index += 1;
        break;
      case "--only-pairs":
        options.onlyPairs = true;
        break;
      case "--all":
        options.all = true;
        break;
      case "--json":
        options.json = true;
        break;
      default:
        if (flag.startsWith("-")) throw new InputError(`unknown option ${flag}`);
        options.files.push(flag);
    }
  }
  if (options.files.length === 0)
    throw new InputError("name the stylesheets that hold the tokens, in the order they load");
  if (options.onlyPairs && options.pairs.length === 0)
    throw new InputError("--only-pairs needs at least one --pair");
  if (root !== null) process.chdir(root);
  return options;
}

/** The pairs of the shadcn names that the files define. */
function defaultPairs(names: ReadonlySet<string>): Pair[] {
  const pairs: Pair[] = [];
  const known = new Set<string>();
  for (const prefix of ["--", "--color-"]) {
    const add = (text: string, surface: string, min: number): void => {
      const one = `${prefix}${text}`;
      const two = `${prefix}${surface}`;
      if (!names.has(one) || !names.has(two) || known.has(`${one}:${two}`)) return;
      known.add(`${one}:${two}`);
      const isTwin = prefix === "--color-" && known.has(`--${text}:--${surface}`);
      pairs.push({ text: one, surfaces: [two], min, named: false, isTwin });
    };
    add("foreground", "background", TEXT);
    for (const name of names) {
      const plain = name.slice(prefix.length);
      if (!name.startsWith(prefix) || (prefix === "--" && name.startsWith("--color-"))) continue;
      if (plain.endsWith("-foreground")) add(plain, plain.slice(0, -"-foreground".length), TEXT);
    }
    add("sidebar-ring", "sidebar", EDGE);
    for (const surface of ["background", "card", "popover"]) {
      add("muted-foreground", surface, TEXT);
      if (surface !== "popover") {
        add("primary", surface, TEXT);
        add("destructive", surface, TEXT);
      }
      add("input", surface, EDGE);
      add("ring", surface, EDGE);
    }
  }
  return pairs;
}

const keyOf = ({ text, surfaces }: Pair): string => [text, ...surfaces].join(" over ");
const tokensIn = (side: string): string[] =>
  isToken(side)
    ? [side]
    : [...side.matchAll(/var\(\s*(--[^\s,)]+)/g)].map((match) => match[1] ?? "");
const sidesOf = ({ text, surfaces }: Pair): string[] => [text, ...surfaces];
/** `--x` for `--color-x`. */
const bare = (name: string): string => name.replace(/^--color-/, "--");

/** Defaults and named pairs together; throws for a pair that cannot mean anything here. */
function choosePairs(options: Options, names: ReadonlySet<string>): Pair[] {
  for (const pair of [...options.pairs, ...options.skipped])
    for (const name of sidesOf(pair).filter(isToken))
      if (!names.has(name)) throw new InputError(`no file defines ${name}`);
  const defaults = options.onlyPairs ? [] : defaultPairs(names);
  const all = new Map(defaults.map((pair) => [keyOf(pair), pair]));
  for (const pair of options.skipped)
    if (!all.delete(keyOf(pair)))
      throw new InputError(`--skip-pair ${keyOf(pair)} is no default pair here`);
  for (const pair of options.pairs) all.set(keyOf(pair), pair);
  if (all.size === 0)
    throw new InputError(
      `no pair to check: the files define ${names.size} custom properties and none of the usual pairs; name yours with --pair`,
    );
  return [...all.values()];
}

/** True when a declaration of the token applies in the theme, or a registration gives it a value. */
const isDefined = (theme: Theme, name: string): boolean => {
  const token = theme.tokens.get(name);
  return token !== undefined && (token.file !== null || token.value !== null);
};

/** True for `--color-x` where it is the same colour as `--x`: a build that writes `--color-x: var(--x)`. */
function repeats(theme: Theme, name: string): boolean {
  const own = theme.tokens.get(name);
  const other = theme.tokens.get(bare(name));
  if (own === undefined || other === undefined || !name.startsWith("--color-")) return false;
  return own.value === other.value || (own.colour !== null && own.colour.hex === other.colour?.hex);
}

/** The pairs to check in a theme; null for a theme that is no page. */
function pairsOf(theme: Theme, pairs: readonly Pair[]): Pair[] | null {
  const isOwn = (pair: Pair, side: string): boolean => !pair.isTwin || !repeats(theme, side);
  const used = pairs.flatMap((pair) =>
    sidesOf(pair).flatMap((side) => (isOwn(pair, side) ? tokensIn(side) : [])),
  );
  if (used.length === 0 || used.some((name) => isDefined(theme, name)))
    return pairs.filter(
      (pair) =>
        pair.named ||
        (sidesOf(pair).every((side) => isDefined(theme, side)) &&
          sidesOf(pair).some((side) => isOwn(pair, side))),
    );
  // Without any of the tokens it is a page nobody sees: every colour is under a class.
  // A fallback is written for just that page.
  const fallen = pairs.filter(
    (pair) =>
      sidesOf(pair).some((side) => tokensIn(side).length > 0) &&
      sidesOf(pair).every((side) => !isToken(side) && theme.evaluate(side).colour !== null),
  );
  return fallen.length === 0 ? null : fallen;
}

function check(theme: Theme, pair: Pair, pages: readonly string[]): Check {
  const { text, surfaces, min } = pair;
  const token = theme.tokens.get(tokensIn(text)[0] ?? "");
  const base = {
    theme: theme.name,
    text,
    surface: surfaces.join(" over "),
    min,
    at: token === undefined || token.file === null ? null : `${token.file}:${token.line}`,
  };
  const unknown = (reason: string): Check => ({
    ...base,
    ratio: null,
    passes: false,
    reason,
    textColour: null,
    surfaceColour: null,
  });
  const colours: Colour[] = [];
  for (const side of sidesOf(pair)) {
    const { colour, reason } = theme.evaluate(isToken(side) ? `var(${side})` : side);
    if (colour === null) return unknown(reason.includes(side) ? reason : `${side}: ${reason}`);
    colours.push(colour);
  }
  const [front, ...under] = colours;
  if (front === undefined) return unknown("the pair is empty");
  if ((under.at(-1)?.opacity ?? 0) < 1 && !pages.some((page) => surfaces.includes(page))) {
    // The page under it has a name of the same kind, where there is one.
    const isLong = surfaces.at(-1)?.startsWith("--color-") === true;
    const [colour] = (isLong ? pages.toReversed() : pages)
      .map((page) => theme.evaluate(`var(${page})`).colour)
      .filter((found) => found !== null);
    if (colour !== undefined) under.push(colour);
  }
  const surface = paint(...under);
  const seen = paint(front, ...under);
  const ratio = surface === null ? null : contrast(front, surface);
  if (surface === null || seen === null || ratio === null)
    return unknown(
      `${surfaces.at(-1)} is translucent and nothing opaque is known under it: name it, as in --pair '${text}:${surfaces.at(-1)} over <surface>'`,
    );
  return {
    ...base,
    ratio,
    passes: ratio >= min,
    reason: null,
    textColour: seen.hex,
    surfaceColour: surface.hex,
  };
}

/** Two decimals, cut and not rounded: 4.499 is printed as 4.49. */
const shown = (ratio: number): string => (Math.floor(ratio * 100) / 100).toFixed(2);

/** One line for the checks of a theme that differ only in the name of the surface. */
function lines(checks: readonly Check[], word: (check: Check) => string): string[] {
  const groups = Map.groupBy(checks, (entry) =>
    [entry.theme, entry.text, entry.min, entry.ratio, entry.surfaceColour, entry.reason].join("\n"),
  );
  return [...groups.values()].flatMap((group) => {
    const [first] = group;
    if (first === undefined) return [];
    const surfaces = group.map((entry) => entry.surface).join(", ");
    const at = first.at === null ? "" : `  (${first.at})`;
    return first.ratio === null
      ? [`${word(first)}  ${first.theme}: ${first.text} on ${surfaces}: ${first.reason}${at}`]
      : [
          `${word(first)}  ${first.theme}: ${shown(first.ratio)}, needs ${first.min}: ${first.text} ${first.textColour} on ${surfaces} ${first.surfaceColour}${at}`,
        ];
  });
}

const LISTED = 5;
const UNKNOWN_LISTED = 10;
function listed(title: string, items: readonly string[], all: boolean): string[] {
  if (items.length === 0) return [];
  const kept = all ? items : items.slice(0, LISTED);
  const more = items.length - kept.length;
  return [
    `${title}:`,
    ...kept.map((item) => `  ${item}`),
    ...(more > 0 ? [`  and ${more} more (--all)`] : []),
  ];
}

/** A selector without quotes and spaces, to find it however it is written. */
const written = (text: string): string => text.replaceAll(/["'\s]/g, "");

function main(argv: readonly string[]): number {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return 0;
  }
  const options = parseOptions(argv);
  const source = readSource(options.files);
  const names = new Set(source.names);
  const pairs = choosePairs(options, names);
  for (const selector of options.themes)
    if (!source.rules.some((rule) => written(rule.selector).includes(written(selector))))
      throw new InputError(`--theme ${selector}: no rule with a token has this selector`);

  const pages = ["--background", "--color-background"].filter((name) => names.has(name));
  const twins = pairs.filter((pair) => pair.isTwin).flatMap(sidesOf);
  const wanted = [...new Set([...pairs.flatMap(sidesOf), ...twins.map(bare), ...pages])];
  const report = readThemes(source, { wanted, extra: options.themes });
  const seen = report.themes.flatMap((theme) => {
    const own = pairsOf(theme, pairs);
    return own === null ? [] : [{ theme, checks: own.map((pair) => check(theme, pair, pages)) }];
  });
  const themes = seen.map(({ theme }) => theme);
  const checks = seen.flatMap((entry) => entry.checks);
  const below = checks.filter((entry) => entry.ratio !== null && !entry.passes);
  const unknown = checks.filter((entry) => entry.ratio === null);
  const complete = checks.length > 0 && unknown.length === 0 && report.unread.length === 0;
  const outside = themes.flatMap((theme) =>
    wanted
      .filter(
        (side) =>
          !(wanted.includes(bare(side)) && repeats(theme, side)) &&
          theme.evaluate(isToken(side) ? `var(${side})` : side).colour?.inSrgb === false,
      )
      .map((side) => ({ theme: theme.name, colour: side })),
  );
  const code = below.length > 0 ? 1 : complete ? 0 : 2;

  if (options.json) {
    const { unread, notChecked, notes } = report;
    console.log(
      JSON.stringify(
        {
          result: below.length > 0 ? "below" : complete ? "ok" : "incomplete",
          complete,
          files: source.files,
          themes: themes.map(({ name, when, scheme }) => {
            const own = checks.filter((entry) => entry.theme === name);
            return {
              name,
              when,
              scheme,
              checked: own.filter((entry) => entry.ratio !== null).length,
              below: own.filter((entry) => entry.ratio !== null && !entry.passes).length,
              unevaluated: own.filter((entry) => entry.ratio === null).length,
            };
          }),
          checks,
          skipped: options.skipped.map(keyOf),
          unread,
          notChecked,
          outsideSrgb: outside,
          notFollowed: source.notFollowed,
          notes,
        },
        null,
        2,
      ),
    );
    return code;
  }

  const place = ({ file, line, rule, tokens }: (typeof report.unread)[number]): string =>
    `${rule} sets ${tokens.slice(0, 3).join(", ")}${tokens.length > 3 ? ` and ${tokens.length - 3} more` : ""}  (${file}:${line})`;
  const missing = lines(unknown, () => "NOT EVALUATED");
  const output = [
    ...lines(below, () => "FAIL"),
    ...missing.slice(0, options.all ? missing.length : UNKNOWN_LISTED),
    ...(options.all || missing.length <= UNKNOWN_LISTED
      ? []
      : [`and ${missing.length - UNKNOWN_LISTED} more lines like these (--all)`]),
    ...report.unread.map((entry) => `NOT READ  a theme: ${place(entry)}`),
    ...(options.all
      ? lines(
          checks.filter((entry) => entry.passes),
          () => "ok  ",
        )
      : []),
  ];
  if (output.length > 0) output.push("");
  for (const theme of themes) {
    const own = checks.filter((entry) => entry.theme === theme.name);
    const [lowest] = own
      .filter((entry) => entry.ratio !== null)
      .toSorted((a, b) => (a.ratio ?? 0) - (b.ratio ?? 0));
    const count = (list: readonly Check[]): number =>
      list.filter((entry) => entry.theme === theme.name).length;
    const open = count(unknown) === 0 ? "" : `, ${count(unknown)} not evaluated`;
    const least =
      lowest === undefined || lowest.ratio === null
        ? ""
        : `; lowest ${shown(lowest.ratio)}: ${lowest.text} on ${lowest.surface}`;
    output.push(
      `${theme.name} [${theme.when.join(", ")}]: ${own.length} pairs, ${count(below)} below${open}${least}`,
    );
  }
  output.push(
    ...listed(
      "outside sRGB, checked as clipped",
      [...Map.groupBy(outside, (entry) => entry.colour)].map(
        ([colour, group]) => `${colour} in ${group.map((entry) => entry.theme).join(", ")}`,
      ),
      options.all,
    ),
    ...listed("skipped", options.skipped.map(keyOf), true),
    ...listed("not checked", report.notChecked.map(place), options.all),
    ...listed("assumed", report.notes, true),
  );
  console.log(output.join("\n"));
  if (!complete) {
    const undefinedNames = unknown.some((entry) => entry.reason?.includes("is not defined"));
    const packages = source.notFollowed.filter((name) => !/^\w+:/.test(name)).join(", ");
    const hint =
      undefinedNames && packages !== ""
        ? `; not read: ${packages} - name the stylesheet of the package before the others`
        : "";
    console.error(
      `the check is not complete: ${unknown.length} pair(s) not evaluated, ${report.unread.length} rule(s) of a theme not read${hint}`,
    );
  }
  return code;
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
