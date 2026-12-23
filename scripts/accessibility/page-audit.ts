#!/usr/bin/env bun
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Audits pages of a running app for accessibility in a real browser: what
 * axe-core finds, and what it cannot see because it needs the keyboard, a
 * narrow window or wider text.
 *
 *   bun page-audit.ts <url...> [--ready <selector>] [--state <file>] [--status <code>] [--root <dir>] [--json]
 *
 * What it reports as wrong:
 *   axe        a violation of a WCAG 2.2 A or AA rule, in the light and in
 *              the dark colour scheme of the system
 *   ring       an element takes the focus by Tab and not one pixel changes
 *   obscured   the element with the focus is covered by something else, or
 *              lies outside the window
 *   trap       Tab does not leave an element, or goes round in a part of the
 *              page that is not a dialog
 *   keyboard   Tab reaches nothing on the page
 *   reflow     the page scrolls sideways in a window 320 px wide
 *
 * What it lists for a person to look at (not counted as wrong):
 *   undecided  axe could not decide, for example text over a gradient
 *   advice     a rule of axe that is good practice and not part of WCAG
 *   pointer    an element with a pointer cursor that Tab cannot reach
 *   spacing    text that is cut off with the text spacing of WCAG 1.4.12
 *   limit      the walk stopped after 300 stops
 *   trap       Tab stays on the only stop of a dialog. Right when the dialog
 *              has one control
 *
 * A clean run is not conformance: it does not judge whether a name, an
 * alternative text or an order makes sense. It audits the page as it loads;
 * a dialog or a menu that opens later is the work of a component test.
 * An animation that runs next to a control hides a missing ring.
 *
 * It fails closed: another status than the one of --status (default: any
 * below 400), another address than the given one after a redirect, or a page where the --ready element does
 * not show up in 10 seconds, is an input error and not a clean page.
 *
 * It loads the given addresses, presses Tab and activates nothing. Give it a
 * development or test server.
 *
 * Exit codes:
 *   0  nothing is wrong (there may be lines to look at)
 *   1  at least one thing is wrong
 *   2  input error (no address, bad argument, a page that does not load,
 *      playwright, its Chromium or axe-core is not installed)
 *
 * Needs: Bun, and `playwright` and `axe-core` in the project (--root,
 * default: the current folder).
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const USAGE = `Usage: bun page-audit.ts <url...> [options]

Audits pages of a running app in Chromium: axe-core, the way of Tab through
the page, a window 320 px wide and wider text spacing. Activates nothing.

  <url...>            for example http://127.0.0.1:5173/ http://127.0.0.1:5173/subjects
  --ready <selector>  the page is ready when this is visible (default: h1)
  --state <file>      a storage state of Playwright, for pages behind a sign-in
  --status <code>     the pages answer with this status, for example 404
  --root <dir>        the project with playwright and axe-core (default: .)
  --json              print the findings as JSON
  --help              print this text

Exit codes: 0 nothing wrong, 1 something is wrong, 2 input error.`;

const READY_MS = 10_000;
const MAX_STOPS = 300;
const VIEWPORT = { width: 1280, height: 800 };
/** WCAG 1.4.10: the width of 1280 px at a zoom of 400%. */
const NARROW = { width: 320, height: 640 };
/** WCAG 1.4.12. */
const SPACING = `
  * { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; }
  p { margin-block-end: 2em !important; }`;

class InputError extends Error {}

export interface Finding {
  readonly level: "wrong" | "look";
  readonly check: string;
  readonly where: string;
  readonly message: string;
}

/** One element that Tab reached. */
export interface Stop {
  readonly where: string;
  /** Pixels in or around it differ between focused and not focused. */
  readonly ringVisible: boolean;
  readonly obscured: boolean;
  readonly inDialog: boolean;
}

/**
 * How the walk ended: `left` the page was left, `cycle` Tab came back to an
 * element without leaving, `stuck` Tab stayed on one, `limit` too many stops.
 */
export type WalkEnd = "left" | "cycle" | "stuck" | "limit";

