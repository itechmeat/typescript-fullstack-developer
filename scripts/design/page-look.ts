#!/usr/bin/env bun
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Takes the pictures a visual review needs, of a running page in a real
 * browser, and counts what a review asks about. It judges nothing: a person
 * or an agent that sees pictures does (references/design/visual-review.md).
 *
 *   bun page-look.ts <url...> --out <dir> [--widths 1440,390] [--themes light,dark]
 *                    [--ready <selector>] [--state <file>] [--root <dir>] [--json]
 *
 * For every address, width and theme it writes two PNG files into --out:
 * the first screen (900 px high, 844 px below a width of 600) and the whole
 * page, cut off at 10,000 px. The name has the number of the address, its
 * path, the width and the theme. A picture of the same name is replaced, a
 * link of that name too and not the file it leads to; nothing else in the
 * folder is touched.
 *
 * Credentials, the values of the query and the fragment of an address may be
 * secrets: they are in no file name, and "..." stands for them in all that is
 * printed; of a fragment that is a route (`#/a`) the route is kept. What stands in the path is printed, and the pictures show what the
 * page shows.
 *
 * The page is scrolled to its end once, so that what loads late is in the
 * pictures, and motion is reduced, so that they show end states.
 *
 * What it counts for each width, in the first theme:
 *   sizes    the font sizes of visible text, with their share of the characters
 *   families the first font family of visible text
 *   colours  the text colours
 *   edges    the left edges where blocks of text begin, 2 px apart or more
 *   corners  the corner radii of boxes, without fully round ones
 *   shadows  the different box shadows
 *   jump     the largest size divided by the commonest
 *   line     the most characters in a drawn line, of texts with three lines or
 *            more; words in an element of their own (a link, bold) do not count
 *   sideways the page scrolls sideways by this many pixels
 * Text inside frames and closed shadow roots is not counted.
 *
 * It also says when two themes give the same picture: the page has one theme,
 * or it does not follow the system.
 *
 * It fails closed: an address that does not load, answers with 400 or above,
 * leads somewhere else, does not show the --ready element in 10 seconds, has
 * no visible text, or does not let itself be scrolled and measured in 30
 * seconds (a font that never arrives) is an input error; then no picture is
 * written and no count is printed for any page.
 *
 * It loads the given addresses, scrolls and activates nothing.
 *
 * Exit codes:
 *   0  the pictures are written and the counts printed; no verdict
 *   2  input error (no address, no --out, bad argument, a page that does not
 *      load, playwright or its Chromium is not installed)
 *
 * Needs: Bun, and `playwright` in the project (--root, default: the current
 * folder).
 */

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { isSamePlace, redact, redactAll } from "../accessibility/page-audit.ts";

const USAGE = `Usage: bun page-look.ts <url...> --out <dir> [options]

Writes screenshots of a running page and counts font sizes, colours, left edges,
corners and shadows for a visual review. It gives no verdict.

  <url...>            for example http://127.0.0.1:5173/
  --out <dir>         the folder for the pictures; it is created
  --widths <list>     widths in px (default: 1440,390)
  --themes <list>     light, dark or both (default: light,dark)
  --ready <selector>  the page is ready when this is visible (default: h1)
  --state <file>      a storage state of Playwright, for pages behind a sign-in
  --root <dir>        the project with playwright (default: .)
  --json              print the counts as JSON
  --help              print this text

Exit codes: 0 pictures written, 2 input error.`;

const READY_MS = 10_000;
/** Scrolling takes 5 seconds at most, with late images. */
const MEASURE_MS = 30_000;
const MAX_HEIGHT = 10_000;
/** Two left edges closer than this are one edge for the eye. */
const EDGE = 2;

class InputError extends Error {}

/** A block of visible text, as the browser drew it. */
export interface TextBlock {
  readonly characters: number;
  readonly size: number;
  readonly family: string;
  readonly colour: string;
  readonly left: number;
  readonly lines: number;
  /** The characters of the longest line. */
  readonly longest: number;
}

/** What the browser measured on one page at one width. */
export interface Sample {
  readonly texts: readonly TextBlock[];
  readonly corners: readonly string[];
  readonly shadows: readonly string[];
  readonly sideways: number;
}

