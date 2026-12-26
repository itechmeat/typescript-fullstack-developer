/**
 * Template: texts that break layouts, and a check that says what broke. Use
 * both in a browser test: render the component with a generated text at a
 * generated width and expect no fault.
 *
 *   const { container } = await render(<Card title={text} ... />);
 *   expect(findLayoutFaults(container)).toEqual([]);
 *
 * What counts as a fault:
 * 1. The page, or a box that takes no focus, scrolls sideways.
 * 2. Text or a box runs out of the box around it, or is cut off by it. Meant,
 *    and so no fault: `text-overflow: ellipsis`, `line-clamp`, a scroll area
 *    with `tabindex="0"`, text that is hidden for the eye only.
 * 3. Text runs under a control, or two controls overlap.
 * 4. A control cannot be hit in its middle, or its hit area is smaller than
 *    24 by 24 px. A link inside a sentence is exempt, as in WCAG 2.2 2.5.8.
 *
 * What it does not see: ink outside of the line (stacked combining marks),
 * pictures of text, text drawn by ::before and ::after, shadow roots, and
 * whether a cut text can be read elsewhere. It needs a real browser: without
 * a layout every box is 0 by 0 and nothing is a fault.
 *
 * SUBJECT: the word lists, when the product has words of its own.
 * Reading: references/css/layout.md, references/css/accessibility.md
 * Checked against fast-check 5.0.1 in Chromium 161.
 */
import * as fc from "fast-check";

/** What a reader counts as one sign; a family emoji is one. */
function signsOf(text: string): string[] {
  return Array.from(new Intl.Segmenter().segment(text), ({ segment }) => segment);
}

// SUBJECT -------------------------------------------------------------------

const WORDS = ["a", "of", "report", "quarterly", "review", "invoice", "international"];
const GERMAN = ["Donau", "dampf", "schiff", "fahrts", "gesellschafts", "kapitän", "versicherung"];
const RIGHT_TO_LEFT = ["تقرير", "المبيعات", "الربع", "שלום", "דוח", "2026", "Vite", "(3)"];
const CJK = signsOf("四半期売上報告書東京、。「」ーカタカナひらがな보고서");
// A family, a flag, a skin tone, a keycap: one sign for people, many code points.
const EMOJI = ["👨‍👩‍👧‍👦", "🇩🇪", "👍🏽", "1️⃣", "🎉"];
const PATHS = ["a", "2026", "quarterly-report", "%E5%9B%9B", "index.html?sort=asc&page=2", "_"];
const MARKS = ["\u0301", "\u0323", "\u0308", "\u20DD"];

// ----------------------------------------------------------------------------

const joined = (
  parts: readonly string[],
  separator: string,
  minLength: number,
  maxLength: number,
) =>
  fc.array(fc.constantFrom(...parts), { minLength, maxLength }).map((list) => list.join(separator));

/** One generator per way in which a text is hard, to pick from. */
export const stressTexts = {
  prose: joined(WORDS, " ", 1, 60),
  empty: fc.constant(""),
  oneCharacter: fc.constantFrom("i", "W", "漢", "ש", "👍🏽"),
  unbroken: fc.string({ unit: fc.constantFrom("W", "m", "x", "_"), minLength: 20, maxLength: 120 }),
  // No-break spaces: it looks like words and wraps like none.
  noBreakSpaces: joined(WORDS, "\u00A0", 5, 20),
  german: joined(GERMAN, "", 2, 12),
  cjk: joined(CJK, "", 1, 80),
  rightToLeft: joined(RIGHT_TO_LEFT, " ", 1, 30),
  emoji: joined(EMOJI, "", 1, 40),
  combiningMarks: joined(["e", "o", "n", ...MARKS], "", 2, 80),
  longNumber: fc.stringMatching(/^-?[1-9]\d{20,60}(?:\.\d{2})?$/),
  url: joined(PATHS, "/", 1, 16).map((path) => `https://example.com/${path}`),
  lineBreaks: fc
    .tuple(joined(WORDS, "\n", 2, 12), joined(WORDS, "\r\n\u2028", 1, 4))
    .map((parts) => parts.join("\n")),
};

/** Any of them. The first kind that still fails is the one a failure reports. */
export const stressText = fc.oneof({ withCrossShrink: true }, ...Object.values(stressTexts));

/** For what must have a name: a button, a link, a tab. */
export const stressLabel = stressText.filter((text) => text.trim() !== "");

// The check --------------------------------------------------------------------

