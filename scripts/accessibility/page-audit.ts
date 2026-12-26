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
 *   ring       an element takes the focus by Tab and nothing in the window
 *              looks different
 *   obscured   the element with the focus is covered by something else, or
 *              lies outside the window
 *   trap       Tab does not leave an element, or goes round in a part of the
 *              page that is not a dialog
 *   keyboard   Tab reaches nothing on a page that has something to operate
 *   reflow     the page, or the scroller that holds its h1 or main, scrolls
 *              sideways in a window 320 px wide
 *
 * What it lists for a person to look at (not counted as wrong):
 *   undecided  axe could not decide, for example text over a gradient
 *   advice     a rule of axe that is good practice and not part of WCAG
 *   pointer    an element with a pointer cursor that Tab cannot reach
 *   spacing    text that is cut off with the text spacing of WCAG 1.4.12
 *   frame      axe cannot look into a frame of another origin
 *   ring       the control itself keeps changing, so its ring is not judged;
 *              or a text field shows the focus by its text cursor alone
 *   keyboard   Tab reaches nothing and nothing looks operable
 *   reflow     content is cut off at 320 px, where the page cannot scroll
 *   limit      the walk stopped after 300 presses of Tab
 *   trap       Tab stays on the only control of a dialog
 *
 * A clean run is not conformance: it does not judge whether a name, an
 * alternative text or an order makes sense. It audits the page as it loads;
 * a dialog or a menu that opens later is the work of a component test.
 * pointer, reflow and spacing do not look into frames.
 *
 * It fails closed: another status than the one of --status (default: any
 * below 400), a page that leads to another address before the audit ends (a
 * query may gain parameters), or a page where the --ready element does not
 * show up in 10 seconds, is an input error and not a clean page.
 *
 * The text output prints three findings of one kind for a page and counts the
 * others; --json has them all.
 *
 * The ring is judged in pictures. Of controls that stand in the same place of
 * the markup and compute the same style with the focus, the first three are
 * judged, and when all three have a ring the others count as having one.
 *
 * Credentials, the values of the query and the fragment of an address may be
 * secrets: "..." stands for them in all that is printed. What stands in the
 * path, or in a fragment that is a route (`#/a`), is printed.
 *
 * It loads the given addresses, presses Tab and activates nothing. Give it a
 * development or test server.
 *
 * Exit codes:
 *   0  nothing is wrong (there may be lines to look at)
 *   1  at least one thing is wrong
 *   2  input error (no address, bad argument, a page that does not load or
 *      breaks off the audit, playwright, its Chromium or axe-core is not
 *      installed)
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
/** A date field, a player or a closed component has several stops of its own. */
const MAX_INNER_STOPS = 30;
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
  /** The window looks different with and without the focus. */
  readonly ringVisible: boolean | "unclear";
  readonly obscured: boolean;
  /** A field for text: its cursor shows the focus, which WCAG 2.4.7 accepts. */
  readonly hasCaret?: boolean;
  readonly inDialog: boolean;
  /** Its dialog has another control that Tab should reach. */
  readonly hasNeighbours?: boolean;
}

/**
 * How the walk ended: `left` the page was left, `cycle` Tab came back to an
 * element without leaving, `stuck` Tab stayed on one, `limit` too many stops.
 */
export type WalkEnd = "left" | "cycle" | "stuck" | "limit";

/** What the stops of a walk mean. */
export function judgeWalk(stops: readonly Stop[], end: WalkEnd, operable = true): Finding[] {
  const last = stops.at(-1);
  if (last === undefined)
    return [
      {
        level: operable ? "wrong" : "look",
        check: "keyboard",
        where: "page",
        message: `Tab reaches no element${operable ? "" : ", and nothing looks operable"}`,
      },
    ];
  const findings = stops.flatMap(({ where, ringVisible, obscured, hasCaret }): Finding[] => [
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
            level: hasCaret === true ? "look" : "wrong",
            check: "ring",
            where,
            message:
              hasCaret === true
                ? "shows the focus by its text cursor alone"
                : "looks the same with the focus",
          } as const,
        ]
      : []),
    ...(!obscured && ringVisible === "unclear"
      ? [
          {
            level: "look",
            check: "ring",
            where,
            message: "keeps changing, so its ring was not judged",
          } as const,
        ]
      : []),
  ]);
  // A dialog keeps the focus inside on purpose. With one stop in it Tab stays there.
  const onlyStop =
    last.inDialog &&
    last.hasNeighbours !== true &&
    stops.filter(({ inDialog }) => inDialog).length === 1;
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
      message: `the walk stopped here, after ${stops.length} stops; what follows was not checked`,
    });
  return findings;
}

