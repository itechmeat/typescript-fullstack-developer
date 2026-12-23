/**
 * Template: the theme switch tested in a real browser with the token file of
 * the topic css: the class on <html>, the colour scheme it gives, the stored
 * choice, and a component that re-renders.
 *
 * Reading: references/shadcn-base-ui/tokens-and-themes.md
 */
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import { cdp, server } from "vitest/browser";

// SUBJECT: the global stylesheet of the topic css (templates/css/global.css),
// here at src/styles/ with this file at src/components/ui/.
import "../../styles/global.css";
import { STORAGE_KEY, setThemeChoice, useTheme } from "./theme.ts";

const root = document.documentElement;

afterEach(() => {
  localStorage.removeItem(STORAGE_KEY);
  root.classList.remove("dark", "light");
});

function ThemeName() {
  const { choice, theme } = useTheme();
  return (
    <p>
      {choice} / {theme}
    </p>
  );
}

/** The colour scheme in effect on <html>, set by the rules of tokens.css. */
function scheme(): string {
  return getComputedStyle(root).colorScheme;
}

test("with blocked storage the choice still holds for the page", async () => {
  const blocked = () => {
    throw new DOMException("blocked", "SecurityError");
  };
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  vi.resetModules();
  const fresh = await import("./theme.ts");
  function Fresh() {
    return <p>{fresh.useTheme().choice}</p>;
  }
  const screen = await render(<Fresh />);
  await expect.element(screen.getByText("system")).toBeVisible();
  fresh.setThemeChoice("dark");
  await expect.element(screen.getByText("dark")).toBeVisible();
  read.mockRestore();
  write.mockRestore();
});

/** Changes the device setting through the DevTools protocol, which only Chromium has. */
async function setDevice(value: "dark" | "light" | ""): Promise<void> {
  await cdp().send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value }],
  });
}

test.skipIf(server.browser !== "chromium")(
  "the page follows a change of the device while a component listens, and no listener stays",
  async () => {
    const removed = vi.spyOn(MediaQueryList.prototype, "removeEventListener");
    const added = vi.spyOn(MediaQueryList.prototype, "addEventListener");
    setThemeChoice("system");
    try {
      await setDevice("light");
      const screen = await render(<ThemeName />);
      await expect.element(screen.getByText("system / light")).toBeInTheDocument();
      await setDevice("dark");
      await expect.element(screen.getByText("system / dark")).toBeInTheDocument();
      await screen.unmount();
      expect(added).toHaveBeenCalledOnce();
      expect(removed.mock.contexts).toEqual(added.mock.contexts);
      expect(removed.mock.contexts[0]).toBe(added.mock.contexts[0]);
    } finally {
      await setDevice("");
    }
  },
);

test("choosing dark sets the class, the colour scheme and the stored value", async () => {
  const screen = await render(<ThemeName />);

  setThemeChoice("dark");

  await expect.element(screen.getByText("dark / dark")).toBeInTheDocument();
  expect(root.classList.contains("dark")).toBe(true);
  expect(scheme()).toBe("dark");
  expect(localStorage.getItem(STORAGE_KEY)).toBe("dark");
});

test("choosing light after dark swaps the class and the colours", async () => {
  const screen = await render(<ThemeName />);

  setThemeChoice("dark");
  const darkBackground = getComputedStyle(document.body).backgroundColor;
  setThemeChoice("light");

  await expect.element(screen.getByText("light / light")).toBeInTheDocument();
  expect([...root.classList]).toEqual(["light"]);
  expect(scheme()).toBe("light");
  expect(getComputedStyle(document.body).backgroundColor).not.toBe(darkBackground);
});

test("system sets no class and the page follows the device", async () => {
  const screen = await render(<ThemeName />);
  const deviceDark = matchMedia("(prefers-color-scheme: dark)").matches;

  setThemeChoice("dark");
  setThemeChoice("system");

  await expect
    .element(screen.getByText(`system / ${deviceDark ? "dark" : "light"}`))
    .toBeInTheDocument();
  expect(root.classList.contains("dark")).toBe(false);
  expect(root.classList.contains("light")).toBe(false);
  expect(scheme()).toBe("light dark");
});
