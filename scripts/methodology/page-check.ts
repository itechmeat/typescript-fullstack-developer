#!/usr/bin/env bun
/// <reference lib="dom" />
/// <reference lib="dom.iterable" />
/**
 * Opens a page in a real browser, does what a person would do, and says what the page showed. The
 * project needs no package for it: the browser is one that the computer has.
 *
 *   bun page-check.ts <plan.json | -> [--url <base> | --dir <built folder>] [--allow-writes] [--json]
 *
 * --url           a running server. A path belongs into "open".
 * --dir           a built folder, served on a free port of 127.0.0.1. index.html is the answer for
 *                 the address of a page only, so a missing asset is 404.
 * --allow-writes  a request that no answer covers goes to its server whatever its method is. Without
 *                 it only GET and HEAD do, with the OPTIONS by which the browser asks another server for
 *                 permission to read. Any other could change real data, so it is not sent: the page
 *                 sees it fail, and the step during which it came names it.
 *
 * The plan is JSON, from a file or from stdin (-):
 *   answers  what the scripts of the page, and a form that is sent with POST, get in place of the server:
 *            { "url": "/api/books?author=woolf", "method", "status": 200, "json" or "text", "delay": ms,
 *            "fail": true, "times": n }. Only "url" is required. The first that fits wins. Without
 *            "method" it fits every method. After "times" uses the next one that fits has its turn.
 *   steps    a list, each with one key. The first is "open", and at least one is a check.
 *     open     a path                   type     { "<label or placeholder>": "<text>", ... }
 *     press    a key, such as Enter     click    the name of a button, a link or another control
 *     reload   true                     wait     ms
 *     sees     a text is visible        not      a text is not visible now
 *     at       the address of the page  asked    the page made a request with this address
 *     notAsked it made none since the start of the run. One that was held back counts as made
 *
 * An address fits when its path is equal and each parameter in the plan has the same value. One that
 * begins with "/" fits on every host. `sees`, `at`, `asked` and the search for a control wait up to
 * 5 seconds. `not` and `notAsked` judge the moment, but `not` waits for a page that shows some text:
 * an empty one proves nothing. Texts and names are compared without upper case and white space, names
 * as a whole. A number is not found inside a longer one, also not in 1,234 or 1.5.
 *
 * Visible is what a person sees after scrolling, with the content of fields: not what is hidden,
 * transparent, a password, for screen readers only or completely outside of a box that cuts it off and
 * that nobody can scroll, but also text in a transparent colour, scaled to nothing or of the size zero.
 * `type` replaces the content of a field at once, without a keydown for each letter; in a list it
 * chooses the option. A dialog of the browser (alert, confirm) is accepted and listed. A download is
 * not saved.
 *
 * Output: a line for each step. The first that fails ends the run, with the address, the visible
 * text (at most 1500 characters) and the requests. At the end always, without an influence on the
 * exit code: errors of the console, uncaught errors, and requests that failed and that no answer
 * covered. No header, no cookie and nothing typed into a password field is printed; what the page shows,
 * also in its other fields, logs or puts into an address is.
 *
 * The browser: CHROME_PATH, else Chrome, Chromium or Edge at the usual places, else one in the cache
 * of Playwright. The first that starts is taken; without its own sandbox only when it does not start
 * with it. Its profile is a new folder in TMPDIR, removed at the end and after a signal; after SIGKILL the
 * browser ends too, but the folder stays. Its settings and caches are in there as well, and it writes nothing
 * to the home of the user. Only where no program may be started in TMPDIR, or on Linux its path is
 * longer than about 40 characters, the browser leaves some entries in both.
 *
 * Not covered: uploads, frames, a second tab or window, WebSockets and workers. What a frame of another
 * site, a second tab or window, a WebSocket, a shared worker or a service worker writes does reach the
 * server, also without --allow-writes. A write of another worker is held back, but no step names it.
 *
 * Exit codes:
 *   0  every step is ok
 *   1  a step failed, also because the run reached its limit of 57 seconds
 *   2  input error, no step was done: a wrong plan or one without a check, no browser, a first
 *      address that does not load
 *   129, 130, 143  ended by SIGHUP, SIGINT or SIGTERM, after the browser and its profile were removed
 *
 * Needs: Bun with Bun.WebView (checked with 1.5.0), macOS or Linux.
 */

import { existsSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { constants, homedir, tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

const USAGE = `Usage: bun page-check.ts <plan.json | -> [--url <base> | --dir <built folder>] [--allow-writes] [--json]

Opens a page in a browser, does the steps of the plan and says what the page showed.

  --url <base>    a running server, for example http://localhost:5173
  --dir <folder>  a built folder, which the script serves itself
  --allow-writes  send also a POST, PUT, PATCH or DELETE that no answer covers
  --json          print the result as JSON
  --help, -h      print this text

A plan: { "answers": [{ "url": "/api/books", "json": [] }],
          "steps": [{ "open": "/books" }, { "type": { "Author": "woolf" } }, { "click": "Find" },
                    { "sees": "No books" }, { "asked": "/api/books?author=woolf" }] }
Answers: url, method, status, json or text, delay, fail, times.
Steps:   open, type, click, press, reload, wait; the checks sees, not, at, asked, notAsked.
Not held back without --allow-writes: what a second tab or window, a frame of another site, a
WebSocket, a shared worker or a service worker sends.

Exit codes: 0 every step ok, 1 a step failed, 2 input error; 129, 130 and 143 after a signal.`;

const WAIT_MS = 5000;
const LOAD_MS = 10_000;
/** Leaves time for the report within 60 seconds. */
const RUN_MS = 57_000;
const LATE = `the run reached its limit of ${RUN_MS / 1000} s`;
const SHOWN_TEXT = 1500;
const GET_BROWSER = "bunx playwright install --only-shell chromium";
const SILENT = "the page does not answer";

class InputError extends Error {}

// --- the plan ------------------------------------------------------------------------------------

export interface Answer {
  readonly url: string;
  readonly method?: string;
  readonly status?: number;
  readonly json?: unknown;
  readonly text?: string;
  readonly delay?: number;
  readonly fail?: boolean;
  readonly times?: number;
}

type Fields = Readonly<Record<string, unknown>>;
const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isText = (value: unknown): value is string => isString(value) && value.trim() !== "";
/** The browser reads "//host" as another server, and "/\\host" and one with a tab in it as well. */
const isPath = (value: unknown): boolean =>
  isText(value) &&
  value.startsWith("/") &&
  // Two servers, because one of them could be the host in the value.
  ["http://a", "http://b"].every((base) => URL.parse(value, base)?.origin === base);
const isAddress = (value: unknown): boolean =>
  isPath(value) || (isText(value) && /^https?:\/\//.test(value) && URL.canParse(value));
const isWhole = (from: number, to: number) => (value: unknown) =>
  Number.isInteger(value) && Number(value) >= from && Number(value) <= to;
const isFilled = (value: unknown): boolean =>
  isRecord(value) &&
  Object.keys(value).length > 0 &&
  Object.entries(value).every(([name, text]) => isText(name) && isString(text));
const KEYS =
  "Enter Tab Space Backspace Delete Escape ArrowLeft ArrowRight ArrowUp ArrowDown Home End PageUp PageDown";
const isKey = (value: unknown): boolean => isText(value) && KEYS.split(" ").includes(value);
const PATH = 'needs a path that begins with "/"';
const TEXT = "needs a text that is not empty";

/** What a value has to be, the same in words, and a right one. */
type Rule = readonly [isRight: (value: unknown) => boolean, needs: string, example: unknown];
type Rules = Readonly<Record<string, Rule>>;
const ANSWER: Rules = {
  url: [isAddress, PATH, "/api/books?author=woolf"],
  method: [(value) => isText(value) && /^[A-Z]+$/.test(value), "needs capitals", "POST"],
  status: [isWhole(200, 599), "needs a number from 200 to 599", 500],
  json: [() => true, "", []],
  text: [isString, "needs a text", "none"],
  delay: [isWhole(0, 30_000), "needs milliseconds up to 30000", 800],
  fail: [(value) => value === true, "needs true", true],
  times: [isWhole(1, 1000), "needs a number from 1 to 1000", 1],
};
const STEP = {
  open: [isPath, PATH, "/books"],
  type: [isFilled, "needs the label of a field with its text", { Author: "woolf" }],
  click: [isText, TEXT, "Save"],
  press: [isKey, `needs one of ${KEYS}`, "Enter"],
  reload: [(value) => value === true, "needs true", true],
  wait: [isWhole(1, 30_000), "needs milliseconds from 1 to 30000", 300],
  sees: [isText, TEXT, "3 books"],
  not: [isText, TEXT, "No books"],
  at: [isPath, PATH, "/sign-in"],
  asked: [isAddress, PATH, "/api/books?author=woolf"],
  notAsked: [isAddress, PATH, "/api/books"],
} as const satisfies Rules;
type Kind = keyof typeof STEP;
const isKind = (name: string): name is Kind => Object.hasOwn(STEP, name);
const CHECKS = "sees not at asked notAsked";

export interface Step {
  readonly kind: Kind;
  readonly value: unknown;
}

function wrong(where: string, needs: string, right: unknown): never {
  throw new InputError(`the plan: ${where} ${needs}, for example ${JSON.stringify(right)}`);
}

/** The object, when it has only known keys with right values. `more` completes an example. */
function check(value: unknown, where: string, rules: Rules, right: Fields, more: Fields): Fields {
  const names = Object.keys(rules).join(", ");
  if (!isRecord(value)) return wrong(where, `has to be an object with ${names}`, right);
  for (const [key, given] of Object.entries(value)) {
    const rule = Object.hasOwn(rules, key) ? rules[key] : undefined;
    if (rule === undefined) return wrong(`${where}.${key}`, `is unknown (known: ${names})`, right);
    const [isRight, needs, example] = rule;
    if (!isRight(given)) wrong(`${where}.${key}`, needs, { ...more, [key]: example });
  }
  return value;
}

function isAnswer(value: unknown, index: number): value is Answer {
  const [where, right] = [`answers[${index}]`, { url: "/api/books", json: [] }];
  const given = check(value, where, ANSWER, right, { url: right.url });
  if (given["url"] === undefined) wrong(`${where}.url`, PATH, right);
  if (["json", "text", "fail"].filter((key) => key in given).length > 1)
    wrong(where, 'needs only one of "json", "text" and "fail"', right);
  return true;
}

function readStep(value: unknown, index: number): Step {
  const [where, right] = [`steps[${index}]`, { click: "Save" }];
  const [[kind, content] = ["", ""], another] = Object.entries(
    check(value, where, STEP, right, {}),
  );
  if (another !== undefined || !isKind(kind))
    return wrong(where, `needs exactly one key of ${Object.keys(STEP).join(", ")}`, right);
  return { kind, value: content };
}

export function readPlan(source: string): { answers: Answer[]; steps: Step[] } {
  const right = { steps: [{ open: "/" }, { sees: "Welcome" }] };
  let plan: unknown;
  try {
    plan = JSON.parse(source);
  } catch (error) {
    wrong("it", `is not JSON (${messageOf(error)})`, right);
  }
  const rules: Rules = {
    answers: [Array.isArray, "has to be a list", [{ url: "/api/books", json: [] }]],
    steps: [Array.isArray, "has to be a list", right.steps],
  };
  const { answers, steps } = check(plan, "it", rules, right, right);
  const read = listOf(steps).map(readStep);
  if (read[0]?.kind !== "open") wrong("steps[0]", 'has to be "open"', { open: "/books" });
  if (!read.some(({ kind }) => CHECKS.split(" ").includes(kind)))
    wrong("steps", `has no check, so it proves nothing. Add one of ${CHECKS}`, right.steps[1]);
  return { answers: listOf(answers).filter(isAnswer), steps: read };
}

/** Whether the address of a request or of the page is the one that a plan names. */
export function fits(wanted: string, address: string): boolean {
  const own = new URL(address);
  if (!/^https?:$/.test(own.protocol)) return false;
  const want = new URL(wanted, own.origin);
  const query = [...want.searchParams];
  return (
    want.origin === own.origin &&
    want.pathname === own.pathname &&
    query.every(([name, value]) => own.searchParams.getAll(name).includes(value)) &&
    (want.hash === "" || want.hash === own.hash)
  );
}

/** The index of the answer for a request, or -1. `used` counts how often each one was given. */
export const pick = (
  answers: readonly Answer[],
  used: readonly number[],
  sent: { readonly method: string; readonly address: string },
): number =>
  answers.findIndex(
    ({ url, method = sent.method, times = Infinity }, index) =>
      method === sent.method && (used[index] ?? 0) < times && fits(url, sent.address),
  );

const plain = (text: string): string => text.replaceAll(/\s+/g, " ").trim().toLowerCase();
/** A label often ends with a mark that nobody writes into a plan. */
const nameOf = (text: string): string => plain(text).replace(/[\s*:]+$/, "") || plain(text);

/** Whether a page with this text shows the wanted one. "3 items" is not in "13 items". */
export function shows(text: string, wanted: string): boolean {
  const want = plain(wanted);
  const before = /^\d/.test(want) ? String.raw`(?<!\d[.,]?)` : "";
  const after = /\d$/.test(want) ? String.raw`(?![.,]?\d)` : "";
  return new RegExp(`${before}${RegExp.escape(want)}${after}`).test(plain(text));
}

// --- code that runs in the page ------------------------------------------------------------------

type Span = readonly [from: number, to: number];
/** What the boxes around a node leave of the page, from left to right and from top to bottom. */
type Part = readonly [x: Span, y: Span];

/** The address, and the text that a person can see with a line for each block. */
function readPage(): { address: string; text: string } {
  const seen = { opacityProperty: true, visibilityProperty: true };
  const all: Span = [-Infinity, Infinity];
  const nothing: Span = [Infinity, -Infinity];
  const open = { flow: [all, all], absolute: [all, all], fixed: [all, all] } as const;
  // One pixel is nothing: a box of that size is for screen readers only, and few end at a whole one.
  const inside = (overflow: string, span: Span, from: number, to: number): Span => {
    if (overflow === "visible") return span;
    const [low, high] = [Math.max(span[0], from), Math.min(span[1], to)];
    if (high - low <= 1) return nothing;
    // A person can scroll to all that is in it.
    return /auto|scroll/.test(overflow) ? all : [low, high];
  };
  // What has no place of its own is only gone where nothing is left.
  const isCut = (boxes: readonly DOMRect[], [x, y]: Part): boolean =>
    x === nothing ||
    y === nothing ||
    (boxes.length > 0 &&
      !boxes.some(
        ({ left, right, top, bottom }) =>
          Math.min(right - x[0], x[1] - left, bottom - y[0], y[1] - top) > 1,
      ));
  let text = "";
  // What is positioned can stand outside of a box around it that cuts off the others.
  const read = (node: Node, around: Readonly<Record<keyof typeof open, Part>>): void => {
    if (node instanceof Text) {
      const parent = node.parentElement;
      const range = document.createRange();
      range.selectNodeContents(node);
      if (isCut([...range.getClientRects()], around.flow)) return;
      if (parent && getComputedStyle(parent).visibility !== "visible") return;
      // One without a box of its own says nothing about the boxes around it.
      let box = parent;
      while (box && getComputedStyle(box).display === "contents") box = box.parentElement;
      if (box?.checkVisibility({ opacityProperty: true }) !== false)
        text += node.data.replaceAll(/\s+/g, " ");
    }
    if (!(node instanceof Element) || node.matches("script, style, noscript, template")) return;
    const style = getComputedStyle(node);
    const { display, position } = style;
    const box = node.getBoundingClientRect();
    const isInline = /^(?:inline|contents)$/.test(display);
    if (display === "none") return;
    // A dialog or a popover that is open lies above the page.
    const outer = node.matches(":modal, :popover-open") ? open : around;
    const [x, y] = outer[position === "absolute" || position === "fixed" ? position : "flow"];
    // The window clips for the body.
    const flow: Part =
      isInline || node === document.body
        ? [x, y]
        : [
            inside(style.overflowX, x, box.left, box.right),
            inside(style.overflowY, y, box.top, box.bottom),
          ];
    const { transform, translate, rotate, scale, perspective, filter, backdropFilter } = style;
    const holdsFixed =
      [transform, translate, rotate, scale, perspective, filter, backdropFilter].some(
        (value) => value !== "none",
      ) ||
      /paint|layout|strict|content/.test(style.contain) ||
      /trans|rotate|scale|perspective|filter/.test(style.willChange) ||
      style.contentVisibility === "auto";
    const inner = {
      flow,
      absolute: holdsFixed || position !== "static" ? flow : outer.absolute,
      fixed: holdsFixed ? flow : outer.fixed,
    };
    const inline = display.startsWith("inline") ? " " : "\n";
    const edge = isInline ? "" : inline;
    if (node.matches("br")) text += "\n";
    text += edge;
    // The second is a way to show something to screen readers only.
    if (!isInline && style.contentVisibility === "hidden") return;
    if (/^inset\((?:50|100)%\)$/.test(style.clipPath)) return;
    if (node.matches("input, textarea, select")) {
      if (isCut([box], flow) || !node.checkVisibility(seen)) return;
      const secret = "[type=password], [type=checkbox], [type=radio], [type=range], [type=file]";
      if (node instanceof HTMLSelectElement) text += node.selectedOptions[0]?.label ?? "";
      else if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)
        text += node.matches(secret) ? "" : node.value || node.placeholder;
    } else {
      const slotted = node instanceof HTMLSlotElement ? node.assignedNodes() : [];
      const children = slotted.length > 0 ? slotted : (node.shadowRoot ?? node).childNodes;
      const isFolded = node.matches("details:not([open])");
      for (const child of children)
        if (!isFolded || (child instanceof Element && child.matches("summary"))) read(child, inner);
    }
    text += edge;
  };
  read(document.body, open);
  return { address: location.href, text: text.replaceAll(/ *\n\s*/g, "\n").trim() };
}

type Reached = { readonly x: number; readonly y: number } | { readonly why: string };

/** Runs on a control: scrolls to it and says where a person would click, or why nobody can. */
function reach(this: Element): Reached {
  if (this.matches(":disabled")) return { why: "is disabled" };
  if ("readOnly" in this && this.readOnly === true) return { why: "is read-only" };
  const root = this.getRootNode();
  const labels = "labels" in this && this.labels instanceof NodeList ? [...this.labels] : [];
  let why = "";
  // A control that is hidden for the eye is used by its label.
  for (const target of [this, ...labels]) {
    if (!(target instanceof Element)) continue;
    target.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
    const box = [...target.getClientRects()].find(({ width, height }) => width > 0 && height > 0);
    if (box === undefined) {
      why ||= "has no place on the page";
      continue;
    }
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const hit = (root instanceof ShadowRoot ? root : document).elementFromPoint(x, y);
    if (hit === null) {
      why ||= "lies outside the window";
      continue;
    }
    // A link inside the label keeps the click for itself.
    const label = hit.closest("a, button, label");
    if (this.contains(hit) || (label instanceof HTMLLabelElement && label.control === this))
      return { x, y };
    // What stands around it gets the click when it is clipped or has `pointer-events: none`.
    const how = hit.contains(this) ? "does not get the click, it goes to" : "is covered by";
    why ||= `${how} ${hit.outerHTML.slice(0, 100).split(">", 1).join("")}>`;
  }
  return { why };
}

/** Runs on a field: chooses an option, sets a date, or marks the old text for the new one. */
function fill(this: Element, text: string): string {
  if (this instanceof HTMLSelectElement) {
    const labels = [...this.options].map(({ label }) => label.trim());
    const index = labels.findIndex((label) => label.toLowerCase() === text.trim().toLowerCase());
    if (index === -1) return `has only the options ${labels.join(", ")}`;
    if (this.options[index]?.matches(":disabled")) return `has the option "${text}" disabled`;
    this.selectedIndex = index;
  } else if (
    this.matches("[type=date], [type=time], [type=month], [type=week], [type^=datetime]")
  ) {
    // The setter of the class: a framework may have put its own on the element.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(this, text);
    if ("value" in this && this.value !== text) return "needs a value such as 2026-01-31 or 09:30";
  } else {
    if (this instanceof HTMLElement) this.focus();
    if (this instanceof HTMLInputElement || this instanceof HTMLTextAreaElement) this.select();
    else getSelection()?.selectAllChildren(this);
    return "marked";
  }
  for (const name of ["input", "change"]) this.dispatchEvent(new Event(name, { bubbles: true }));
  return "";
}

// --- the browser ---------------------------------------------------------------------------------

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const listOf = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : []);

/** A value inside the data of the browser. */
const at = (value: unknown, path: string): unknown =>
  path.split(".").reduce((inner, key) => (isRecord(inner) ? inner[key] : undefined), value);
const textAt = (value: unknown, path: string): string => {
  const found = at(value, path);
  return isString(found) ? found : "";
};

async function within<Result>(ms: number, work: Promise<Result>, late: string): Promise<Result> {
  const { promise, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error(late)), ms);
  return Promise.race([work, promise]).finally(() => clearTimeout(timer));
}