/** What the stops of a walk mean. */
export function judgeWalk(stops: readonly Stop[], end: WalkEnd): Finding[] {
  const last = stops.at(-1);
  if (last === undefined)
    return [
      { level: "wrong", check: "keyboard", where: "page", message: "Tab reaches no element" },
    ];
  const findings = stops.flatMap(({ where, ringVisible, obscured }): Finding[] => [
    // What nobody can see cannot show a ring either: one finding is enough.
    ...(obscured
      ? [
          {
            level: "wrong",
            check: "obscured",
            where,
            message: "has the focus and is hidden",
          } as const,
        ]
      : []),
    ...(!obscured && !ringVisible
      ? [
          {
            level: "wrong",
            check: "ring",
            where,
            message: "looks the same with the focus",
          } as const,
        ]
      : []),
  ]);
  // A dialog keeps the focus inside on purpose. With one stop in it Tab stays there.
  const onlyStop = last.inDialog && stops.filter(({ inDialog }) => inDialog).length === 1;
  if (end === "stuck" || (end === "cycle" && !last.inDialog))
    findings.push({
      level: end === "stuck" && onlyStop ? "look" : "wrong",
      check: "trap",
      where: last.where,
      message: end === "stuck" ? "Tab does not leave it" : "Tab goes round and never leaves",
    });
  if (end === "limit")
    findings.push({
      level: "look",
      check: "limit",
      where: last.where,
      message: `the walk stopped here, after ${stops.length} stops`,
    });
  return findings;
}

/** The same finding in both colour schemes is one finding. */
export function withoutRepeats(findings: readonly Finding[]): Finding[] {
  return [...new Map(findings.map((finding) => [JSON.stringify(finding), finding])).values()];
}

// The parts of Playwright and axe-core in use. The script has no
// dependencies of its own; both packages come from the project.

interface Page {
  url(): string;
  on(event: "pageerror", listener: (error: Error) => void): unknown;
  goto(url: string, options: object): Promise<{ status(): number } | null>;
  locator(selector: string): { first(): { waitFor(options: object): Promise<void> } };
  emulateMedia(options: object): Promise<void>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  evaluate<Result>(code: string | (() => Result | Promise<Result>)): Promise<Result>;
  evaluate<Result, Argument>(
    code: (argument: Argument) => Result | Promise<Result>,
    argument: Argument,
  ): Promise<Result>;
  screenshot(options: object): Promise<Uint8Array>;
  readonly keyboard: { press(key: string): Promise<void> };
}

interface Browser {
  newContext(options: object): Promise<{ newPage(): Promise<Page>; close(): Promise<void> }>;
  close(): Promise<void>;
}

interface PlaywrightModule {
  readonly chromium: { launch(): Promise<Browser> };
}

interface AxeResult {
  readonly id: string;
  readonly help: string;
  readonly tags: readonly string[];
  readonly nodes: readonly { readonly target: readonly unknown[] }[];
}

declare global {
  interface Window {
    axe: {
      run(
        context: Document,
        options: object,
      ): Promise<{ violations: readonly AxeResult[]; incomplete: readonly AxeResult[] }>;
    };
    audit: {
      describe(element: Element): string;
      active(): Element | null;
      order: Map<Element, number>;
      last: Element | null;
    };
  }
}

/** Runs in the page: helpers the other steps share. */
function installHelpers() {
  // A smooth scroll would still be on its way when the stop is measured.
  // A constructed sheet is not refused by a Content Security Policy.
  const sheet = new CSSStyleSheet();
  sheet.replaceSync("* { scroll-behavior: auto !important; }");
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window.audit = {
    order: new Map(),
    last: null,
    describe(element) {
      const text = (element.getAttribute("aria-label") ?? element.textContent)
        .replaceAll(/\s+/g, " ")
        .trim();
      const name = element.getAttribute("name");
      const id = element.id === "" ? "" : `#${element.id}`;
      const attribute = name === null ? "" : `[name=${name}]`;
      const label = text === "" ? "" : ` "${text.length > 40 ? `${text.slice(0, 40)}...` : text}"`;
      return `<${element.localName}${id}${attribute}>${label}`;
    },
    active() {
      let element = document.activeElement;
      while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
      return element === document.body || element === document.documentElement ? null : element;
    },
  };
}

/** Runs in the page: waits until transitions have ended; endless animations are not waited for. */
async function settle() {
  for (let frames = 0; frames < 2; frames++)
    await new Promise((done) => requestAnimationFrame(done));
  const ending = document
    .getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    .map((animation) => animation.finished);
  await Promise.race([Promise.allSettled(ending), new Promise((done) => setTimeout(done, 2000))]);
}

