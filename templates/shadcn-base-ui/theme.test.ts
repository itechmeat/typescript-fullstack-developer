/**
 * Template: the theme rule tested as pure functions, on Node.
 * Reading: references/shadcn-base-ui/tokens-and-themes.md
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, test } from "vitest";

import {
  applyTheme,
  parseThemeChoice,
  resolveTheme,
  STORAGE_KEY,
  type ThemeRoot,
} from "./theme.ts";

describe("theme", () => {
  test("an unknown or missing stored value means system", () => {
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("blue")).toBe("system");
    expect(parseThemeChoice("dark")).toBe("dark");
  });

  test("system follows the device, an explicit choice ignores it", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
  });

  // SUBJECT: read index.html instead once the script is pasted there.
  test("the inline script reads the same key and sets the class of the choice", () => {
    const html = readFileSync(join(import.meta.dirname, "theme-script.html"), "utf8");
    expect(html).toContain(`localStorage.getItem("${STORAGE_KEY}")`);
    expect(html).toContain("document.documentElement.classList.add(stored)");
  });

  test("an explicit choice is one class, system is none", () => {
    const classes = new Set<string>();
    const root: ThemeRoot = {
      classList: {
        toggle(token, force) {
          if (force === true) classes.add(token);
          else classes.delete(token);
          return classes.has(token);
        },
      },
    };

    applyTheme(root, "dark");
    expect([...classes]).toEqual(["dark"]);

    applyTheme(root, "light");
    expect([...classes]).toEqual(["light"]);

    applyTheme(root, "system");
    expect(classes.size).toBe(0);
  });
});