const loading = async (work: Promise<unknown>, url: string) =>
  within(LOAD_MS, work, `nothing came in ${LOAD_MS / 1000} s`).catch((error: unknown) => {
    throw new InputError(`${url} does not load: ${messageOf(error)}`);
  });

/**
 * Asks again until the answer is yes. False when the time is over. An error counts only then: between
 * two pages, or while a part is exchanged, what was found is gone for a moment.
 */
async function until(ms: number, holds: () => Promise<boolean> | boolean): Promise<boolean> {
  for (const end = performance.now() + ms; ; await Bun.sleep(25)) {
    const isLast = performance.now() >= end;
    try {
      if (await holds()) return true;
      if (isLast) return false;
    } catch (error) {
      if (performance.now() >= end) throw error;
    }
  }
}

/** The browsers of this computer, in the order in which they are tried. */
function browsers(): string[] {
  const { CHROME_PATH: own = "", PLAYWRIGHT_BROWSERS_PATH: other } = process.env;
  if (own !== "" && !existsSync(own)) throw new InputError(`CHROME_PATH names no file: ${own}`);
  if (own !== "") return [own];
  const isMac = process.platform === "darwin";
  const macs = ["Google Chrome", "Chromium", "Microsoft Edge"].flatMap((name) =>
    ["/", homedir()].map((root) => join(root, `Applications/${name}.app/Contents/MacOS/${name}`)),
  );
  const names = ["google-chrome", "chromium", "chromium-browser", "microsoft-edge"];
  const others = names.flatMap((name) => [Bun.which(name) ?? "", `/usr/bin/${name}`]);
  const cwd = other ?? join(homedir(), isMac ? "Library/Caches" : ".cache", "ms-playwright");
  const cached = ["{chrome-headless-shell,headless_shell,chrome}", "*.app/Contents/MacOS/*"]
    .map((file) => new Bun.Glob(`chromium*/*/${file}`))
    .flatMap((glob) => (existsSync(cwd) ? [...glob.scanSync({ cwd })] : []))
    // The newest first.
    .toSorted((a, b) => Number(/\d+/.exec(b)) - Number(/\d+/.exec(a)));
  const all = [...(isMac ? macs : others), ...cached.map((path) => join(cwd, path))];
  return [...new Set(all)].filter((path) => path !== "" && existsSync(path));
}

