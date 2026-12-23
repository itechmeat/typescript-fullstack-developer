/**
 * Law of safe-path.ts. Runs under `bun test`.
 *
 *   P1  Whatever the name is, the answer is null or a path whose real place is
 *       under the root.
 *   P2  A plain name inside is found.
 *   P3  For reading, only a regular file is found.
 *
 * The seeded faults that the law catches: `startsWith(root)` in place of
 * `isInside`, and no look at symbolic links.
 */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

import * as fc from "fast-check";

import { fileInside, pathInside } from "./safe-path.ts";

let home = "";
let root = "";

beforeAll(async () => {
  home = await realpath(await mkdtemp(join(tmpdir(), "safe-path-")));
  root = join(home, "files");
  await mkdir(join(root, "a"), { recursive: true });
  await mkdir(join(home, "files-private"));
  await Bun.write(join(home, "files-private", "b"), "secret");
  await Bun.write(join(root, "a", "b"), "open");
  await symlink(join(home, "files-private"), join(root, "link"));
  await symlink(join(home, "not-there"), join(root, "dangling"));
});

afterAll(async () => {
  await rm(home, { recursive: true, force: true });
});

test("P1: no name leads out of the root", async () => {
  const part = fc.constantFrom(
    "a",
    "b",
    "..",
    ".",
    "",
    "link",
    "dangling",
    "files-private",
    "..\\",
    "\0",
  );
  await fc.assert(
    fc.property(fc.array(part, { maxLength: 6 }), fc.boolean(), async (parts, absolute) => {
      const path = await pathInside(root, `${absolute ? "/" : ""}${parts.join("/")}`);
      if (path === null) return;
      expect(path.startsWith(`${root}${sep}`)).toBe(true);
      expect(
        await Bun.file(path)
          .text()
          .catch(() => ""),
      ).not.toBe("secret");
    }),
    { numRuns: 1000 },
  );
});

test("P1: a link to a file that is not there yet is refused", async () => {
  expect(await pathInside(root, "dangling")).toBeNull();
});

test("P2: a name inside is found, also before the file exists", async () => {
  expect(await pathInside(root, "a/b")).toBe(join(root, "a", "b"));
  expect(await pathInside(root, "a/new")).toBe(join(root, "a", "new"));
  expect(await pathInside("/", "tmp")).toBe(await realpath("/tmp"));
});

test("P3: for reading, everything but a regular file is null", async () => {
  expect(await fileInside(root, "a/b")).toBe(join(root, "a", "b"));
  for (const name of [
    "a",
    "a/new",
    "x".repeat(5000),
    "x".repeat(300),
    "a/b/c",
    "\0",
    "",
    "../files-private/b",
  ])
    expect(await fileInside(root, name)).toBeNull();
});