export interface Counts {
  readonly sizes: readonly { readonly px: number; readonly share: number }[];
  readonly families: readonly string[];
  readonly colours: readonly string[];
  readonly edges: readonly number[];
  readonly corners: readonly string[];
  readonly shadows: number;
  readonly jump: number;
  readonly line: number;
  readonly sideways: number;
}

const distinct = <T>(items: readonly T[]): T[] => [...new Set(items)];

/** Sorted values; one within EDGE of the first of its group belongs to that group. */
export function groupEdges(values: readonly number[]): number[] {
  const groups: number[] = [];
  for (const value of values.toSorted((a, b) => a - b)) {
    const start = groups.at(-1);
    if (start === undefined || value - start >= EDGE) groups.push(value);
  }
  return groups;
}

/** The counts of one sample. A sample without text has none: the page was not looked at. */
export function count(sample: Sample): Counts | null {
  const all = sample.texts.reduce((sum, { characters }) => sum + characters, 0);
  if (all === 0) return null;
  const bySize = new Map<number, number>();
  for (const { size, characters } of sample.texts)
    bySize.set(size, (bySize.get(size) ?? 0) + characters);
  const sizes = [...bySize]
    .map(([px, characters]) => ({ px, share: characters / all }))
    .toSorted((a, b) => b.share - a.share || a.px - b.px);
  const largest = Math.max(...bySize.keys());
  return {
    sizes,
    families: distinct(sample.texts.map(({ family }) => family)),
    colours: distinct(sample.texts.map(({ colour }) => colour)),
    edges: groupEdges(sample.texts.map(({ left }) => left)),
    corners: distinct(sample.corners),
    shadows: distinct(sample.shadows).length,
    jump: largest / (sizes[0]?.px ?? largest),
    line: Math.max(
      0,
      ...sample.texts.filter(({ lines }) => lines >= 3).map(({ longest }) => longest),
    ),
    sideways: sample.sideways,
  };
}

const percent = (share: number) => (share < 0.01 ? "<1%" : `${Math.round(share * 100)}%`);

export function describe(counts: Counts): string {
  const sizes = counts.sizes.map(({ px, share }) => `${px} px ${percent(share)}`);
  const corners = counts.corners.slice(0, 8).join(", ");
  return [
    `${counts.sizes.length} font sizes (${sizes.slice(0, 8).join(", ")}${sizes.length > 8 ? ", ..." : ""})`,
    `${counts.families.length} families (${counts.families.join(", ")})`,
    `${counts.colours.length} text colours`,
    `${counts.edges.length} left edges`,
    `${counts.corners.length} corner radii${corners === "" ? "" : ` (${corners})`}`,
    `${counts.shadows} shadows`,
    `largest text ${counts.jump.toFixed(1)} times the commonest`,
    ...(counts.line === 0 ? [] : [`up to ${counts.line} characters in a line`]),
    ...(counts.sideways === 0 ? [] : [`SCROLLS SIDEWAYS by ${counts.sideways} px`]),
  ].join("; ");
}

/** A file name from the path of an address: letters, digits and hyphens only. */
export function slug(address: string): string {
  const name = new URL(address).pathname.replaceAll(/[^a-zA-Z0-9]+/g, "-");
  return name.slice(0, 60).replaceAll(/^-+|-+$/g, "") || "start";
}

// The parts of Playwright in use. The package comes from the project.

interface Page {
  url(): string;
  goto(url: string, options: object): Promise<{ status(): number } | null>;
  locator(selector: string): { first(): { waitFor(options: object): Promise<void> } };
  evaluate<Result>(code: () => Result | Promise<Result>): Promise<Result>;
  screenshot(options: object): Promise<Uint8Array>;
}

interface Browser {
  newContext(options: object): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  readonly chromium: { launch(): Promise<Browser> };
}

/** Runs in the page: to the end and back, so that late content is there. */
async function scrollThrough(): Promise<void> {
  const root = document.scrollingElement ?? document.documentElement;
  const step = Math.max(200, window.innerHeight);
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, where only its own functions exist
  const wait = async (ms: number) =>
    new Promise((done) => {
      setTimeout(done, ms);
    });
  for (let top = 0; top < Math.min(root.scrollHeight, 30_000); top += step) {
    root.scrollTo({ top, behavior: "instant" });
    // Each step waits for what the scroll loads.
    await wait(40);
  }
  root.scrollTo({ top: 0, behavior: "instant" });
  await document.fonts.ready;
  await Promise.race([
    Promise.all([...document.images].map(async (image) => image.decode().catch(() => null))),
    wait(3000),
  ]);
  await wait(100);
}