/** The same finding in both colour schemes is one finding. */
export function withoutRepeats(findings: readonly Finding[]): Finding[] {
  return [...new Map(findings.map((finding) => [JSON.stringify(finding), finding])).values()];
}

// The parts of Playwright and axe-core in use. The script has no
// dependencies of its own; both packages come from the project.

interface Frame {
  evaluate<Result>(code: string | (() => Result | Promise<Result>)): Promise<Result>;
}

interface Page {
  url(): string;
  frames(): readonly Frame[];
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
      deep(root: ParentNode): Element[];
      controls(root: ParentNode): Element[];
      isFrame(element: Element): element is HTMLIFrameElement;
      takesFocus(element: Element | null): element is HTMLElement;
      setFocus(element: Element | null, on: boolean): void;
      parent(element: Element): Element | null;
      overflow(element: Element): string;
      look(element: Element): string;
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
    // Goes into open shadow roots and into frames of the same origin.
    active() {
      let found: Element | null = null;
      let inner = document.activeElement;
      while (inner !== null && !/^(?:body|html)$/.test(inner.localName)) {
        found = inner;
        inner =
          inner.shadowRoot?.activeElement ??
          (window.audit.isFrame(inner) ? inner.contentDocument?.activeElement : null) ??
          null;
      }
      return found;
    },
    deep: (root) =>
      [...root.querySelectorAll("*")].flatMap((element) =>
        element.shadowRoot === null
          ? [element]
          : [element, ...window.audit.deep(element.shadowRoot)],
      ),
    controls: (root) =>
      window.audit
        .deep(root)
        .filter(
          (element) =>
            element.matches(
              'a[href], button, input, select, textarea, summary, [contenteditable=""], [contenteditable=true], [tabindex]:not([tabindex^="-"]), [onclick], [role=button], [role=link], [role=checkbox], [role=switch], [role=tab], [role=option], [role=radio], [role^=menuitem]',
            ) &&
            !element.matches(":disabled, [inert] *, [inert], [aria-hidden=true]") &&
            element.checkVisibility({ visibilityProperty: true }),
        ),
    // By name and method: an element of a frame is no instance of this window's classes.
    isFrame: (element): element is HTMLIFrameElement => element.localName === "iframe",
    takesFocus: (element): element is HTMLElement => element !== null && "blur" in element,
    setFocus(element, on) {
      if (!window.audit.takesFocus(element)) return;
      if (on) element.focus({ preventScroll: true });
      else element.blur();
    },
    parent(element) {
      const root = element.getRootNode();
      return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
    },
    overflow: (element) => getComputedStyle(element).overflowX,
    // The tags and classes around an element, and how it is drawn now.
    look(element) {
      const path: string[] = [];
      for (let at: Element | null = element; at !== null; at = window.audit.parent(at))
        path.push(`${at.localName}.${at.getAttribute("class") ?? ""}`);
      const drawn = getComputedStyle(element);
      const { outline, outlineOffset, boxShadow, border, backgroundColor, color } = drawn;
      const colours = [outline, outlineOffset, boxShadow, border, backgroundColor, color];
      return [...path, ...colours, drawn.textDecoration, drawn.opacity].join("|");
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

/** Runs in the page: a frame that loads late would be checked while it is empty. */
async function loadFrames() {
  await Promise.all(
    [...document.querySelectorAll<HTMLIFrameElement>("iframe[loading=lazy]")].map(async (frame) => {
      const waits = frame.contentDocument?.URL === "about:blank" && frame.hasAttribute("src");
      if (!waits) return;
      const { promise, resolve: done } = Promise.withResolvers<unknown>();
      frame.addEventListener("load", done);
      setTimeout(done, 5000);
      frame.loading = "eager";
      await promise;
    }),
  );
}

/**
 * Runs in the page: axe takes white for the surface of a page without a
 * background, also where the browser paints a dark one.
 */
function paintCanvas() {
  const { style } = document.documentElement;
  if (style.getPropertyValue("background-color") === "canvas")
    style.removeProperty("background-color");
  const bare = [document.documentElement, document.body].every((element) => {
    const { backgroundColor, backgroundImage } = getComputedStyle(element);
    return backgroundColor === "rgba(0, 0, 0, 0)" && backgroundImage === "none";
  });
  if (bare) style.setProperty("background-color", "canvas");
}

async function runAxe(page: Page): Promise<Finding[]> {
  await Promise.all(page.frames().map(async (frame) => inFrame(frame.evaluate(paintCanvas))));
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
        if (id === "frame-tested")
          return {
            level: "look",
            check: "frame",
            where,
            message: "axe did not look into this frame: audit its address on its own",
          };
        const message = `${id}: ${help}`;
        return tags.includes("best-practice")
          ? { level: "look", check: "advice", where, message }
          : { level, check, where, message };
      }),
    );
  return [...list(violations, "wrong", "axe"), ...list(incomplete, "look", "undecided")];
}

