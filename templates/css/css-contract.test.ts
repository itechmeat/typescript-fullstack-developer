/**
 * Template: the token and layer contract of the stylesheets, checked on
 * every test run without a browser. It fails when a module reads a token
 * nobody defines (the declaration is dropped and the element silently loses
 * its colour), when a layer name is misspelt (it becomes a new last layer
 * that beats all others), or when a module puts a rule outside its layer.
 * Runs in the unit (Node) project of the Vitest setup.
 *
 * It reads every stylesheet under SOURCE_DIR, the modules of the components
 * included, so a component that reads a token the token file lacks fails
 * here too.
 *
 * SUBJECT: SOURCE_DIR (by default the folder above this one: src/ when this
 * folder is src/styles/), and RUNTIME_VARIABLES for custom properties that
 * scripts or a component library set at run time.
 * Reading: references/css/tokens.md
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, test } from "vitest";

const SOURCE_DIR = join(import.meta.dirname, "..");
const ENTRY = join(import.meta.dirname, "global.css");
const COMPONENT_LAYER = "components";
const RUNTIME_VARIABLES = new Set<string>([
  // Set by a component library or a script, never by a stylesheet. These
  // are set by Base UI (topic shadcn-base-ui); its dialog template reads
  // --nested-dialogs.
  "--anchor-width",
  "--available-height",
  "--transform-origin",
  "--nested-dialogs",
]);

function cssFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory())
      return name === "node_modules" || name.startsWith(".") ? [] : cssFiles(path);
    return name.endsWith(".css") ? [path] : [];
  });
}

/** Comments and string contents removed, so neither can satisfy a check. */
function code(path: string): string {
  return readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/"[^"\n]*"|'[^'\n]*'/g, '""');
}

const files = cssFiles(SOURCE_DIR).map((path) => ({
  path,
  name: relative(SOURCE_DIR, path),
  text: code(path),
}));

test("the stylesheets are found", () => {
  expect(files.map((file) => file.path)).toContain(ENTRY);
});

test("the entry names every layer in its first statement", () => {
  const entry = files.find((file) => file.path === ENTRY);
  const first = entry?.text.trim().split(";")[0] ?? "";
  expect(first).toMatch(/^@layer\s+[\w-]+(\s*,\s*[\w-]+)+$/);
});

test("every layer block names a layer of the entry's order", () => {
  const entry = files.find((file) => file.path === ENTRY)?.text ?? "";
  const declared = new Set(
    (/^\s*@layer\s+([^;{]+);/.exec(entry)?.[1] ?? "").split(",").map((name) => name.trim()),
  );
  const used = files.flatMap((file) =>
    [...file.text.matchAll(/@layer\s+([\w-]+)\s*\{/g)].map((match) => `${file.name}: ${match[1]}`),
  );
  expect(used.filter((entryName) => !declared.has(entryName.split(": ")[1] ?? ""))).toEqual([]);
});

test("every custom property a stylesheet reads is defined by one", () => {
  const defined = new Set(
    files.flatMap((file) =>
      [...file.text.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1] ?? ""),
    ),
  );
  const missing = files.flatMap((file) =>
    // A read with a fallback, var(--x, value), is a setting with a default.
    [...file.text.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)]
      .map((match) => match[1] ?? "")
      .filter((name) => !defined.has(name) && !RUNTIME_VARIABLES.has(name))
      .map((name) => `${file.name}: ${name}`),
  );
  expect([...new Set(missing)]).toEqual([]);
});

test("every CSS Module repeats the order and keeps its rules inside the components layer", () => {
  const entry = files.find((file) => file.path === ENTRY)?.text ?? "";
  const order = (text: string): string =>
    (/^\s*@layer\s+([^;{]+);/.exec(text)?.[1] ?? "").replace(/\s+/g, "");
  const wrong = files
    .filter((file) => file.name.endsWith(".module.css"))
    .filter((file) => {
      const rest = file.text.replace(/^\s*@layer\s+[^;{]+;/, "");
      const wrapped = new RegExp(`^\\s*@layer\\s+${COMPONENT_LAYER}\\s*\\{[\\s\\S]*\\}\\s*$`).test(
        rest,
      );
      return order(file.text) !== order(entry) || !wrapped;
    })
    .map((file) => file.name);
  expect(wrong).toEqual([]);
});