/** Runs in the page: what is drawn. */
function measure(): Sample {
  const elements = (root: ParentNode): Element[] =>
    [...root.querySelectorAll("*")].flatMap((element) =>
      element.shadowRoot === null ? [element] : [element, ...elements(element.shadowRoot)],
    );
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, where only its own functions exist
  const visible = (element: Element) => {
    const { width, height } = element.getBoundingClientRect();
    // A label for screen readers only is one pixel large.
    return (
      width > 1 &&
      height > 1 &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  };
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, where only its own functions exist
  const blockOf = (element: Element) => {
    let block = element;
    while (getComputedStyle(block).display === "inline" && block.parentElement !== null)
      block = block.parentElement;
    return block;
  };
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, where only its own functions exist
  const isDrawn = (element: Element, style: CSSStyleDeclaration) =>
    element.localName === "img" ||
    style.backgroundImage !== "none" ||
    !/^transparent$|[,/] ?0\)$/.test(style.backgroundColor) ||
    Number.parseFloat(style.borderTopWidth) > 0;

  /** The most characters in one drawn line. A word that is broken is counted by its letters. */
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- runs in the page, where only its own functions exist
  const longestLine = (nodes: readonly Node[]) => {
    const range = document.createRange();
    let [longest, length, bottom] = [0, 0, Number.NaN];
    const add = (node: Node, from: number, to: number, space: number) => {
      range.setStart(node, from);
      range.setEnd(node, to);
      const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
      if (to - from > 1 && new Set(rects.map((rect) => Math.round(rect.bottom))).size > 1) {
        for (let at = from; at < to; at++) add(node, at, at + 1, at === from ? space : 0);
        return;
      }
      const [rect] = rects;
      if (rect === undefined) return;
      const own = Math.round(rect.bottom);
      length = own === bottom ? length + space + to - from : to - from;
      bottom = own;
      longest = Math.max(longest, length);
    };
    for (const node of nodes)
      for (const word of (node.textContent ?? "").matchAll(/\S+/g))
        add(node, word.index, word.index + word[0].length, 1);
    return longest;
  };

  const parts: (TextBlock & { readonly block: Element })[] = [];
  const corners: string[] = [];
  const shadows: string[] = [];
  for (const element of elements(document.body)) {
    if (!visible(element)) continue;
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    const radius = Number.parseFloat(style.borderTopLeftRadius);
    if (radius > 0 && radius < Math.min(box.width, box.height) / 2 && isDrawn(element, style))
      corners.push(style.borderTopLeftRadius);
    if (style.boxShadow !== "none") shadows.push(style.boxShadow);

    const own = [...element.childNodes].filter(
      (node) => node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "",
    );
    const rects = own.flatMap((node) => {
      const range = document.createRange();
      range.selectNodeContents(node);
      return [...range.getClientRects()].filter(({ width }) => width > 0);
    });
    if (rects.length === 0) continue;
    parts.push({
      block: blockOf(element),
      characters: own
        .map((node) => (node.textContent ?? "").replaceAll(/\s+/g, " ").trim().length)
        .reduce((sum, length) => sum + length, 0),
      size: Math.round(Number.parseFloat(style.fontSize) * 10) / 10,
      family: (style.fontFamily.split(",")[0] ?? "").replaceAll(/["']/g, "").trim(),
      colour: style.color,
      left: Math.min(...rects.map(({ left }) => left)),
      lines: new Set(rects.map(({ bottom }) => Math.round(bottom))).size,
      longest: longestLine(own),
    });
  }
  // A word in bold stands in the middle of a line and is no edge of its own.
  const lefts = new Map<Element, number>();
  for (const { block, left } of parts)
    lefts.set(block, Math.min(left, lefts.get(block) ?? Infinity));
  const texts = parts.map(({ block, ...text }) => ({
    ...text,
    left: Math.round(lefts.get(block) ?? text.left),
  }));

  const root = document.scrollingElement ?? document.documentElement;
  root.scrollTo({ left: 100_000, behavior: "instant" });
  const sideways = Math.round(root.scrollLeft);
  root.scrollTo({ left: 0, top: 0, behavior: "instant" });
  return { texts, corners, shadows, sideways };
}

interface Options {
  readonly urls: string[];
  out: string;
  widths: number[];
  themes: string[];
  ready: string;
  state: string;
  root: string;
  json: boolean;
  help: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options: Options = {
    urls: [],
    out: "",
    widths: [1440, 390],
    themes: ["light", "dark"],
    ready: "h1",
    state: "",
    root: ".",
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next === "" || next.startsWith("--"))
        throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--out") options.out = resolve(value());
    else if (arg === "--widths") options.widths = distinct(value().split(",").map(Number));
    else if (arg === "--themes") options.themes = distinct(value().split(","));
    else if (arg === "--ready") options.ready = value();
    else if (arg === "--state") options.state = resolve(value());
    else if (arg === "--root") options.root = value();
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-")) throw new InputError(`unknown argument: ${arg}`);
    else options.urls.push(arg);
  }
  if (options.help) return options;
  if (options.urls.length === 0) throw new InputError("give at least one address");
  for (const url of options.urls)
    if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))
      throw new InputError(`not an http address: ${redact(url)}`);
  if (options.out === "") throw new InputError("--out needs a folder for the pictures");
  if (existsSync(options.out) && !statSync(options.out).isDirectory())
    throw new InputError(`not a folder: ${options.out}`);
  if (options.widths.some((width) => !Number.isInteger(width) || width < 200 || width > 4000))
    throw new InputError("--widths needs whole numbers from 200 to 4000, separated by commas");
  if (options.themes.some((theme) => theme !== "light" && theme !== "dark"))
    throw new InputError("--themes needs light, dark or light,dark");
  if (options.state !== "" && !existsSync(options.state))
    throw new InputError(`no such file: ${options.state}`);
  return options;
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const firstLine = (error: unknown) => messageOf(error).split("\n", 1).join("");