/** Rounding of layout to device pixels. */
const TOLERANCE = 1;
/** WCAG 2.2 2.5.8 (AA), in CSS px. */
const TARGET = 24;
const CONTROLS =
  'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex="0"], [role="button"]';

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

const isEmpty = (box: Box) => box.right <= box.left || box.bottom <= box.top;

const intersection = (a: Box, b: Box): Box => ({
  left: Math.max(a.left, b.left),
  right: Math.min(a.right, b.right),
  top: Math.max(a.top, b.top),
  bottom: Math.min(a.bottom, b.bottom),
});

function overlaps(a: Box, b: Box, slack = 0): boolean {
  const shared = intersection(a, b);
  return (
    shared.right - shared.left > TOLERANCE && shared.bottom - shared.top > TOLERANCE + 2 * slack
  );
}

function quote(text: string): string {
  const signs = signsOf(text.trim().replaceAll(/\s+/g, " "));
  return signs.length > 24 ? `"${signs.slice(0, 24).join("")}..."` : `"${signs.join("")}"`;
}

function nameOf(element: Element): string {
  const className = element.classList.item(0);
  const tag = element.tagName.toLowerCase();
  return `<${tag}${className === null ? "" : ` class="${className}"`}> ${quote(element.textContent)}`;
}

function isSeen(element: Element): boolean {
  if (!element.checkVisibility({ visibilityProperty: true })) return false;
  // The visually hidden helper: read aloud, cut to nothing for the eye.
  for (let box: Element | null = element; box !== null; box = box.parentElement)
    if (getComputedStyle(box).clipPath === "inset(50%)") return false;
  return true;
}

const isIn = (values: readonly string[], value: string) => values.includes(value);

/**
 * Follows a box up to `root` and reports the first box around it that it
 * leaves, unless a box further out was made for that. Returns the part that can
 * be seen. `slack` is how far the glyph box of a line stands out of a line that
 * is lower than the font.
 */
function follow(
  what: string,
  box: Box,
  root: Element,
  start: Element | null,
  slack: number,
  report: (fault: string) => void,
): Box {
  let seen = box;
  let nearest = true;
  let outOfFlow = false;
  let atSide: string | null = null;
  let atEnd: string | null = null;
  for (
    let around = start;
    around !== null && root.contains(around);
    around = around.parentElement
  ) {
    const style = getComputedStyle(around);
    if (isIn(["inline", "contents"], style.display)) continue;
    const area = around.getBoundingClientRect();
    const sideways = Math.max(area.left - seen.left, seen.right - area.right);
    const down = Math.max(area.top - seen.top, seen.bottom - area.bottom) - slack;

    if (sideways > TOLERANCE) {
      const by = `by ${Math.round(sideways)}px`;
      if (isIn(["hidden", "clip"], style.overflowX)) {
        const meant = nearest && style.textOverflow.includes("ellipsis");
        atSide = meant ? null : `${what} is cut off at the side of ${nameOf(around)} ${by}`;
      } else if (isIn(["auto", "scroll"], style.overflowX)) {
        const meant = around.getAttribute("tabindex") === "0";
        atSide = meant ? null : `${what} makes ${nameOf(around)} scroll sideways ${by}`;
      } else if (!outOfFlow) atSide ??= `${what} runs out of the side of ${nameOf(around)} ${by}`;
    }
    if (down > TOLERANCE) {
      const by = `by ${Math.round(down)}px`;
      if (isIn(["hidden", "clip"], style.overflowY)) {
        const meant = style.webkitLineClamp !== "none";
        atEnd = meant ? null : `${what} is cut off at the end of ${nameOf(around)} ${by}`;
      } else if (isIn(["auto", "scroll"], style.overflowY)) atEnd = null;
      else if (!outOfFlow) atEnd ??= `${what} runs out of the end of ${nameOf(around)} ${by}`;
    }
    if (style.overflowX !== "visible" || style.overflowY !== "visible")
      seen = intersection(seen, area);
    if (isEmpty(seen)) break;
    // A badge on a corner may stand out of its box; only what cuts it matters.
    if (isIn(["absolute", "fixed"], style.position)) outOfFlow = true;
    nearest = false;
  }
  if (atSide !== null) report(atSide);
  if (atEnd !== null) report(atEnd);
  return seen;
}