async function runAxe(page: Page): Promise<Finding[]> {
  const { violations, incomplete } = await page.evaluate(async () =>
    window.axe.run(document, {
      resultTypes: ["violations", "incomplete"],
      // Part of WCAG 2.2 AA, and off by default in axe-core 4.14.
      rules: { "target-size": { enabled: true } },
    }),
  );
  const list = (results: readonly AxeResult[], level: Finding["level"], check: string) =>
    results.flatMap(({ id, help, tags, nodes }) =>
      nodes.map(({ target }): Finding => {
        const where = target.join(" ");
        const message = `${id}: ${help}`;
        return tags.includes("best-practice")
          ? { level: "look", check: "advice", where, message }
          : { level, check, where, message };
      }),
    );
  return [...list(violations, "wrong", "axe"), ...list(incomplete, "look", "undecided")];
}

/** Presses Tab until the focus leaves the page, and looks at every stop. */
async function walk(page: Page): Promise<{ stops: Stop[]; end: WalkEnd }> {
  const stops: Stop[] = [];
  let previous = -1;
  for (let presses = 0; presses < MAX_STOPS; presses++) {
    await page.keyboard.press("Tab");
    await page.evaluate(settle);
    const stop = await page.evaluate(() => {
      const element = window.audit.active();
      if (element === null) return null;
      const known = window.audit.order.get(element);
      const index = known ?? window.audit.order.size;
      window.audit.order.set(element, index);
      const box = element.getBoundingClientRect();
      const left = Math.max(box.left, 0);
      const top = Math.max(box.top, 0);
      const width = Math.min(box.right, innerWidth) - left;
      const height = Math.min(box.bottom, innerHeight) - top;
      const outside = width <= 0 || height <= 0;
      const style = getComputedStyle(element);
      // A native control that is hidden on purpose under a drawn one, and
      // an element that ignores the pointer, are not found at their place.
      const unseen =
        (box.width <= 1 && box.height <= 1) ||
        style.opacity === "0" ||
        style.pointerEvents === "none";
      const own = (hit: Element) =>
        element.contains(hit) ||
        hit.contains(element) ||
        element.getRootNode() !== document ||
        (hit.closest("label")?.control ?? null) === element;
      const covered = [0.1, 0.5, 0.9]
        .flatMap((x) => [0.1, 0.5, 0.9].map((y) => ({ x: left + width * x, y: top + height * y })))
        .every(({ x, y }) => {
          const hit = document.elementFromPoint(x, y);
          return hit !== null && !own(hit);
        });
      return {
        index,
        repeated: known !== undefined,
        frame: element.localName === "iframe",
        where: window.audit.describe(element),
        inDialog: element.closest("dialog, [role=dialog], [role=alertdialog]") !== null,
        obscured: !unseen && (outside || covered),
        outside,
      };
    });
    if (stop === null) return { stops, end: "left" };
    // Inside a frame of another document the frame stays the active element.
    if (stop.repeated && stop.frame && stop.index === previous) continue;
    if (stop.repeated) return { stops, end: stop.index === previous ? "stuck" : "cycle" };
    previous = stop.index;
    const { where, inDialog, obscured } = stop;
    stops.push({ where, inDialog, obscured, ringVisible: obscured || (await showsFocus(page)) });
  }
  return { stops, end: "limit" };
}

/** Compares two pictures of the window: with the focus, and without. */
async function showsFocus(page: Page): Promise<boolean> {
  const picture = () => page.screenshot({ animations: "disabled", caret: "hide" });
  const focused = await picture();
  await page.evaluate(() => {
    const element = window.audit.active();
    if (element instanceof HTMLElement || element instanceof SVGElement) element.blur();
    window.audit.last = element;
  });
  await page.evaluate(settle);
  const blurred = await picture();
  await page.evaluate(() => {
    const element = window.audit.last;
    if (element instanceof HTMLElement || element instanceof SVGElement)
      element.focus({ preventScroll: true });
  });
  return !Buffer.from(focused).equals(Buffer.from(blurred));
}