/** A frame that hangs or goes away is no reason to stop: axe reports it as not checked. */
async function inFrame(work: Promise<unknown>): Promise<void> {
  await Promise.race([work, Bun.sleep(5000)]).catch(() => undefined);
}

/** Presses Tab until the focus leaves the page, and looks at every stop. */
async function walk(page: Page, judge: Page): Promise<{ stops: Stop[]; end: WalkEnd }> {
  const stops: Stop[] = [];
  const looks = new Map<string, Stop["ringVisible"][]>();
  let previous = -1;
  let inner = 0;
  // The page may have put the focus in its middle. Tab goes on from the last place with the
  // focus: the start of an open modal dialog, else the start of the page.
  await page.evaluate(() => {
    const native = [...document.querySelectorAll("dialog:modal")].at(-1);
    const dialog = window.audit.active()?.closest("[role=dialog], [role=alertdialog]") ?? null;
    const isModal =
      dialog !== null &&
      (dialog.matches("[aria-modal=true]") ||
        window.audit
          .controls(document.body)
          .every((other) => dialog.contains(other) || other.closest("[aria-hidden=true]")));
    const start = document.createElement("span");
    start.tabIndex = -1;
    (native ?? (isModal ? dialog : document.body)).prepend(start);
    start.focus();
    start.remove();
  });
  for (let presses = 0; presses < MAX_STOPS; presses++) {
    await page.keyboard.press("Tab");
    await page.evaluate(settle);
    const stop = await page.evaluate(() => {
      const element = window.audit.active();
      if (element === null) return null;
      const known = window.audit.order.get(element);
      const index = known ?? window.audit.order.size;
      window.audit.order.set(element, index);
      const home = element.ownerDocument;
      const view = home.defaultView ?? window;
      const box = element.getBoundingClientRect();
      const left = Math.max(box.left, 0);
      const top = Math.max(box.top, 0);
      const width = Math.min(box.right, view.innerWidth) - left;
      const height = Math.min(box.bottom, view.innerHeight) - top;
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
        element.getRootNode() !== home ||
        (hit.closest("label")?.control ?? null) === element;
      const covered = [0.1, 0.5, 0.9]
        .flatMap((x) => [0.1, 0.5, 0.9].map((y) => ({ x: left + width * x, y: top + height * y })))
        .every(({ x, y }) => {
          const hit = home.elementFromPoint(x, y);
          return hit !== null && !own(hit);
        });
      const dialog = element.closest("dialog, [role=dialog], [role=alertdialog]");
      const group = element.getAttribute("type") === "radio" ? element.getAttribute("name") : null;
      const place = { x: box.x, y: box.y, width: box.width, height: box.height };
      for (let frame = view.frameElement; frame;) {
        const around = frame.getBoundingClientRect();
        place.x += around.x + frame.clientLeft;
        place.y += around.y + frame.clientTop;
        frame = frame.ownerDocument.defaultView?.frameElement ?? null;
      }
      return {
        index,
        repeated: known !== undefined,
        frame: element.localName === "iframe",
        where: window.audit.describe(element),
        hasCaret:
          ("isContentEditable" in element && element.isContentEditable === true) ||
          element.matches(
            'textarea, input:not([type]), input:is([type=""], [type=text], [type=email], [type=password], [type=search], [type=tel], [type=url], [type=number])',
          ),
        inDialog: dialog !== null,
        hasNeighbours:
          dialog !== null &&
          window.audit
            .controls(dialog)
            .some(
              (other) =>
                other !== element &&
                "tabIndex" in other &&
                other.tabIndex === 0 &&
                (group === null || other.getAttribute("name") !== group),
            ),
        obscured: !unseen && (outside || covered),
        place,
        look: window.audit.look(element),
      };
    });
    if (stop === null) return { stops, end: "left" };
    // Inside a frame of another origin the frame stays the active element.
    if (stop.repeated && stop.index === previous && (stop.frame || ++inner < MAX_INNER_STOPS))
      continue;
    if (stop.repeated) return { stops, end: stop.index === previous ? "stuck" : "cycle" };
    previous = stop.index;
    inner = 0;
    const { where, inDialog, hasNeighbours, hasCaret, obscured, place, look } = stop;
    // Most rings are at the element, and a small picture is quick. Else the whole window counts.
    const near = clipAround(place);
    const judged = looks.get(look) ?? [];
    const ringVisible =
      obscured ||
      (judged.length >= 3 && judged.every((ring) => ring === true)) ||
      (near !== undefined && (await showsFocus(page, judge, place, near)) === true) ||
      (await showsFocus(page, judge, place));
    if (!obscured && judged.length < 3) looks.set(look, [...judged, ringVisible]);
    stops.push({ where, inDialog, hasNeighbours, hasCaret, obscured, ringVisible });
  }
  return { stops, end: "limit" };
}