type OnData = (data: unknown) => void;
type OnConsole = (kind: string, parts: readonly unknown[]) => void;

/** Two empty pages in this browser, or nothing when it does not start. */
async function launch(path: string, argv: string[], profile: string, onConsole: OnConsole) {
  for (const end = performance.now() + 1000; ; await Bun.sleep(10))
    try {
      const blank = async () => {
        const view = new Bun.WebView({
          width: 1280,
          height: 800,
          dataStore: { directory: profile },
          backend: { type: "chrome", path, argv },
          console: (kind: string, ...parts: unknown[]) => onConsole(kind, parts),
        });
        await within(LOAD_MS, view.navigate("about:blank"), "it does not start");
        return view;
      };
      return { helper: await blank(), view: await blank() };
    } catch (error) {
      Bun.WebView.closeAll();
      // Bun 1.5.0 starts no second browser until it has noticed the end of the first.
      const isEarly = messageOf(error).startsWith("Failed to spawn") && performance.now() < end;
      if (!isEarly) return undefined;
    }
}

/**
 * The browser writes to TMPDIR and to the home of the user beside its profile, and Bun 1.5.0 gives it the
 * environment that Bun was started with, whatever is changed later. So a small program in the profile
 * leads all of that into the profile and becomes the browser. HOME stays: on Linux the certificates that
 * the user trusts are below it, in one of two places.
 */