/** Elements that look clickable and that Tab does not reach. */
async function pointerOnly(page: Page): Promise<Finding[]> {
  const places = await page.evaluate(() => {
    // Tab skips tabindex="-1". In a composite widget the arrow keys reach it.
    const reachable =
      'a[href], button, input, select, textarea, summary, label, iframe, [tabindex]:not([tabindex^="-"]), [role=tab], [role=option], [role^=menuitem], [role=radio], [role=treeitem], [role=gridcell]';
    return [...document.body.querySelectorAll("*")]
      .filter(
        (element) =>
          getComputedStyle(element).cursor === "pointer" &&
          // The cursor is inherited: the outermost element is the one that set it.
          getComputedStyle(element.parentElement ?? element).cursor !== "pointer" &&
          element.closest(reachable) === null &&
          element.querySelector(reachable) === null &&
          element.checkVisibility(),
      )
      .map((element) => window.audit.describe(element));
  });
  return places.map((where) => ({
    level: "look",
    check: "pointer",
    where,
    message: "has a pointer cursor and is not reachable by Tab",
  }));
}

async function reflow(page: Page): Promise<Finding[]> {
  await page.setViewportSize(NARROW);
  await page.evaluate(settle);
  const { width, widest } = await page.evaluate(() => {
    const scrolls = (element: Element | null): boolean =>
      element !== null &&
      element !== document.body &&
      element !== document.documentElement &&
      (getComputedStyle(element).overflowX !== "visible" || scrolls(element.parentElement));
    const over = [...document.body.querySelectorAll("*")].filter(
      (element) =>
        // The second case is a pseudo-element or a bare text that sticks out.
        (element.getBoundingClientRect().right > document.documentElement.clientWidth + 1 ||
          (element.scrollWidth > element.clientWidth + 1 &&
            element.clientWidth > 0 &&
            getComputedStyle(element).overflowX === "visible")) &&
        !scrolls(element.parentElement),
    );
    return {
      width: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      // The innermost ones are the cause; what contains them is only stretched.
      widest: over
        .filter((element) => !over.some((other) => other !== element && element.contains(other)))
        .slice(0, 3)
        .map((element) => window.audit.describe(element)),
    };
  });
  await page.setViewportSize(VIEWPORT);
  if (width <= 1) return [];
  return [
    {
      level: "wrong",
      check: "reflow",
      where: widest.length === 0 ? "page" : widest.join(", "),
      message: `the page is ${width} px wider than a window of ${NARROW.width} px`,
    },
  ];
}

async function textSpacing(page: Page): Promise<Finding[]> {
  const cut = async (css: string) =>
    page.evaluate((text) => {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(text);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      return [...document.body.querySelectorAll("*")]
        .filter((element) => {
          const { overflowX, overflowY } = getComputedStyle(element);
          const hides = /hidden|clip/;
          return (
            element.textContent.trim() !== "" &&
            element.clientWidth > 1 &&
            element.clientHeight > 1 &&
            ((hides.test(overflowX) && element.scrollWidth > element.clientWidth + 1) ||
              (hides.test(overflowY) && element.scrollHeight > element.clientHeight + 1))
          );
        })
        .map((element) => window.audit.describe(element));
    }, css);
  const before = new Set(await cut(""));
  const after = await cut(SPACING);
  return after
    .filter((where) => !before.has(where))
    .map((where) => ({
      level: "look",
      check: "spacing",
      where,
      message: "its text is cut off when the text spacing grows",
    }));
}

/** An address without its query, which an app may complete by itself. */
function place(address: string): string {
  const { origin, pathname } = new URL(address);
  return `${origin}${pathname.replace(/(?<=.)\/$/, "")}`;
}