/** A link in a sentence cannot be larger than its line. Links next to links are no sentence. */
function isInSentence(control: Element): boolean {
  if (getComputedStyle(control).display !== "inline") return false;
  let around = control.parentElement;
  while (around !== null && getComputedStyle(around).display === "inline")
    around = around.parentElement;
  if (around === null) return false;
  const texts = document.createTreeWalker(around, NodeFilter.SHOW_TEXT);
  while (texts.nextNode() !== null) {
    const owner = texts.currentNode.parentElement?.closest(CONTROLS) ?? null;
    const isProse = owner === null || (owner !== control && owner.contains(around));
    if (isProse && /\p{L}/u.test(texts.currentNode.textContent ?? "")) return true;
  }
  return false;
}

function hits(control: Element, x: number, y: number): boolean {
  const hit = document.elementFromPoint(x, y);
  if (hit === null) return false;
  return control.contains(hit) || hit.closest("label")?.control === control;
}

const fromMiddle = ({ top, bottom }: Box) => Math.abs((top + bottom - window.innerHeight) / 2);

function hitFault(control: Element): string | null {
  control.scrollIntoView({ behavior: "instant", block: "center", inline: "nearest" });
  // A link of many lines has a box for each: the one nearest to the middle of the window.
  // A last line of one letter does not make the link small.
  const boxes = [...control.getClientRects()].filter((rect) => !isEmpty(rect));
  const wide = boxes.filter(({ width }) => width >= TARGET);
  const [box = control.getBoundingClientRect()] = (wide.length > 0 ? wide : boxes).toSorted(
    (a, b) => fromMiddle(a) - fromMiddle(b),
  );
  const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
  if (!hits(control, x, y)) {
    const above = document.elementFromPoint(x, y);
    const reason = above === null ? "it is outside of the window" : `${nameOf(above)} is there`;
    return `${nameOf(control)} cannot be hit in its middle: ${reason}`;
  }
  // The corners of the smallest target around the middle, with a pseudo-element that enlarges it.
  const reach = TARGET / 2 - TOLERANCE;
  const whole = [-reach, reach].every((dx) =>
    [-reach, reach].every((dy) => hits(control, x + dx, y + dy)),
  );
  return whole || isInSentence(control)
    ? null
    : `${nameOf(control)} has a hit area smaller than ${TARGET} by ${TARGET}px`;
}

/** The faults of `root` and everything in it, one sentence each. No fault: an empty list. */
export function findLayoutFaults(root: Element): readonly string[] {
  if (root.getBoundingClientRect().width === 0)
    throw new Error(`${nameOf(root)} has no width: it is not on the page, or there is no layout`);
  const faults = new Set<string>();
  const report = (fault: string) => void faults.add(fault);

  const page = document.documentElement;
  if (page.scrollWidth > page.clientWidth + TOLERANCE)
    report(`the page scrolls sideways by ${page.scrollWidth - page.clientWidth}px`);

  const elements = [root, ...root.querySelectorAll("*")].filter(isSeen);
  const controls = elements.filter((element) => element.matches(CONTROLS));
  for (const element of elements) {
    const { display, position } = getComputedStyle(element);
    const inFlow = position !== "absolute" && position !== "fixed";
    if (element !== root && inFlow && display !== "inline" && display !== "contents")
      follow(
        nameOf(element),
        element.getBoundingClientRect(),
        root,
        element.parentElement,
        0,
        report,
      );
  }

  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (texts.nextNode() !== null) {
    const text = texts.currentNode;
    const parent = text.parentElement;
    if (parent === null || (text.textContent ?? "").trim() === "" || !isSeen(parent)) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const lineHeight = Number.parseFloat(getComputedStyle(parent).lineHeight);
    const what = `the text ${quote(text.textContent ?? "")}`;
    for (const line of range.getClientRects()) {
      if (isEmpty(line)) continue;
      // `normal` gives NaN: the line is then as high as the font asks for.
      const slack = Math.max(0, (line.height - (lineHeight || line.height)) / 2);
      const seen = follow(what, line, root, parent, slack, report);
      for (const control of controls)
        if (
          !control.contains(text) &&
          [...control.getClientRects()].some((rect) => overlaps(seen, rect, slack))
        )
          report(`${what} runs under ${nameOf(control)}`);
    }
  }

  for (const [index, control] of controls.entries())
    for (const other of controls.slice(index + 1))
      if (
        !control.contains(other) &&
        [...control.getClientRects()].some((a) =>
          [...other.getClientRects()].some((b) => overlaps(a, b)),
        )
      )
        report(`${nameOf(control)} and ${nameOf(other)} overlap`);

  const { scrollX, scrollY } = window;
  for (const control of controls) {
    const fault = hitFault(control);
    if (fault !== null) report(fault);
  }
  window.scrollTo({ left: scrollX, top: scrollY, behavior: "instant" });
  return [...faults];
}