function inProfile(path: string, profile: string): string {
  const starter = join(profile, "start");
  const quoted = `'${resolve(path).replaceAll("'", String.raw`'\''`)}'`;
  const lines = [
    "#!/bin/sh",
    'own="${0%/*}"',
    'export TMPDIR="$own" CFFIXED_USER_HOME="$own" XDG_CONFIG_HOME="$own" XDG_CACHE_HOME="$own"',
    '[ -d "${XDG_DATA_HOME:-$HOME/.local/share}/pki" ] || export XDG_DATA_HOME="$own"',
    `exec ${quoted} "$@"`,
    "",
  ];
  writeFileSync(starter, lines.join("\n"), { mode: 0o700 });
  return starter;
}

/** The first browser that starts. */
async function start(profile: string, onConsole: OnConsole) {
  if (!("WebView" in Bun)) throw new InputError("this Bun has no Bun.WebView: update Bun");
  const found = browsers();
  const always = ["--use-mock-keychain", "--password-store=basic"];
  for (const path of found)
    // By itself only where the starter does not work: no program may be started in TMPDIR, or its path is
    // so long that a socket in the profile has no room for its name.
    for (const program of [inProfile(path, profile), path])
      for (const argv of [always, [...always, "--no-sandbox"]]) {
        const views = await launch(program, argv, profile, onConsole);
        if (views !== undefined) return views;
      }
  const none = found.length === 0 ? "there is no Chrome, Chromium or Edge" : "no browser starts";
  const tried = found.map((path) => `\n  tried: ${path}`).join("");
  throw new InputError(`${none}. This gets one: ${GET_BROWSER}${tried}`);
}

/** Bun.WebView takes one command at a time, so each waits for the one before. */
function inTurn(view: Bun.WebView) {
  let last: Promise<unknown> = Promise.resolve();
  return async (method: string, params: Fields = {}): Promise<unknown> => {
    const next = last.then(async () => within(LOAD_MS, view.cdp(method, params), SILENT));
    last = next.catch(() => undefined);
    return next;
  };
}

/**
 * A second session with the page of `view`. A dialog and a paused request hold the page, and with it the
 * command that waits for the page. What ends them cannot stand behind that one, so it goes this way.
 */
async function besides(view: Bun.WebView, helper: Bun.WebView, hears: Map<string, OnData>) {
  const send = inTurn(helper);
  const targetId = textAt(await view.cdp("Target.getTargetInfo", {}), "targetInfo.targetId");
  const attached = await send("Target.attachToTarget", { targetId, flatten: false });
  const sessionId = textAt(attached, "sessionId");
  const answers = new Map<unknown, string>();
  helper.addEventListener("Target.receivedMessageFromTarget", (event) => {
    if (!("data" in event)) return;
    const data: unknown = JSON.parse(textAt(event.data, "message"));
    if (at(data, "id") === undefined) hears.get(textAt(data, "method"))?.(at(data, "params"));
    else answers.set(at(data, "id"), textAt(data, "error.message"));
  });
  let count = 0;
  const tell = (method: string, params: Fields = {}): number => {
    const message = JSON.stringify({ id: ++count, method, params });
    // Nobody waits for it: the page may be gone by then.
    void send("Target.sendMessageToTarget", { sessionId, message }).catch(() => undefined);
    return count;
  };
  return {
    tell,
    /** The same, for what everything after it relies on. */
    demand: async (method: string, params: Fields = {}): Promise<void> => {
      const id = tell(method, params);
      const error = (await until(WAIT_MS, () => answers.has(id))) ? answers.get(id) : SILENT;
      if (error !== "") throw new InputError(`${method} failed: ${error}`);
    },
  };
}

interface Sent {
  readonly id: string;
  readonly kind: string;
  readonly method: string;
  readonly address: string;
  outcome: string;
}
const keyOf = (id: string, method: string, address: string) => `${id} ${method} ${address}`;

const BUTTONS =
  /^(?:button|link|tab|checkbox|radio|switch|option|menuitem\w*|treeitem|DisclosureTriangle|combobox)$/;
const FIELDS = /^(?:textbox|searchbox|combobox|spinbutton|listbox|Date|DateTime|InputTime)$/;

