/**
 * Template: the global stylesheets proven in a real browser: the layer
 * order, the theme through color-scheme, reduced motion through the
 * duration tokens, the fluid scale at two widths, the focus ring, the
 * hidden helpers, and layouts that change with the room and not with a
 * breakpoint. Runs in the browser project of
 * the Vitest setup (topic vitest); Chromium through Playwright.
 *
 * SUBJECT: the widths and values when the tokens or the scale change.
 * Reading: references/css/tooling.md
 */
import { afterEach, expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { cdp, page, server, userEvent } from "vitest/browser";

import "./global.css";

const root = document.documentElement;
// Media emulation goes through the DevTools protocol, which only Chromium has.
const chromium = server.browser === "chromium";

afterEach(async () => {
  root.classList.remove("dark", "light");
  root.style.colorScheme = "";
  if (chromium) await cdp().send("Emulation.setEmulatedMedia", { features: [] });
  await page.viewport(1024, 768);
});

/** The computed value of a property, read where it is used. */
function computed(element: Element, property: string): string {
  return getComputedStyle(element).getPropertyValue(property).trim();
}

test("a component layer rule beats a base rule of higher specificity", async () => {
  const style = document.createElement("style");
  style.textContent =
    "@layer base { div#probe.stack { display: block; } } @layer components { .probe { display: grid; } }";
  document.head.append(style);
  const screen = await render(<div id="probe" className="stack probe" data-testid="probe" />);
  expect(computed(screen.getByTestId("probe").element(), "display")).toBe("grid");
  style.remove();
});

test("the theme switches by color-scheme, also for one region of the page", async () => {
  const screen = await render(
    <div>
      <p data-testid="page">page</p>
      <section
        data-testid="region"
        style={{ colorScheme: "dark", background: "var(--background)" }}
      >
        region
      </section>
    </div>,
  );
  const pageBackground = computed(document.body, "background-color");
  const regionBackground = computed(screen.getByTestId("region").element(), "background-color");
  expect(regionBackground).not.toBe(pageBackground);

  // The class of the theme switch alone switches the page (the rule
  // :root.dark in tokens.css).
  root.classList.add("dark");
  expect(computed(document.body, "background-color")).toBe(regionBackground);

  // An inline color-scheme switches it too.
  root.classList.remove("dark");
  root.style.colorScheme = "dark";
  expect(computed(document.body, "background-color")).toBe(regionBackground);
});

test.runIf(chromium)(
  "with no class the page follows the device; the class light overrides it",
  async () => {
    const lightBackground = computed(document.body, "background-color");
    await cdp().send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-color-scheme", value: "dark" }],
    });
    const deviceDark = computed(document.body, "background-color");
    expect(deviceDark).not.toBe(lightBackground);

    root.classList.add("light");
    expect(computed(document.body, "background-color")).toBe(lightBackground);
  },
);

test.runIf(chromium)("reduced motion sets every duration token to zero", async () => {
  const durations = ["--duration-fast", "--duration-normal", "--duration-slow"];
  expect(durations.map((name) => computed(root, name))).not.toContain("0s");
  await cdp().send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  expect(durations.map((name) => computed(root, name))).toEqual(["0s", "0s", "0s"]);
});

test("the fluid body size is 1rem on a narrow screen and 1.125rem on a wide one", async () => {
  const size = (): number => Number.parseFloat(computed(document.body, "font-size"));
  await page.viewport(360, 800);
  expect(size()).toBeCloseTo(16, 1);
  await page.viewport(1280, 800);
  expect(size()).toBeCloseTo(18, 1);
});

test("the auto grid makes as many columns as fit, without a media query", async () => {
  const screen = await render(
    <ul
      className="auto-grid"
      data-testid="grid"
      style={{ "--auto-grid-min": "10rem", inlineSize: "40rem" }}
    >
      {["a", "b", "c", "d"].map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ul>,
  );
  const grid = screen.getByTestId("grid").element();
  const columns = (): number => computed(grid, "grid-template-columns").split(" ").length;
  expect(columns()).toBe(3);
  grid.style.inlineSize = "15rem";
  expect(columns()).toBe(1);
});

test("the sidebar layout stacks when the content would get too little room", async () => {
  const screen = await render(
    <div className="with-sidebar" data-testid="layout" style={{ inlineSize: "60rem" }}>
      <nav data-testid="side">side</nav>
      <main data-testid="main">main</main>
    </div>,
  );
  const top = (id: string): number => screen.getByTestId(id).element().getBoundingClientRect().top;
  expect(top("main")).toBe(top("side"));
  // The sidebar keeps its width; the content takes the rest of the row.
  const sideWidth = screen.getByTestId("side").element().getBoundingClientRect().width;
  expect(sideWidth).toBeLessThan(16 * 16 + 2);
  screen.getByTestId("layout").element().style.inlineSize = "24rem";
  expect(top("main")).toBeGreaterThan(top("side"));
});

test("the reset and the utilities reach what they promise", async () => {
  const screen = await render(
    <div>
      <button type="button">Save</button>
      <div hidden className="stack" data-testid="hidden" />
      <span className="visually-hidden" data-testid="unseen">
        read aloud
      </span>
    </div>,
  );
  await userEvent.tab();
  expect(computed(screen.getByRole("button").element(), "outline-style")).toBe("solid");
  expect(computed(screen.getByTestId("hidden").element(), "display")).toBe("none");
  expect(screen.getByTestId("unseen").element().getBoundingClientRect().width).toBe(1);
});

test("the frame keeps its ratio and the content grid its column", async () => {
  const screen = await render(
    <div style={{ inlineSize: "20rem" }}>
      <div className="frame" data-testid="frame">
        <picture>
          <img alt="" height="900" width="300" />
        </picture>
      </div>
      <div className="content-grid" style={{ "--gutter": "1rem" }}>
        <p data-testid="text">text</p>
      </div>
    </div>,
  );
  const box = (id: string): DOMRect => screen.getByTestId(id).element().getBoundingClientRect();
  expect(box("frame").height).toBeCloseTo(180, 0);
  expect(box("text").width).toBeCloseTo(18 * 16, 0);
});
