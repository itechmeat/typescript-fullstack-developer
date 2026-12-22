#!/usr/bin/env bun
/**
 * Lists helpers that were written twice in the packages of a workspace. An
 * author who does not find a helper writes it again, and the copies then
 * change apart.
 *
 *   bun duplicate-exports.ts [--root <folder>] [--min <characters>] [--strict] [--json]
 *
 * It reads the functions and constants at the top level of every source file
 * that is no test, in the packages that architecture.json names:
 *
 *   same-body   the same function under one or several names, exported or not.
 *               Comments, white space, its own name and the names of
 *               parameters and local values are ignored. An error
 *   same-name   one exported function or constant name declared in two files,
 *               with different bodies. A candidate: two contexts may use one
 *               word for two things. An error only with --strict
 *   stale-allow an entry of "duplicates.allow" that matches nothing. An error
 *
 * Types are not listed: contexts keep their own types on purpose. A
 * function shorter than --min characters (default 60, without white space) is
 * not compared. The source must be formatted: a declaration ends before the
 * next line that starts in the first column.
 *
 * Exit codes:
 *   0  no error (candidates may be listed); with --strict, nothing at all
 *   1  at least one error; with --strict, at least one candidate too
 *   2  input error (no architecture.json, no source file, bad argument)
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  blank,
  InputError,
  isTestFile,
  printFindings,
  readArchitecture,
  readArgs,
  readRoot,
  runScript,
  shownFrom,
  sourceFiles,
  type Finding,
} from "./source.ts";

const USAGE = `Usage: bun duplicate-exports.ts [options]

Lists functions that were written twice and exported names declared twice.

  --root <folder>  the root of the workspace (default: the current folder)
  --min <number>   shortest function that is compared (default: 60 characters)
  --strict         candidates (same-name) fail the run too
  --json           print the findings as JSON
  --help           print this text

Exit codes: 0 no error, 1 errors (or any finding with --strict), 2 input error.`;

const DEFAULT_MIN = 60;
const DECLARATION = /^(export\s+)?(?:async\s+)?(?:function\s*\*?|const)\s+([A-Za-z_$][\w$]*)/;

interface Declaration {
  readonly name: string;
  readonly file: string;
  readonly line: number;
  readonly exported: boolean;
  /** The normalized text of a function, or undefined for a constant that is none. */
  readonly body: string | undefined;
}

const escaped = (name: string): string => name.replaceAll("$", "\\$");

/** The text of a function without what a copy usually changes: names, layout, comments. */
function normalize(text: string, name: string): string {
  const locals = new Set<string>([name]);
  for (const pattern of [
    /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)/g,
    /[(,{]\s*(?:readonly\s+|\.\.\.)?([A-Za-z_$][\w$]*)\s*\??\s*:/g,
    /[(,]\s*([A-Za-z_$][\w$]*)\s*(?=[,)])/g,
    /([A-Za-z_$][\w$]*)\s*=>/g,
  ])
    for (const [, local] of text.matchAll(pattern)) if (local !== undefined) locals.add(local);
  let result = text.replace(/^export\s+/, "");
  // Numbered in the order of their first use, so two copies get the same numbers.
  const ordered = [...locals].toSorted((a, b) => result.search(word(a)) - result.search(word(b)));
  for (const [index, local] of ordered.entries())
    result = result.replace(new RegExp(word(local), "g"), `\u0001${index}`);
  return result.replace(/\s+/g, "").replace(/,([)\]}])/g, "$1");
}

const word = (name: string): RegExp => new RegExp(`(?<![\\w$.])${escaped(name)}(?![\\w$])`);

function declarationsOf(source: string, file: string): Declaration[] {
  const code = blank(source).split("\n");
  const readable = blank(source, true).split("\n");
  const starts = code.flatMap((line, index) => (/^[A-Za-z@]/.test(line) ? [index] : []));
  return starts.flatMap((start, position) => {
    const match = DECLARATION.exec(code[start] ?? "");
    const name = match?.[2];
    if (name === undefined) return [];
    const end = starts[position + 1] ?? code.length;
    const text = readable.slice(start, end).join("\n").trim();
    const isFunction = /^(export\s+)?(async\s+)?function\b/.test(text) || /=>/.test(text);
    return [
      {
        name,
        file,
        line: start + 1,
        exported: match?.[1] !== undefined,
        body: isFunction ? normalize(text, name) : undefined,
      },
    ];
  });
}

const places = (group: readonly Declaration[]): string =>
  group.map(({ name, file, line }) => `${name} (${file}:${line})`).join(", ");

runScript(USAGE, (argv) => {
  const args = readArgs(argv, ["--root", "--min"], ["--json", "--strict"]);
  const root = readRoot(args.value("--root"));
  const min = Number(args.value("--min") ?? DEFAULT_MIN);
  if (!Number.isInteger(min) || min < 1) throw new InputError("--min needs a whole number above 0");
  const { packages, allowedDuplicates } = readArchitecture(root);
  const shown = shownFrom(root);

  const files = packages.flatMap(({ path }) => {
    const folder = join(root, path);
    if (!existsSync(folder)) throw new InputError(`${path} does not exist`);
    return sourceFiles(folder).filter((file) => !isTestFile(shown(file)));
  });
  if (files.length === 0) throw new InputError("the packages hold no TypeScript file");
  const declarations = files.flatMap((file) =>
    declarationsOf(readFileSync(file, "utf8"), shown(file)),
  );

  const errors: Finding[] = [];
  const candidates: Finding[] = [];
  const used = new Set<string>();
  const isAllowed = (group: readonly Declaration[]): boolean => {
    const entry = allowedDuplicates.find(({ name }) => group.some((found) => found.name === name));
    if (entry !== undefined) used.add(entry.name);
    return entry !== undefined;
  };
  const reported = new Set<Declaration>();
  const bodies = Map.groupBy(
    declarations.filter(({ body }) => body !== undefined && body.length >= min),
    ({ body }) => body,
  );
  for (const group of bodies.values()) {
    const [first] = group;
    if (first === undefined || group.length < 2) continue;
    for (const found of group) reported.add(found);
    if (!isAllowed(group))
      errors.push({
        kind: "same-body",
        file: first.file,
        line: first.line,
        detail: `one function, ${group.length} copies: ${places(group)}`,
      });
  }
  const names = Map.groupBy(
    declarations.filter((found) => found.exported && !reported.has(found)),
    ({ name }) => name,
  );
  for (const group of names.values()) {
    const [first] = group;
    if (first === undefined || group.length < 2 || isAllowed(group)) continue;
    candidates.push({
      kind: "same-name",
      file: first.file,
      line: first.line,
      detail: `one name, ${group.length} declarations: ${places(group)}`,
    });
  }
  for (const { name } of allowedDuplicates)
    if (!used.has(name))
      errors.push({
        kind: "stale-allow",
        file: "architecture.json",
        detail: `"${name}" is not declared twice any more. Remove the entry`,
      });

  const failed = errors.length > 0 || (args.has("--strict") && candidates.length > 0);
  if (args.has("--json"))
    console.log(
      JSON.stringify(
        { files: files.length, declarations: declarations.length, errors, candidates },
        null,
        2,
      ),
    );
  else {
    console.log(`${files.length} file(s), ${declarations.length} top-level value(s)`);
    printFindings([...errors, ...candidates]);
    console.log(
      errors.length + candidates.length === 0
        ? "ok: nothing is written twice"
        : `${errors.length} error(s), ${candidates.length} candidate(s)`,
    );
  }
  return failed ? 1 : 0;
});
