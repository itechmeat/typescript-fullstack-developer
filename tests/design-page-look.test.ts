/**
 * Laws of scripts/design/page-look.ts: what the counts mean for every sample,
 * and what is written and printed, with a small stand-in for Playwright.
 * The measuring itself needs Chromium and is run by hand on pages with known
 * sizes, edges, line lengths and a width that is too large.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import * as fc from "fast-check";

import type * as PageLook from "../scripts/design/page-look.ts";

const SKILL = process.env["SKILL_ROOT"] ?? resolve(import.meta.dir, "..");
const SCRIPT = join(SKILL, "scripts/design/page-look.ts");
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the path is computed, so that a copy with a seeded fault can be tested; the type is the one of the same file.
const { count, describe, groupEdges, slug } = (await import(SCRIPT)) as typeof PageLook;

const text = fc.record({
  characters: fc.integer({ min: 1, max: 5000 }),
  size: fc.constantFrom(12, 14, 16, 20, 48),
  family: fc.constantFrom("Inter", "system-ui"),
  colour: fc.constantFrom("rgb(0, 0, 0)", "rgb(90, 90, 90)"),
  left: fc.integer({ min: 0, max: 1440 }),
  lines: fc.integer({ min: 1, max: 40 }),
  longest: fc.integer({ min: 1, max: 200 }),
});
const sample = fc.record({
  texts: fc.array(text, { minLength: 1, maxLength: 30 }),
  corners: fc.array(fc.constantFrom("4px", "8px", "12px")),
  shadows: fc.array(fc.constantFrom("a", "b")),
  sideways: fc.nat(500),
});
const counted = (input: PageLook.Sample): PageLook.Counts => {
  const counts = count(input);
  if (counts === null) throw new Error("a sample with text has counts");
  return counts;
};

test("the shares of the sizes add up to one, the commonest first, and none is left out", async () => {
  await fc.assert(
    fc.property(sample, (input) => {
      const { sizes, jump } = counted(input);
      expect(sizes.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1);
      expect(sizes.map(({ share }) => share)).toEqual(
        sizes.map(({ share }) => share).toSorted((a, b) => b - a),
      );
      expect(new Set(sizes.map(({ px }) => px))).toEqual(new Set(input.texts.map((t) => t.size)));
      expect(jump).toBeGreaterThanOrEqual(1);
    }),
  );
});

test("the counts do not depend on the order of the page, and a repeated page counts the same", async () => {
  await fc.assert(
    fc.property(sample, (input) => {
      const turned = { ...input, texts: input.texts.toReversed() };
      const twice = { ...input, texts: [...input.texts, ...input.texts] };
      for (const other of [turned, twice].map(counted)) {
        const own = counted(input);
        expect(other.edges).toEqual(own.edges);
        expect(other.line).toBe(own.line);
        expect(other.jump).toBeCloseTo(own.jump);
        expect(other.sizes.map(({ px }) => px)).toEqual(own.sizes.map(({ px }) => px));
      }
    }),
  );
});

test("every edge belongs to a group that starts less than 2 px before it, and groups keep apart", async () => {
  await fc.assert(
    fc.property(fc.array(fc.integer({ min: 0, max: 60 })), (values) => {
      const groups = groupEdges(values);
      for (const value of values)
        expect(groups.some((start) => value >= start && value - start < 2)).toBe(true);
      for (const [index, start] of groups.entries()) {
        expect(values).toContain(start);
        if (index > 0) expect(start - (groups[index - 1] ?? 0)).toBeGreaterThanOrEqual(2);
      }
    }),
  );
});

test("a page without text has no counts, so it never passes for a page that was looked at", async () => {
  await fc.assert(
    fc.property(sample, (input) => {
      expect(count({ ...input, texts: [] })).toBeNull();
      expect(
        count({ ...input, texts: input.texts.map((t) => ({ ...t, characters: 0 })) }),
      ).toBeNull();
    }),
  );
});

test("only text of three lines or more says how long a line is, and its longest line counts", () => {
  const block = { characters: 165, longest: 80, size: 16, family: "a", colour: "b", left: 0 };
  const input = { corners: [], shadows: [], sideways: 0 };
  expect(counted({ ...input, texts: [{ ...block, lines: 2 }] }).line).toBe(0);
  expect(counted({ ...input, texts: [{ ...block, lines: 3 }] }).line).toBe(80);
});

test("sideways scrolling is said exactly when the page scrolls", async () => {
  await fc.assert(
    fc.property(sample, (input) => {
      expect(describe(counted(input)).includes("SCROLLS SIDEWAYS")).toBe(input.sideways > 0);
    }),
  );
});

test("the name of a picture is a plain file name for every address", async () => {
  await fc.assert(
    fc.property(fc.webUrl({ withQueryParameters: true, withFragments: true }), (address) => {
      expect(slug(address)).toMatch(/^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,58}[a-zA-Z0-9])?$/);
    }),
  );
  expect(slug("https://example.com/")).toBe("start");
  expect(slug("https://example.com/reset?token=abc123#abc123")).toBe("reset");
  expect(slug("https://example.com/../../etc/passwd")).toBe("etc-passwd");
});

/** The parts of Playwright the script uses. The path of an address says what the page does. */
const STAND_IN = `
const real = globalThis.setTimeout;
globalThis.setTimeout = (done, ms) => real(done, ms / 200);
const text = { characters: 4, size: 16, family: "a", colour: "b", left: 0, lines: 1, longest: 4 };
const sample = { texts: [text], corners: [], shadows: [], sideways: 0 };
const newPage = async () => {
  let address = "";
  return {
    url: () => address,
    goto: async (url) => {
      if (url.includes("/refused")) throw new Error("goto: net::ERR_REFUSED at " + url);
      address = url.includes("/away") ? "http://host.test/sign-in?next=SECRET" : url;
      return { status: () => (url.includes("/gone") ? 404 : 200) };
    },
    locator: () => ({
      first: () => ({
        waitFor: async () => {
          if (address.includes("/empty")) throw new Error("not there");
        },
      }),
    }),
    evaluate: async (code) => {
      if (address.includes("/late-" + (code.name || "height"))) await new Promise(() => {});
      return code.name === "measure" ? sample : 900;
    },
    screenshot: async () => new TextEncoder().encode("new picture"),
  };
};
export const chromium = {
  launch: async () => ({ newContext: async () => ({ newPage, close: async () => {} }), close: async () => {} }),
};
`;
let folder = "";
beforeAll(() => {
  folder = mkdtempSync(join(process.cwd(), ".page-look-laws-"));
  const module = join(folder, "node_modules/playwright");
  mkdirSync(module, { recursive: true });
  writeFileSync(join(module, "index.mjs"), STAND_IN);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

let runs = 0;
function look(address: string, prepare: (out: string) => void = () => {}, ...flags: string[]) {
  const out = join(folder, String(++runs));
  mkdirSync(out);
  prepare(out);
  const command = [process.execPath, SCRIPT, address, "--out", out, "--root", folder, ...flags];
  const options = { timeout: 30_000 };
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, options);
  return { exitCode, stdout: stdout.toString(), stderr: stderr.toString(), out };
}
const PICTURES = ["1-a-390-light-page.png", "1-a-390-light-screen.png"];
const ONE = ["--widths", "390", "--themes", "light"];

test("a link of the name of a picture is replaced, and the file it leads to stays", () => {
  const victim = join(folder, "victim");
  writeFileSync(victim, "untouched");
  const { exitCode, out } = look(
    "http://host.test/a",
    (at) => {
      symlinkSync(victim, join(at, "1-a-390-light-screen.png"));
      writeFileSync(join(at, "1-a-390-light-page.png"), "old picture");
      writeFileSync(join(at, "notes.txt"), "mine");
    },
    ...ONE,
  );
  expect(exitCode).toBe(0);
  expect(readFileSync(victim, "utf8")).toBe("untouched");
  expect(readdirSync(out).toSorted()).toEqual([...PICTURES, "notes.txt"]);
  for (const name of PICTURES) {
    expect(lstatSync(join(out, name)).isFile()).toBe(true);
    expect(readFileSync(join(out, name), "utf8")).toBe("new picture");
  }
  expect(readFileSync(join(out, "notes.txt"), "utf8")).toBe("mine");
});

test("a picture that cannot be written is an error and leaves nothing of its own", () => {
  const { exitCode, out } = look(
    "http://host.test/a",
    (at) => mkdirSync(join(at, PICTURES[0] ?? "")),
    ...ONE,
  );
  expect(exitCode).toBe(2);
  expect(readdirSync(out).filter((name) => name.startsWith("."))).toEqual([]);
});

test("a secret of an address is in no output, no name and no error", () => {
  const secret = "?token=SECRET&SECRET#SECRET";
  for (const [path, code] of [
    ["a", 0],
    ["gone", 2],
    ["refused", 2],
    ["empty", 2],
    ["away", 2],
    ["late-measure", 2],
  ] as const)
    for (const flags of [[], ["--json"]]) {
      const address = `http://SECRET:SECRET@host.test/${path}${secret}`;
      const result = look(address, undefined, ...ONE, ...flags);
      expect([path, result.exitCode]).toEqual([path, code]);
      expect(`${result.stdout}${result.stderr}`).not.toContain("SECRET");
      expect(`${result.stdout}${result.stderr}`).toContain(`host.test/${path}?token=...`);
      expect(readdirSync(result.out).toSorted()).toEqual(code === 0 ? PICTURES : []);
    }
});

test("a page that never answers a question ends with an error and without pictures", () => {
  for (const step of ["scrollThrough", "measure", "height"]) {
    const { exitCode, stdout, stderr, out } = look(`http://host.test/late-${step}`);
    expect([step, exitCode, stdout]).toEqual([step, 2, ""]);
    expect(stderr).toContain("cannot be measured in 30 s");
    expect(readdirSync(out)).toEqual([]);
  }
});

test("wrong arguments are refused with their reason before a browser starts", () => {
  const run = (...args: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, SCRIPT, ...args]);
    return { exitCode, out: stdout.toString(), reason: stderr.toString().split("\n", 1).join("") };
  };
  const page = "http://127.0.0.1/";
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ["at least one address", []],
    ["at least one address", ["--out", "x"]],
    ["--out needs", [page]],
    ["not an http address", ["file:///etc/passwd", "--out", "x"]],
    ["address: ftp://h/x?token=...", ["ftp://bob:pw@h/x?token=abc", "--out", "x"]],
    ["--widths needs", [page, "--out", "x", "--widths", "0"]],
    ["--widths needs", [page, "--out", "x", "--widths", "wide"]],
    ["--themes needs", [page, "--out", "x", "--themes", "blue"]],
    ["unknown argument", [page, "--out", "x", "--unknown"]],
    ["not a folder", [page, "--out", SCRIPT]],
    ["no such file", [page, "--out", "x", "--state", "missing.json"]],
  ];
  for (const [reason, args] of cases) {
    const outcome = run(...args);
    expect(outcome).toMatchObject({ exitCode: 2, out: "" });
    expect(outcome.reason).toContain(reason);
  }
  expect(run("--help").exitCode).toBe(0);
});