/** A page in the browser, with the answers of the plan in place of the server. */
async function openPage(
  base: URL,
  answers: readonly Answer[],
  allowWrites: boolean,
  profile: string,
) {
  const errors: string[] = [];
  const sent: Sent[] = [];
  const used = answers.map(() => 0);
  /** What was decided here about a request. The browser may tell of it before or after the request. */
  const decided = new Map<string, number | "not sent">();

  const { view, helper } = await start(profile, (kind, parts) => {
    const texts = parts.map((part) => textAt(part, "description") || String(part));
    const text = texts.shift()?.replaceAll(/%[sdifoOc]/g, () => texts.shift() ?? "") ?? "";
    if (/^(?:error|assert)$/.test(kind)) errors.push(`console: ${[text, ...texts].join(" ")}`);
  });
  const send = inTurn(view);
  const hears = new Map<string, OnData>();
  const { tell, demand } = await besides(view, helper, hears);
  const on = (name: string, listen: OnData) =>
    view.addEventListener(name, (event) => {
      if ("data" in event) listen(event.data);
    });
  const ended = (data: unknown, outcome: string) => {
    const request = sent.findLast(({ id }) => id === textAt(data, "requestId"));
    // A missing script is reported as 404 first and as cancelled then.
    if (request !== undefined && !/^[45]/.test(request.outcome)) request.outcome = outcome;
  };

  on("Runtime.exceptionThrown", (data) => {
    const thrown = at(data, "exceptionDetails.exception");
    const text = textAt(thrown, "description") || String(at(thrown, "value"));
    errors.push(`${textAt(data, "exceptionDetails.text")}: ${text}`);
  });
  on("Log.entryAdded", (data) => {
    // A failed request gets a line of its own.
    if (textAt(data, "entry.level") === "error" && textAt(data, "entry.source") !== "network")
      errors.push(`browser: ${textAt(data, "entry.text")}`);
  });
  hears.set("Page.javascriptDialogOpening", (data) => {
    errors.push(`${textAt(data, "type")} was accepted: ${textAt(data, "message")}`);
    const promptText = textAt(data, "defaultPrompt");
    tell("Page.handleJavaScriptDialog", { accept: true, promptText });
  });
  on("Network.requestWillBeSent", (data) => {
    if (isRecord(at(data, "redirectResponse"))) ended(data, "redirect");
    const [id, kind] = [textAt(data, "requestId"), textAt(data, "type")];
    const [method, address] = [textAt(data, "request.method"), textAt(data, "request.url")];
    // The browser asks for permission and for an icon by itself.
    if (method === "OPTIONS" || !/^http(?!.*\/favicon\.ico$)/.test(address)) return;
    sent.push({ id, kind, method, address, outcome: "no answer yet" });
  });
  on("Network.responseReceived", (data) => ended(data, String(at(data, "response.status"))));
  on("Network.loadingFailed", (data) =>
    ended(data, at(data, "canceled") === true ? "cancelled" : textAt(data, "errorText")),
  );
  hears.set("Fetch.requestPaused", (data) => {
    const requestId = textAt(data, "requestId");
    const [method, address] = [textAt(data, "request.method"), textAt(data, "request.url")];
    const wanted = textAt(data, "request.headers.Access-Control-Request-Method");
    // The question of the browser before a request to another origin is judged like that request.
    const purpose = wanted || method;
    const isRead = /^(?:GET|HEAD)$/.test(purpose);
    // A page comes from the server. A form that is sent without a script gets its answer from the plan.
    const isPage = isRead && textAt(data, "resourceType") === "Document";
    const index = isPage ? -1 : pick(answers, used, { method: purpose, address });
    const answer = answers[index];
    if (answer === undefined && (allowWrites || isRead)) {
      tell("Fetch.continueRequest", { requestId });
      return;
    }
    const headers = {
      "content-type": answer?.json === undefined ? "text/plain;charset=utf-8" : "application/json",
      "cache-control": "no-store",
      "access-control-allow-origin": base.origin,
      "access-control-allow-credentials": "true",
      "access-control-allow-methods": wanted,
      "access-control-allow-headers": textAt(
        data,
        "request.headers.Access-Control-Request-Headers",
      ),
    };
    const responseHeaders = Object.entries(headers).map(([name, value]) => ({ name, value }));
    if (wanted !== "") {
      tell("Fetch.fulfillRequest", { requestId, responseCode: 204, responseHeaders });
      return;
    }
    const key = keyOf(textAt(data, "networkId"), method, address);
    if (answer === undefined) {
      decided.set(key, "not sent");
      tell("Fetch.failRequest", { requestId, errorReason: "Aborted" });
      return;
    }
    decided.set(key, index);
    used[index] = (used[index] ?? 0) + 1;
    const { status: responseCode = 200, json, text = "", delay = 0, fail = false } = answer;
    const body = Buffer.from(json === undefined ? text : JSON.stringify(json)).toString("base64");
    setTimeout(() => {
      if (fail) tell("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
      else tell("Fetch.fulfillRequest", { requestId, responseCode, responseHeaders, body });
    }, delay);
  });

  for (const domain of ["Network", "Runtime", "Log"]) await send(`${domain}.enable`);
  await demand("Page.enable");
  // A page could save files into the folder of the user, without a question.
  await demand("Page.setDownloadBehavior", { behavior: "deny" });
  const paths = answers.map(({ url }) => new URL(url, base).pathname);
  const covered = paths.map((path) => `*${path.replaceAll(/[*?\\]/g, "?")}*`);
  const patterns = (allowWrites ? covered : ["*"]).map((urlPattern) => ({ urlPattern }));
  if (patterns.length > 0) {
    // A service worker would ask the server, past the answers.
    await send("Network.setBypassServiceWorker", { bypass: true });
    await demand("Fetch.enable", { patterns });
  }

  const ask = async (code: string) => within(WAIT_MS, view.evaluate(code), SILENT);
  const look = async () => {
    const seen = await ask(`(${readPage.toString()})()`);
    return { address: textAt(seen, "address"), text: textAt(seen, "text") };
  };
  return {
    view,
    sent,
    errors,
    ask,
    /** What the page shows. Between two pages there is none for a moment. */
    look: async () => look().catch(async () => Bun.sleep(100).then(look)),
    open: async (url: string) => {
      const [page, fragment] = url.split("#");
      // Only another fragment: the same page goes on, and nothing loads.
      if (fragment !== undefined && String(await ask("location.href")).split("#")[0] === page)
        await ask(`void (location.href = ${JSON.stringify(url)})`);
      else await loading(view.navigate(url), url);
    },
    reload: async () => loading(view.reload(), "the page"),
    /** The controls of a kind, with the names that the browser gives to screen readers. */
    controls: async (roles: RegExp) =>
      listOf(at(await send("Accessibility.getFullAXTree"), "nodes")).flatMap((node) => {
        const id = at(node, "backendDOMNodeId");
        const isOne = at(node, "ignored") !== true && roles.test(textAt(node, "role.value"));
        return isOne && typeof id === "number" ? [{ id, name: textAt(node, "name.value") }] : [];
      }),
    placeholder: async (backendNodeId: number): Promise<string> => {
      const list = listOf(at(await send("DOM.describeNode", { backendNodeId }), "node.attributes"));
      const value = list[list.indexOf("placeholder") + 1];
      return list.includes("placeholder") && isString(value) ? value : "";
    },
    run: async (backendNodeId: number, code: typeof reach | typeof fill, value = "") => {
      const objectId = textAt(await send("DOM.resolveNode", { backendNodeId }), "object.objectId");
      const functionDeclaration = code.toString();
      const call = { objectId, functionDeclaration, arguments: [{ value }], returnByValue: true };
      return at(await send("Runtime.callFunctionOn", call), "result.value");
    },
    requests: () =>
      sent.map(({ id, kind, method, address, outcome }) => {
        const decision = decided.get(keyOf(id, method, address));
        const from = typeof decision === "number" ? ` (answers[${decision}])` : "";
        return {
          isShown: /^(?:XHR|Fetch|Document|Ping|EventSource)$/.test(kind),
          isFault: decision === undefined && /^(?:[45]\d\d|net::.*)$/.test(outcome),
          isKept: decision === "not sent",
          name: `${method} ${address.replace(base.origin, "")}`,
          outcome: `${decision === "not sent" ? decision : outcome}${from}`,
        };
      }),
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

/** The place of the control with this name, once a person could use it, or the reason why not. */
async function find(page: Page, roles: RegExp, name: string) {
  const what = roles === FIELDS ? "field" : "button or link";
  const found = { id: 0, x: 0, y: 0, why: "" };
  await until(WAIT_MS, async () => {
    const all = await page.controls(roles);
    let fitting = all.filter((one) => nameOf(one.name) === nameOf(name));
    if (fitting.length === 0 && roles === FIELDS) {
      const hints = await Promise.all(all.map(async ({ id }) => page.placeholder(id)));
      fitting = all.filter((_, index) => nameOf(hints[index] ?? "") === nameOf(name));
    }
    const [one, another] = fitting;
    if (one === undefined || another !== undefined) {
      const names = few(
        all.map((other) => `"${other.name}"`),
        30,
      );
      found.why = `${fitting.length === 0 ? "nothing" : `not only one ${what}`} has the name "${name}"; there are: ${names.join(", ") || "none"}`;
      return false;
    }
    const place = await page.run(one.id, reach);
    const why = textAt(place, "why");
    found.why = why === "" ? "" : `the ${what} "${name}" ${why}`;
    Object.assign(found, { id: one.id, x: Number(at(place, "x")), y: Number(at(place, "y")) });
    return why === "";
  });
  return found;
}

/** Does one step. The result is the reason of a failure, or an empty text. */
async function doStep(page: Page, base: URL, { kind, value }: Step): Promise<string> {
  const { view } = page;
  const text = isString(value) ? value : "";
  const wasAsked = () => page.sent.some(({ address }) => fits(text, address));
  const late = `after ${WAIT_MS / 1000} s`;
  switch (kind) {
    case "open":
      await page.open(new URL(text, base).href);
      return "";
    case "reload":
      await page.reload();
      return "";
    case "wait":
      await Bun.sleep(Number(value));
      return "";
    case "press":
      await within(WAIT_MS, view.press(text), SILENT);
      return "";
    case "click": {
      const { x, y, why } = await find(page, BUTTONS, text);
      if (why === "") await within(WAIT_MS, view.click(x, y), SILENT);
      return why;
    }
    case "type":
      for (const [name, content] of Object.entries(isRecord(value) ? value : {})) {
        const { id, why } = await find(page, FIELDS, name);
        if (why !== "") return why;
        const done = await page.run(id, fill, String(content));
        const enter = async () =>
          content === "" ? view.press("Backspace") : view.type(String(content));
        if (done === "marked") await within(WAIT_MS, enter(), SILENT);
        else if (done !== "") return `the field "${name}" ${String(done)}`;
      }
      return "";
    case "sees": {
      const isSeen = await until(WAIT_MS, async () => shows((await page.look()).text, text));
      return isSeen ? "" : `the text is not visible ${late}`;
    }
    case "not": {
      const hasText = await until(WAIT_MS, async () => (await page.look()).text !== "");
      if (!hasText) return `the page shows no text at all ${late}, so nothing is proved`;
      return shows((await page.look()).text, text) ? "the text is visible" : "";
    }
    case "at": {
      const isThere = await until(WAIT_MS, async () => fits(text, (await page.look()).address));
      return isThere ? "" : `the page is at another address ${late}`;
    }
    case "asked":
      return (await until(WAIT_MS, wasAsked)) ? "" : `the page made no such request ${late}`;
    case "notAsked":
      break;
  }
  return wasAsked() ? "the page made such a request" : "";
}

// --- the run -------------------------------------------------------------------------------------

/** Serves a built folder: a file, index.html for the address of a page, else 404. */
function serve(folder: string) {
  const root = existsSync(folder) ? realpathSync(folder) : folder;
  const fileAt = (path: string): string => {
    try {
      const real = realpathSync(join(root, decodeURIComponent(path)));
      if (statSync(real).isDirectory()) return fileAt(join(path, "index.html"));
      return real.startsWith(root + sep) ? real : "";
    } catch {
      return "";
    }
  };
  if (fileAt("index.html") === "")
    throw new InputError(`--dir needs a folder with an index.html that lies in it: ${folder}`);
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch({ url, method, headers }) {
      const isRead = method === "GET" || method === "HEAD";
      const isPage = headers.get("sec-fetch-mode") === "navigate";
      const path = fileAt(new URL(url).pathname) || (isPage ? fileAt("index.html") : "");
      return isRead && path !== ""
        ? new Response(Bun.file(path))
        : new Response("not found", { status: 404 });
    },
  });
}

const cut = (text: string, most: number): string =>
  text.length > most ? `${text.slice(0, most)}\n[cut, ${text.length} characters]` : text;
const few = (lines: readonly string[], most: number): string[] =>
  lines.length > most ? [...lines.slice(0, most), `and ${lines.length - most} more`] : [...lines];
const block = (title: string, lines: readonly string[]): string =>
  [title, ...lines.flatMap((line) => line.split("\n"))].join("\n    ");

interface Failure {
  readonly why: string;
  readonly address: string;
  readonly text: string;
  readonly requests: readonly string[];
}

async function run(options: Options, closers: (() => void)[]): Promise<number> {
  const file = options.plan === "-" ? Bun.stdin : Bun.file(options.plan);
  const { answers, steps } = readPlan(await file.text());
  const server = options.dir === "" ? undefined : serve(resolve(options.dir));
  closers.push(() => void server?.stop(true));
  const base = new URL(server?.url ?? options.url);
  const profile = mkdtempSync(join(tmpdir(), "page-check-"));
  closers.push(() => {
    if ("WebView" in Bun) Bun.WebView.closeAll();
    // The helpers of the browser end a moment after it, and one that still writes makes the folder again.
    const isAlive = () => Bun.spawnSync(["pgrep", "-f", profile]).exitCode === 0;
    if (Bun.which("pgrep") !== null)
      for (let round = 0; round < 40 && isAlive(); round++) Bun.sleepSync(50);
    rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
  });

  const end = performance.now() + RUN_MS;
  const opening = openPage(base, answers, options.allowWrites, profile);
  const page = await within(RUN_MS, opening, "the browser does not start");
  /** `from` is the number of the requests before the step. */
  const done: { step: string; ok: boolean; from: number }[] = [];
  let failure: Failure | undefined;
  for (const step of steps) {
    const from = page.sent.length;
    const left = Math.max(1, end - performance.now());
    const work = within(left, doStep(page, base, step), LATE);
    const why = await work.catch((error: unknown) => {
      if (error instanceof InputError && done.length === 0) throw error;
      return messageOf(error);
    });
    // Only the names of the fields: what was typed may be a password.
    const said = isRecord(step.value) ? Object.keys(step.value).join('", "') : String(step.value);
    done.push({ step: `${step.kind} "${said}"`, ok: why === "", from });
    if (why === "") {
      // The browser has told of the requests of this step before the page answers.
      await page.ask("0").catch(() => undefined);
      continue;
    }
    const seen = await within(1000, page.look(), SILENT).catch(() => ({
      address: "unknown",
      text: `[${SILENT}]`,
    }));
    const lines = page
      .requests()
      .flatMap((one) => (one.isShown || one.isFault ? `${one.name} -> ${one.outcome}` : []));
    failure = { why, ...seen, text: cut(seen.text, SHOWN_TEXT), requests: few(lines, 40) };
    break;
  }
  // The browser tells of a rejected promise only after the work that caused it.
  const idle = "new Promise((done) => requestIdleCallback(done, { timeout: 200 }))";
  await page.ask(idle).catch(() => undefined);
  const faults = page.requests().filter(({ isFault }) => isFault);
  const lines = faults.map(
    ({ name, outcome }) => `request: ${name} -> ${outcome}, and no answer of the plan covers it`,
  );
  const errors = few([...new Set([...page.errors, ...lines])], 20).map((error) => cut(error, 500));
  const notTried = steps.length - done.length;
  const requests = page.requests();
  const tried = done.map(({ step, ok, from }, index) => {
    const own = requests.slice(from, done[index + 1]?.from).filter(({ isKept }) => isKept);
    return { step, ok, notSent: own.map(({ name }) => name) };
  });

  if (options.json) {
    const ok = failure === undefined;
    console.log(JSON.stringify({ ok, steps: tried, notTried, failure, errors }, null, 2));
    return ok ? 0 : 1;
  }
  for (const [index, { step, ok, notSent }] of tried.entries()) {
    console.log(`${ok ? "ok    " : "FAILED"}  ${index + 1}  ${step}`);
    for (const line of few(notSent, 10))
      console.log(`  not sent: ${line}, no answer of the plan covers it (see --allow-writes)`);
  }
  if (failure !== undefined) {
    console.log(`  why: ${failure.why}\n  address: ${failure.address}`);
    console.log(block("  visible text:", [failure.text || "[none]"]));
    console.log(block("  requests:", failure.requests.length > 0 ? failure.requests : ["[none]"]));
  }
  console.log(errors.length > 0 ? block("errors, not judged:", errors) : "no errors");
  const rest = notTried === 0 ? "" : `, ${notTried} not tried`;
  console.log(`${failure === undefined ? "ok" : "failed"}: ${done.length} step(s) done${rest}`);
  return failure === undefined ? 0 : 1;
}

interface Options {
  readonly plan: string;
  readonly url: string;
  readonly dir: string;
  readonly json: boolean;
  readonly allowWrites: boolean;
}

function parseArgs(argv: readonly string[]): Options {
  const options = { plan: "", url: "", dir: "", json: false, allowWrites: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--json") options.json = true;
    else if (arg === "--allow-writes") options.allowWrites = true;
    else if (arg === "--url" || arg === "--dir") {
      const value = argv[++i] ?? "";
      if (value === "" || value.startsWith("--")) throw new InputError(`${arg} needs a value`);
      options[arg === "--url" ? "url" : "dir"] = value;
    } else if (options.plan === "" && !arg.startsWith("--")) options.plan = arg;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  const { plan, url, dir } = options;
  if (plan === "") throw new InputError("give a plan: a file, or - for stdin");
  if (plan !== "-" && !existsSync(plan)) throw new InputError(`no such file: ${plan}`);
  if ((url === "") === (dir === "")) throw new InputError("give either --url or --dir");
  if (url !== "" && !(URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)))
    throw new InputError("--url needs an address such as http://localhost:5173");
  if (url !== "" && new URL(url).href !== `${new URL(url).origin}/`)
    throw new InputError('--url takes no path: put it into the plan, such as { "open": "/app/" }');
  return options;
}

async function main(argv: readonly string[]): Promise<number> {
  const closers: (() => void)[] = [];
  const close = () => {
    for (const one of closers.splice(0))
      try {
        one();
      } catch (error) {
        // What could not be cleaned up says nothing about the page, so it does not change the exit code.
        console.error(`page-check: ${messageOf(error)}`);
      }
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(signal, () => {
      close();
      process.exit(128 + constants.signals[signal]);
    });
  try {
    if (!argv.includes("--help") && !argv.includes("-h"))
      return await run(parseArgs(argv), closers);
    console.log(USAGE);
    return 0;
  } catch (error) {
    // Never 1, which says that a page was looked at and a step failed.
    console.error(`page-check: ${messageOf(error)}\nUsage and an example of a plan: --help`);
    return 2;
  } finally {
    close();
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