async function auditPage(
  browser: Browser,
  url: string,
  options: ReturnType<typeof parseArgs>,
  axe: string,
): Promise<Finding[]> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    // Transitions that respect the setting do not blur the measurement.
    reducedMotion: "reduce",
    ...(options.state === "" ? {} : { storageState: options.state }),
  });
  try {
    const page = await context.newPage();
    const crashes: string[] = [];
    page.on("pageerror", (error) => crashes.push(firstLine(error)));
    const response = await page
      .goto(url, { waitUntil: "load", timeout: READY_MS })
      .catch((error: unknown) => {
        throw new InputError(`cannot load ${url}: ${firstLine(error)}`);
      });
    const status = response?.status() ?? 200;
    if (options.status === 0 ? status >= 400 : status !== options.status)
      throw new InputError(`${url} answers with status ${status}`);
    await page
      .locator(options.ready)
      .first()
      .waitFor({ state: "visible", timeout: READY_MS })
      .catch(() => {
        throw new InputError(
          `${url}: "${options.ready}" is not visible after ${READY_MS / 1000} s; ${crashes.length === 0 ? "name an element of the finished page with --ready" : `the page failed with: ${crashes[0]}`}`,
        );
      });
    // An expired session leads to the sign-in page, which answers 200 and has a heading too.
    if (place(page.url()) !== place(url))
      throw new InputError(
        `${url} leads to ${page.url()}: give that address, or a fresh --state for a page behind a sign-in`,
      );
    await page.evaluate(installHelpers);
    // Evaluated by the browser's debugger, so no Content Security Policy refuses it.
    await page.evaluate(axe);

    const findings: Finding[] = [];
    for (const colorScheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
      await page.evaluate(settle);
      findings.push(...(await runAxe(page)));
    }
    const { stops, end } = await walk(page);
    findings.push(...judgeWalk(stops, end), ...(await pointerOnly(page)));
    findings.push(...(await reflow(page)), ...(await textSpacing(page)));
    return withoutRepeats(findings);
  } finally {
    await context.close();
  }
}

const firstLine = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).split("\n", 1).join("");

function parseArgs(argv: readonly string[]) {
  const options = {
    urls: [""],
    ready: "h1",
    state: "",
    status: 0,
    root: ".",
    json: false,
    help: false,
  };
  options.urls = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--ready") options.ready = value();
    else if (arg === "--state") options.state = resolve(value());
    else if (arg === "--status") {
      options.status = Number(value());
      if (!Number.isInteger(options.status) || options.status < 200 || options.status > 599)
        throw new InputError("--status needs a number from 200 to 599");
    } else if (arg === "--root") options.root = value();
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg.startsWith("-")) throw new InputError(`unknown argument: ${arg}`);
    else options.urls.push(arg);
  }
  if (options.help) return options;
  if (options.urls.length === 0) throw new InputError("give at least one address");
  for (const url of options.urls)
    if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol))
      throw new InputError(`not an http address: ${url}`);
  if (options.state !== "" && !existsSync(options.state))
    throw new InputError(`no such file: ${options.state}`);
  return options;
}

function isPlaywright(module: unknown): module is PlaywrightModule {
  return typeof module === "object" && module !== null && "chromium" in module;
}

async function loadTools(root: string): Promise<{ browser: Browser; axe: string }> {
  // Looked up by hand: the resolver of Bun may download a package that is
  // not installed, and this script installs nothing.
  const find = (name: string, file: string) => {
    for (let folder = resolve(root); ; folder = dirname(folder)) {
      const path = join(folder, "node_modules", name, file);
      if (existsSync(path)) return path;
      if (folder === dirname(folder))
        throw new InputError(
          `${name} is not installed in ${resolve(root)}: bun add -d playwright axe-core`,
        );
    }
  };
  const axe = readFileSync(find("axe-core", "axe.min.js"), "utf8");
  const module: unknown = await import(find("playwright", "index.mjs"));
  if (!isPlaywright(module)) throw new InputError("the installed playwright has no chromium");
  const browser = await module.chromium.launch().catch((error: unknown) => {
    throw new InputError(
      `Chromium does not start (${firstLine(error)}): bunx playwright install --only-shell chromium`,
    );
  });
  return { browser, axe };
}

async function run(options: ReturnType<typeof parseArgs>): Promise<number> {
  const { browser, axe } = await loadTools(options.root);
  try {
    const pages = await Promise.all(
      options.urls.map(async (url) => ({
        url,
        findings: await auditPage(browser, url, options, axe),
      })),
    );
    if (options.json) console.log(JSON.stringify({ pages }, null, 2));
    else
      for (const { url, findings } of pages) {
        const wrong = findings.filter(({ level }) => level === "wrong").length;
        console.log(`${url}: ${wrong} wrong, ${findings.length - wrong} to look at`);
        for (const { level, check, where, message } of findings)
          console.log(`  ${level.padEnd(5)}  ${check}  ${where}  ${message}`);
      }
    return pages.some(({ findings }) => findings.some(({ level }) => level === "wrong")) ? 1 : 0;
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
    if (!(error instanceof InputError)) throw error;
    console.error(`page-audit: ${error.message}`);
    console.error(`\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