function isPlaywright(module: unknown): module is PlaywrightModule {
  return typeof module === "object" && module !== null && "chromium" in module;
}

async function launch(root: string): Promise<Browser> {
  // Looked up by hand: the resolver of Bun may download a package that is
  // not installed, and this script installs nothing.
  let folder = resolve(root);
  const entry = () => join(folder, "node_modules/playwright/index.mjs");
  while (!existsSync(entry())) {
    if (folder === dirname(folder))
      throw new InputError(
        `playwright is not installed in ${resolve(root)}: bun add -d playwright`,
      );
    folder = dirname(folder);
  }
  const module: unknown = await import(entry());
  if (!isPlaywright(module)) throw new InputError("the installed playwright has no chromium");
  return module.chromium.launch().catch((error: unknown) => {
    throw new InputError(
      `Chromium does not start (${firstLine(error)}): bunx playwright install --only-shell chromium`,
    );
  });
}

interface Look {
  readonly width: number;
  readonly counts: Counts;
  readonly shots: readonly { readonly name: string; readonly png: Uint8Array }[];
  readonly cut: boolean;
}

interface Target {
  readonly url: string;
  readonly index: number;
  readonly width: number;
  readonly theme: string;
}

/** What the code gives in the page. Playwright waits for it without an end. */
async function inPage<Result>(page: Page, code: () => Result | Promise<Result>): Promise<Result> {
  const { promise: late, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => {
    reject(
      new Error(
        `the page cannot be measured in ${MEASURE_MS / 1000} s: a font that never arrives, or a script that never ends`,
      ),
    );
  }, MEASURE_MS);
  try {
    return await Promise.race([page.evaluate(code), late]);
  } finally {
    clearTimeout(timer);
  }
}

