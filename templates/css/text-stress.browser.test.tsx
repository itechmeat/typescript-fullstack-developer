/**
 * Template: the layout holds for every text. A property renders the card and
 * the layout primitives with generated texts at generated widths and expects
 * no fault (text-stress.ts). The broken layouts below prove that a fault is
 * seen, and the meant ones that nothing else is.
 *
 * Seeds: every run takes a new seed, so new texts are tried all the time. A
 * failure prints the smallest failing text, the faults, the seed and the path:
 * `fc.assert(property, { seed, path, endOnFailure: true })` runs exactly that
 * case. Keep the text of a real failure in `examples`; do not pin the seed.
 *
 * SUBJECT: the component, its texts and the narrowest slot it may get.
 * Reading: references/css/layout.md,
 * references/formal-verification/property-testing.md
 * Checked against fast-check 5.0.1 and Vitest 5.1.2 in Chromium 161.
 */
import * as fc from "fast-check";
import type { ReactNode } from "react";
import { afterEach, describe, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { page } from "vitest/browser";

import "./global.css";
import { Card } from "./card/Card.tsx";
import { findLayoutFaults, stressLabel, stressText } from "./text-stress.ts";

afterEach(async () => {
  await page.viewport(1024, 768);
});

// SUBJECT -------------------------------------------------------------------

const IMAGE = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 4 3'/%3E";
const VIEWPORTS = [320, 768, 1280];
const NUM_RUNS = 100;
/** A failure is made smaller until this limit, then it is printed. Less than the timeout of a test. */
const TIME_LIMIT_MS = 8000;

interface CardTexts {
  readonly title: string;
  readonly description: string;
  readonly actions: readonly string[];
  readonly hasImage: boolean;
}

const cardTexts: fc.Arbitrary<CardTexts> = fc.record({
  title: stressText,
  description: stressText,
  actions: fc.uniqueArray(stressLabel, { maxLength: 3 }),
  hasImage: fc.boolean(),
});

function card({ title, description, actions, hasImage }: CardTexts) {
  return (
    <Card
      title={title}
      href="#report"
      description={description}
      {...(hasImage && { image: { src: IMAGE, alt: "Report cover" } })}
      actions={actions.map((label) => (
        <button key={label} type="button">
          {label}
        </button>
      ))}
    />
  );
}

interface LayoutTexts {
  readonly className: string;
  readonly first: string;
  readonly second: string;
}

const layoutTexts: fc.Arbitrary<LayoutTexts> = fc.record({
  className: fc.constantFrom("stack", "cluster", "auto-grid", "with-sidebar", "content-grid"),
  first: stressText,
  second: stressText,
});

function layout({ className, first, second }: LayoutTexts) {
  // The items of a cluster are tags and buttons, not paragraphs.
  const Item = className === "cluster" ? "span" : "p";
  return (
    <div className={className}>
      <Item>{first}</Item>
      <Item>{second}</Item>
    </div>
  );
}

// ----------------------------------------------------------------------------

/** For every text, width and direction: the subject has no layout fault. */
async function holds<Texts>(
  texts: fc.Arbitrary<Texts>,
  view: (texts: Texts) => ReactNode,
  viewport: number,
) {
  await page.viewport(viewport, 800);
  const slot = (width: number, dir: string, content: ReactNode) => (
    <div dir={dir} style={{ inlineSize: width }}>
      {content}
    </div>
  );
  const screen = await render(slot(viewport, "ltr", null));
  // Below 320: a card in a window of 320 px has the padding of the page around it.
  const widths = fc.integer({ min: 288, max: viewport });
  await fc.assert(
    fc.property(texts, widths, fc.constantFrom("ltr", "rtl"), async (input, width, dir) => {
      await screen.rerender(slot(width, dir, view(input)));
      expect(findLayoutFaults(screen.container)).toEqual([]);
    }),
    {
      numRuns: NUM_RUNS,
      plugins: [fc.interruptAfterTimeLimit(TIME_LIMIT_MS, { failOnInterrupt: true })],
    },
  );
}

describe.each(VIEWPORTS)("in a window of %i px", (viewport) => {
  test("the card holds for every text", async () => {
    expect.hasAssertions();
    await holds(cardTexts, card, viewport);
  });

  test("every layout primitive holds for every text", async () => {
    expect.hasAssertions();
    await holds(layoutTexts, layout, viewport);
  });
});

// The check sees what is broken, and only that -----------------------------------

const LONG = "Donaudampfschifffahrtsgesellschaftskapitän".repeat(2);
const SENTENCES = "A sentence that needs a few lines in a narrow box. ".repeat(4);
const NARROW = { inlineSize: 200 };

test.each([
  {
    name: "a line that may not wrap",
    broken: <p style={{ whiteSpace: "nowrap" }}>{SENTENCES}</p>,
    fault: "runs out of the side of <p>",
  },
  {
    name: "a fixed width",
    broken: <div style={{ inlineSize: 300 }}>A box</div>,
    fault: '<div> "A box" runs out of the side',
  },
  {
    name: "a fixed height",
    broken: <div style={{ blockSize: 40 }}>{SENTENCES}</div>,
    fault: "runs out of the end",
  },
  {
    name: "lines cut without a sign",
    broken: <div style={{ blockSize: 40, overflow: "hidden" }}>{SENTENCES}</div>,
    fault: "is cut off at the end",
  },
  {
    name: "one line cut without a sign",
    broken: <div style={{ whiteSpace: "nowrap", overflow: "hidden" }}>{SENTENCES}</div>,
    fault: "is cut off at the side",
  },
  {
    name: "an item of a row that does not shrink",
    broken: (
      <div style={{ display: "flex" }}>
        <p>{LONG}</p>
      </div>
    ),
    fault: "runs out of the side",
  },
  {
    name: "a box that scrolls sideways and takes no focus",
    broken: <pre style={{ overflow: "auto" }}>{LONG}</pre>,
    fault: "scroll sideways",
  },
  {
    name: "text that runs under a button",
    broken: (
      <div style={{ display: "flex" }}>
        <p style={{ inlineSize: 80, whiteSpace: "nowrap" }}>{SENTENCES}</p>
        <button type="button">Save</button>
      </div>
    ),
    fault: "runs under <button>",
  },
  {
    name: "controls on top of each other",
    broken: (
      <div>
        <button type="button">Save the report</button>
        <button type="button" style={{ marginInlineStart: -40 }}>
          Share
        </button>
      </div>
    ),
    fault: '<button> "Save the report" and <button> "Share" overlap',
  },
  {
    name: "a control under another box",
    broken: (
      <div style={{ position: "relative" }}>
        <button type="button">Save the report</button>
        <div style={{ position: "absolute", inset: 0 }} />
      </div>
    ),
    fault: "cannot be hit in its middle",
  },
  {
    name: "a control that is too small",
    broken: (
      <button type="button" style={{ padding: 0 }}>
        i
      </button>
    ),
    fault: "has a hit area smaller than 24 by 24px",
  },
  {
    name: "small links next to each other, which are no sentence",
    broken: (
      <nav style={{ fontSize: 12 }}>
        <a href="#1">1</a> | <a href="#2">2</a> | <a href="#3">3</a>
      </nav>
    ),
    fault: '<a> "2" has a hit area smaller than 24 by 24px',
  },
])("reports $name", async ({ broken, fault }) => {
  const { container } = await render(
    <div style={NARROW}>
      <div>{broken}</div>
    </div>,
  );
  expect(findLayoutFaults(container.firstElementChild ?? container).join("\n")).toContain(fault);
});

test("a cut that is meant is no fault", async () => {
  const { container } = await render(
    <div style={NARROW}>
      <p style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{LONG}</p>
      <section aria-label="Log" tabIndex={0} style={{ overflow: "auto" }}>
        <pre>{LONG}</pre>
      </section>
      <span className="visually-hidden">{SENTENCES}</span>
      <p>
        Read <a href="#terms">the terms</a> before you sign.
      </p>
      <h2 style={{ fontSize: 28, lineHeight: 1.4 }}>
        <a href="#report">
          Report of 2026
          <br />i
        </a>
      </h2>
    </div>,
  );
  expect(findLayoutFaults(container)).toEqual([]);
});

test("an element without a layout is refused, not passed", () => {
  expect(() => findLayoutFaults(document.createElement("div"))).toThrow("no width");
});
