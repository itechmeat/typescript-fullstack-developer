#!/usr/bin/env bun
/**
 * For maintainers of the skill: shows that a split or a move of references
 * lost no text.
 *
 *   bun maintenance/moved-text.ts --before <folder> [--root <skill folder>]
 *
 * --before is a copy of the skill from before the change, for example:
 *   mkdir <folder> && git archive HEAD references | tar -x -C <folder>
 *
 * It compares the lines of every Markdown file under references/ on both
 * sides. A line may move to any file and any place. What must hold: each line
 * occurs now at least as often as before. Not compared: empty lines, the lists
 * under "## Contents", and the level of a heading, since a section may become
 * a file.
 *
 * A line that was edited is reported as well. Read each one: it is either
 * an intended edit or a loss. The order of lines is not checked.
 *
 * Exit codes:
 *   0  every line is still there
 *   1  lines are missing; each is printed with the file it was in
 *   2  input error, or one side has no line to compare
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const USAGE = `Usage: bun maintenance/moved-text.ts --before <folder> [--root <skill folder>]

Reports the lines of references/ that were in <folder> and are gone now.

Exit codes: 0 nothing is missing, 1 lines are missing, 2 input error.`;

class InputError extends Error {}

interface Line {
  readonly file: string;
  readonly text: string;
}

function linesOf(root: string): Line[] {
  const folder = join(root, "references");
  if (!existsSync(folder)) throw new InputError(`${folder} does not exist`);
  const files = readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".md"))
    .toSorted();
  const lines: Line[] = [];
  for (const file of files) {
    let fenced = false;
    let contents = false;
    for (const raw of readFileSync(join(folder, file), "utf8").split("\n")) {
      const text = raw.trimEnd();
      if (text.startsWith("```")) fenced = !fenced;
      if (!fenced && /^#+ /.test(text)) contents = text === "## Contents";
      // The list of contents is made anew. What stands behind it is text.
      if (contents && !/^(?:## Contents|\s*(?:[-*]|\d+\.)\s.*|\s+\S.*|)$/.test(text))
        contents = false;
      if (text === "" || contents) continue;
      lines.push({ file, text: fenced ? text : text.replace(/^#+ /, "# ") });
    }
  }
  if (lines.length === 0) throw new InputError(`${folder} has no line to compare`);
  return lines;
}

function option(argv: readonly string[], name: string): string | undefined {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

function main(argv: readonly string[]): number {
  if (argv.includes("--help")) {
    console.log(USAGE);
    return 0;
  }
  const before = option(argv, "--before");
  const root = option(argv, "--root");
  const known = (before === undefined ? 0 : 2) + (root === undefined ? 0 : 2);
  if (before === undefined || known !== argv.length) {
    throw new InputError(`needs --before <folder>\n${USAGE}`);
  }
  const old = linesOf(resolve(before));
  const left = new Map<string, number>();
  for (const { text } of linesOf(resolve(root ?? join(import.meta.dir, "..")))) {
    left.set(text, (left.get(text) ?? 0) + 1);
  }
  let missing = 0;
  for (const { file, text } of old) {
    const count = left.get(text) ?? 0;
    if (count > 0) left.set(text, count - 1);
    else {
      missing += 1;
      console.log(`references/${file}: ${text}`);
    }
  }
  console.log(
    missing === 0
      ? `ok: ${old.length} line(s) are still there`
      : `${missing} of ${old.length} line(s) are missing`,
  );
  return missing === 0 ? 0 : 1;
}

try {
  process.exit(main(process.argv.slice(2)));
} catch (error) {
  if (!(error instanceof InputError)) throw error;
  console.error(`input error: ${error.message}`);
  process.exit(2);
}