async function lookAt(browser: Browser, options: Options, target: Target): Promise<Look> {
  const { index, width, theme } = target;
  // As the browser writes it, so that its messages have the same text.
  const url = new URL(target.url).href;
  const context = await browser
    .newContext({
      viewport: { width, height: width < 600 ? 844 : 900 },
      colorScheme: theme,
      reducedMotion: "reduce",
      ...(options.state === "" ? {} : { storageState: options.state }),
    })
    .catch((error: unknown) => {
      throw new InputError(`cannot open a window for ${url}: ${firstLine(error)}`);
    });
  try {
    const page = await context.newPage();
    const response = await page.goto(url, { waitUntil: "load", timeout: READY_MS });
    const status = response?.status() ?? 200;
    if (status >= 400) throw new InputError(`${url} answers with status ${status}`);
    await page
      .locator(`${options.ready} >> visible=true`)
      .first()
      .waitFor({ state: "visible", timeout: READY_MS })
      .catch(() => {
        throw new InputError(
          `${url}: "${options.ready}" is not visible after ${READY_MS / 1000} s; name an element of the finished page with --ready`,
        );
      });
    await inPage(page, scrollThrough);
    const counts = count(await inPage(page, measure));
    if (counts === null) throw new InputError(`${url} shows no text at ${width} px`);
    const height = await inPage(page, () => document.documentElement.scrollHeight);
    const base = `${index + 1}-${slug(url)}-${width}-${theme}`;
    const first = await page.screenshot({ type: "png" });
    const whole = await page.screenshot({
      type: "png",
      fullPage: true,
      clip: { x: 0, y: 0, width, height: Math.max(1, Math.min(height, MAX_HEIGHT)) },
    });
    // Last, because an expired session may lead away after the page was ready.
    if (!isSamePlace(url, page.url()))
      throw new InputError(
        `${url} leads to ${page.url()}: give that address, or a fresh --state for a page behind a sign-in`,
      );
    return {
      width,
      counts,
      cut: height > MAX_HEIGHT,
      shots: [
        { name: `${base}-screen.png`, png: first },
        { name: `${base}-page.png`, png: whole },
      ],
    };
  } catch (error) {
    throw error instanceof InputError
      ? error
      : new InputError(`cannot look at ${url}: ${firstLine(error)}`);
  } finally {
    await context.close();
  }
}

/** Through a new folder of our own: writing over a link would write into the file it leads to. */
function writePictures(out: string, shots: Look["shots"]): void {
  mkdirSync(out, { recursive: true });
  const fresh = mkdtempSync(join(out, ".page-look-"));
  try {
    for (const { name, png } of shots) writeFileSync(join(fresh, name), png);
    for (const { name } of shots) renameSync(join(fresh, name), join(out, name));
  } finally {
    rmSync(fresh, { recursive: true, force: true });
  }
}

async function run(options: Options): Promise<number> {
  const browser = await launch(options.root);
  try {
    const pages = await Promise.all(
      options.urls.map(async (url, index) => ({
        url,
        looks: await Promise.all(
          options.widths.flatMap((width) =>
            options.themes.map(async (theme) =>
              lookAt(browser, options, { url, index, width, theme }),
            ),
          ),
        ),
      })),
    );
    // Written only when every page was there: half a set looks like a whole one.
    writePictures(
      options.out,
      pages.flatMap(({ looks }) => looks.flatMap(({ shots }) => shots)),
    );

    const report = pages.map(({ url, looks }) => ({
      url: redact(url),
      widths: options.widths.map((width) => {
        const own = looks.filter((look) => look.width === width);
        const [first, second] = own.map(({ shots }) => shots.at(-1)?.png);
        return {
          width,
          counts: own[0]?.counts,
          cut: own.some(({ cut }) => cut),
          themesLookTheSame:
            first !== undefined && second !== undefined && Buffer.compare(first, second) === 0,
          pictures: own.flatMap(({ shots }) => shots.map(({ name }) => join(options.out, name))),
        };
      }),
    }));
    if (options.json) console.log(JSON.stringify({ pages: report }, null, 2));
    else
      for (const { url, widths } of report) {
        console.log(url);
        for (const { width, counts, cut, themesLookTheSame, pictures } of widths) {
          if (counts !== undefined) console.log(`  ${width} px: ${describe(counts)}`);
          if (themesLookTheSame) console.log("    light and dark give the same picture");
          if (cut) console.log(`    the picture of the page ends at ${MAX_HEIGHT} px`);
          for (const picture of pictures) console.log(`    ${picture}`);
        }
      }
    return 0;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<number> {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    return await run(options);
  } catch (error) {
    console.error(`page-look: ${redactAll(messageOf(error))}`);
    console.error(`\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