interface Place {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** The part of the window with the element and its ring, undefined when it is no small part. */
function clipAround({ x, y, width, height }: Place): Place | undefined {
  const left = Math.max(0, Math.floor(x) - 16);
  const top = Math.max(0, Math.floor(y) - 16);
  const right = Math.min(VIEWPORT.width, Math.ceil(x + width) + 16);
  const bottom = Math.min(VIEWPORT.height, Math.ceil(y + height) + 16);
  const clip = { x: left, y: top, width: right - left, height: bottom - top };
  const small = clip.width * clip.height < (VIEWPORT.width * VIEWPORT.height) / 4;
  return clip.width > 0 && clip.height > 0 && small ? clip : undefined;
}

/**
 * Compares pictures of the window with the focus and without, two of each:
 * where the two of a kind differ, something else is changing.
 */
async function showsFocus(
  page: Page,
  judge: Page,
  place: Place,
  clip?: Place,
): Promise<Stop["ringVisible"]> {
  const options = { animations: "disabled", caret: "hide", timeout: READY_MS };
  const picture = () => page.screenshot(clip === undefined ? options : { ...options, clip });
  const focused = await picture();
  await page.evaluate(() => {
    window.audit.last = window.audit.active();
    window.audit.setFocus(window.audit.last, false);
  });
  await page.evaluate(settle);
  const blurred = await picture();
  const same = Buffer.from(focused).equals(Buffer.from(blurred));
  const blurredAgain = same ? blurred : await picture();
  await page.evaluate(() => window.audit.setFocus(window.audit.last, true));
  if (same) return false;
  await page.evaluate(settle);
  const pictures = [focused, blurred, blurredAgain, await picture()];
  return judge.evaluate(comparePictures, {
    pictures: pictures.map((bytes) => Buffer.from(bytes).toString("base64")),
    place,
  });
}

/** Runs in an empty page, which has a decoder for the pictures. */
async function comparePictures(input: { pictures: string[]; place: Place }) {
  const TILE = 16;
  const decoded = await Promise.all(
    input.pictures.map(async (text) => {
      const bytes = Uint8Array.from(atob(text), (letter) => letter.codePointAt(0) ?? 0);
      const image = await createImageBitmap(new Blob([bytes]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      context?.drawImage(image, 0, 0);
      return context?.getImageData(0, 0, image.width, image.height);
    }),
  );
  const [focused, blurred, blurredAgain, focusedAgain] = decoded;
  if (!focused || !blurred || !blurredAgain || !focusedAgain) return "unclear";
  /** The tiles of the window where two pictures differ by more than the rounding of a colour. */
  const changed = (one: ImageData, other: ImageData) => {
    const tiles = new Map<string, { column: number; row: number }>();
    for (let index = 0; index < one.data.length; index++) {
      if (Math.abs((one.data[index] ?? 0) - (other.data[index] ?? 0)) <= 8) continue;
      const pixel = Math.floor(index / 4);
      const column = Math.floor((pixel % one.width) / TILE);
      const row = Math.floor(pixel / one.width / TILE);
      tiles.set(`${column} ${row}`, { column, row });
    }
    return [...tiles.values()];
  };
  // A closed component or a frame of another origin does not take its inner focus back.
  if (
    changed(focusedAgain, blurredAgain).length === 0 &&
    changed(blurred, blurredAgain).length === 0
  )
    return changed(focused, blurred).length > 0;
  const restless = [...changed(focused, focusedAgain), ...changed(blurred, blurredAgain)];
  const isRing = changed(focused, blurred).some(
    ({ column, row }) =>
      !restless.some(
        (tile) => Math.abs(tile.column - column) <= 1 && Math.abs(tile.row - row) <= 1,
      ),
  );
  if (isRing) return true;
  const { x, y, width, height } = input.place;
  const touches = (tile: number, start: number, size: number) =>
    (tile + 1) * TILE > start - 8 && tile * TILE < start + size + 8;
  return restless.some(({ column, row }) => touches(column, x, width) && touches(row, y, height))
    ? "unclear"
    : false;
}

/** Elements that look clickable and that Tab does not reach. */
async function pointerOnly(page: Page): Promise<Finding[]> {
  const places = await page.evaluate(() => {
    // Tab skips tabindex="-1". In a composite widget the arrow keys reach it.
    const reachable =
      'a[href], button, input, select, textarea, summary, label, iframe, [tabindex]:not([tabindex^="-"]), [role=tab], [role=option], [role^=menuitem], [role=radio], [role=treeitem], [role=gridcell]';
    const inReachable = (element: Element | null): boolean =>
      element !== null &&
      (element.matches(reachable) ||
        window.audit.order.has(element) ||
        inReachable(window.audit.parent(element)));
    return window.audit
      .deep(document.body)
      .filter(
        (element) =>
          getComputedStyle(element).cursor === "pointer" &&
          // The cursor is inherited: the outermost element is the one that set it.
          getComputedStyle(window.audit.parent(element) ?? element).cursor !== "pointer" &&
          !inReachable(element) &&
          ![element, element.shadowRoot ?? element]
            .flatMap((root) => window.audit.deep(root))
            .some((inner) => inner.matches(reachable)) &&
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
  const found = await page.evaluate(() => {
    const root = document.documentElement;
    const elements = [...document.body.querySelectorAll("*")];
    // The overflow of `html`, else of `body`, is the one of the window.
    const windowOwner = window.audit.overflow(root) === "visible" ? document.body : root;
    const ancestors = (element: Element | null): Element[] =>
      element === null || element === root ? [] : [element, ...ancestors(element.parentElement)];
    // In an app shell not the window scrolls but a large box around the content.
    const shells = ["h1", "main, [role=main]"]
      .flatMap((selector) =>
        ancestors(
          [...document.querySelectorAll(selector)].find((element) => element.checkVisibility()) ??
            null,
        ),
      )
      .filter(
        (element) =>
          element !== windowOwner &&
          window.audit.overflow(element) !== "visible" &&
          getComputedStyle(element).scrollSnapType === "none" &&
          element.clientWidth >= innerWidth / 2 &&
          element.clientHeight >= innerHeight / 2,
      );
    return [root, ...new Set(shells)].flatMap((box) => {
      const width = box.scrollWidth - box.clientWidth;
      if (width <= 1) return [];
      const cut = /hidden|clip/.test(window.audit.overflow(box === root ? windowOwner : box));
      const edge =
        box === root ? root.clientWidth : box.getBoundingClientRect().left + box.clientWidth;
      const scrolls = (element: Element | null): boolean =>
        element !== null &&
        element !== box &&
        element !== document.body &&
        (window.audit.overflow(element) !== "visible" || scrolls(element.parentElement));
      const over = elements.filter(
        (element) =>
          element !== box &&
          box.contains(element) &&
          // The second case is a pseudo-element or a bare text that sticks out.
          (element.getBoundingClientRect().right > edge + 1 ||
            (element.scrollWidth > element.clientWidth + 1 &&
              element.clientWidth > 0 &&
              window.audit.overflow(element) === "visible")) &&
          !scrolls(element.parentElement) &&
          // What is closed on purpose is not cut off.
          (!cut ||
            (element.closest("[inert], [aria-hidden=true]") === null &&
              element.checkVisibility({ visibilityProperty: true, opacityProperty: true }))),
      );
      if (cut && over.length === 0) return [];
      // The innermost ones are the cause; what contains them is only stretched.
      const widest = over
        .filter((element) => !over.some((other) => other !== element && element.contains(other)))
        .slice(0, 3)
        .map((element) => window.audit.describe(element));
      return [{ width, cut, where: widest.length === 0 ? "page" : widest.join(", ") }];
    });
  });
  await page.setViewportSize(VIEWPORT);
  return found.map(({ width, cut, where }) => ({
    level: cut ? "look" : "wrong",
    check: "reflow",
    where,
    message: cut
      ? `may be cut off in a window of ${NARROW.width} px`
      : `the page is ${width} px wider than a window of ${NARROW.width} px`,
  }));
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

function parts(address: string) {
  const { origin, pathname, searchParams, hash } = new URL(address);
  const route = /^#!?\/./.test(hash) ? hash.replace(/\/$/, "") : "";
  return { page: `${origin}${pathname.replace(/\/$/, "")}${route}`, query: searchParams };
}

const withoutValues = (text: string): string =>
  text.replaceAll(/([?&][^=&]*=)[^&]+|([?&])[^=&]+(?=&|$)/g, "$1$2...");

/** An address without what may be a secret: credentials, the values of the query, the fragment. */
export function redact(address: string): string {
  const [, place = "", query = "", hash = ""] = /^([^?#]*)(\?[^#]*)?(#.*)?$/s.exec(address) ?? [];
  // A fragment that starts with a slash is the route of an app; any other may be a token.
  const fragment = /^#!?\//.test(hash) ? withoutValues(hash) : hash && "#...";
  return `${place.replace(/\/\/[^/]*@/, "//")}${withoutValues(query)}${fragment}`;
}

/** The same for every address in a message, also in one of the browser. */
export const redactAll = (text: string): string =>
  text.replaceAll(/https?:\/\/[^\s"<>]*[^\s"<>:,.;)]/gi, redact);

/**
 * Whether a page is still the one that was asked for. An app may add
 * parameters to the query, a slash at the end and an anchor; a hash that is
 * a route (`#/...`) is part of the address.
 */
export function isSamePlace(asked: string, reached: string): boolean {
  const [from, to] = [parts(asked), parts(reached)];
  return (
    from.page === to.page &&
    [...from.query].every(([name, value]) => to.query.getAll(name).includes(value))
  );
}

async function auditPage(
  browser: Browser,
  url: string,
  options: ReturnType<typeof parseArgs>,
  axe: string,
): Promise<Finding[]> {
  const context = await browser
    .newContext({
      viewport: VIEWPORT,
      // Transitions that respect the setting do not blur the measurement.
      reducedMotion: "reduce",
      ...(options.state === "" ? {} : { storageState: options.state }),
    })
    .catch((error: unknown) => {
      if (options.state === "") throw error;
      throw new InputError(`not a storage state: ${options.state} (${firstLine(error)})`);
    });
  try {
    const page = await context.newPage();
    // An expired session leads to the sign-in page, which answers 200 and has a heading too.
    const checkPlace = () => {
      if (!isSamePlace(url, page.url()))
        throw new InputError(
          `${url} leads to ${page.url()}: give that address, or a fresh --state for a page behind a sign-in`,
        );
    };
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
      .locator(`${options.ready} >> visible=true`)
      .first()
      .waitFor({ state: "visible", timeout: READY_MS })
      .catch(() => {
        throw new InputError(
          `${url}: "${options.ready}" is not visible after ${READY_MS / 1000} s; ${crashes.length === 0 ? "name an element of the finished page with --ready" : `the page failed with: ${crashes[0]}`}`,
        );
      });
    checkPlace();
    try {
      const findings = await measure(page, await context.newPage(), axe);
      checkPlace();
      return findings;
    } catch (error) {
      checkPlace();
      throw error instanceof InputError
        ? error
        : new InputError(`${url}: the audit broke off: ${firstLine(error)}`);
    }
  } finally {
    await context.close();
  }
}

/** Every check of one loaded page. `judge` is an empty page that compares pictures. */
async function measure(page: Page, judge: Page, axe: string): Promise<Finding[]> {
  await page.evaluate(installHelpers);
  await page.evaluate(loadFrames);
  // Evaluated by the browser's debugger, so no Content Security Policy refuses it.
  await Promise.all(page.frames().map(async (frame) => inFrame(frame.evaluate(axe))));

  const findings: Finding[] = [];
  for (const colorScheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    await page.evaluate(settle);
    findings.push(...(await runAxe(page)));
  }
  const { stops, end } = await walk(page, judge);
  const pointer = await pointerOnly(page);
  const operable =
    pointer.length > 0 ||
    (await page.evaluate(() => window.audit.controls(document.body).length > 0));
  findings.push(...judgeWalk(stops, end, operable), ...pointer);
  findings.push(...(await reflow(page)), ...(await textSpacing(page)));
  return withoutRepeats(findings);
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

/** How many findings of one kind the text output prints for a page. */
const SHOWN = 3;
const kindOf = ({ level, check, message }: Finding): string => `${level} ${check} ${message}`;

async function run(options: ReturnType<typeof parseArgs>): Promise<number> {
  const { browser, axe } = await loadTools(options.root);
  try {
    const pages = await Promise.all(
      options.urls.map(async (url) => ({
        url: redact(url),
        findings: await auditPage(browser, url, options, axe),
      })),
    );
    if (options.json) console.log(JSON.stringify({ pages }, null, 2));
    else
      for (const { url, findings } of pages) {
        const wrong = findings.filter(({ level }) => level === "wrong").length;
        console.log(`${url}: ${wrong} wrong, ${findings.length - wrong} to look at`);
        for (const same of Map.groupBy(findings, kindOf).values()) {
          for (const { level, check, where, message } of same.slice(0, SHOWN))
            console.log(`  ${level.padEnd(5)}  ${check}  ${where}  ${message}`);
          const [first] = same;
          if (first !== undefined && same.length > SHOWN)
            console.log(
              `  ${first.level.padEnd(5)}  ${first.check}  and ${same.length - SHOWN} more like this`,
            );
        }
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
    // Never 1, which says that a page was audited and has a fault.
    console.error(
      `page-audit: ${redactAll(error instanceof Error ? error.message : String(error))}`,
    );
    console.error(`\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
