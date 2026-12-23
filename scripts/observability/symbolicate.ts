#!/usr/bin/env bun
/**
 * Turns a stack of minified code into positions in the source, with the
 * source maps that the build kept back. No service gets the maps, and the
 * browser never sees them.
 *
 *   bun symbolicate.ts --maps <folder> <file>
 *   bun symbolicate.ts --maps <folder> -        reads standard input
 *
 *   --json   print the frames as JSON
 *
 * The input is a stack as text, or one JSON log line that holds the stack
 * under `stack` or `err.stack`. The folder is the build output of the same
 * release, with its .map files. A map of another release gives a wrong
 * position without a warning: compare the release of the line first.
 *
 * A frame of Chromium (`at f (https://x/assets/a.js:1:20)`), of Firefox and
 * of Safari (`f@https://x/assets/a.js:1:20`) is understood. The map is found
 * by the path of the file: `assets/a.js` needs `assets/a.js.map`. A map that
 * lies directly in the folder is used for every file of that name; when the
 * frame names a folder, a warning says so.
 *
 * Exit codes:
 *   0  every frame of the stack has a position in the source
 *   1  at least one frame has no map or no position; it is printed as it was
 *   2  input error (bad argument, no .map file in the folder, no frame in
 *      the input, unreadable input or map)
 *
 * Needs: Bun. No other dependency. Reads only.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";

interface Frame {
  readonly text: string;
  readonly file: string;
  readonly line: number;
  readonly column: number;
}

interface Resolved {
  readonly frame: string;
  readonly source?: string;
  readonly line?: number;
  readonly column?: number;
}

class InputError extends Error {}

const USAGE = `Usage: bun symbolicate.ts --maps <folder> <file | -> [--json]

Prints a minified stack with the positions in the source.

  --maps <folder>  the build output of the same release, with its .map files
  --json           print the frames as JSON
  --help           print this text

Exit codes: 0 every frame resolved, 1 at least one frame not resolved,
2 input error.`;

function parseArgs(argv: readonly string[]) {
  const options = {
    maps: undefined as string | undefined,
    file: undefined as string | undefined,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--maps") {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError("--maps needs a value");
      options.maps = resolve(next);
    } else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg !== "-" && arg.startsWith("-")) throw new InputError(`unknown argument: ${arg}`);
    else if (options.file !== undefined) throw new InputError("name one file");
    else options.file = arg;
  }
  return options;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The stack in the input: the field of a log line, or the text itself. */
function stackOf(input: string): string {
  try {
    const line: unknown = JSON.parse(input);
    if (isRecord(line)) {
      const inside = isRecord(line["err"]) ? line["err"]["stack"] : line["stack"];
      if (typeof inside === "string") return inside;
    }
  } catch {
    // Not JSON: the input is the stack.
  }
  return input;
}

/** The path below the origin, without a query: `assets/a.js`. Firefox and Safari write `f@` before it. */
const pathOf = (address: string): string =>
  address
    .replace(/^.*?(?<![a-z0-9+.-])[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "")
    .replace(/^[^/]*@/, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+/, "");

function framesOf(stack: string): Frame[] {
  return stack.split("\n").flatMap((text) => {
    const match = /(?:^|[\s(])(\S+?):(\d+):(\d+)\)?\s*$/.exec(text);
    const [, file, line, column] = match ?? [];
    if (file === undefined || line === undefined || column === undefined) return [];
    return [{ text, file: pathOf(file), line: Number(line), column: Number(column) }];
  });
}

function mapFiles(root: string): Map<string, string> {
  const found = new Map<string, string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith(".map"))
        found.set(relative(root, path).replaceAll("\\", "/").slice(0, -".map".length), path);
    }
  };
  walk(root);
  return found;
}

interface Position {
  readonly source: string;
  readonly line: number;
  readonly column: number;
}

/** A place in the generated file and what stands there. Without `position` it is code of the bundler. */
interface Segment {
  readonly line: number;
  readonly column: number;
  readonly position?: Position;
}

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** The numbers of one segment: base 64, five bits a digit, the sign in the lowest bit. */
function numbersOf(segment: string): number[] {
  const numbers: number[] = [];
  let [value, shift] = [0, 1];
  for (const digit of segment) {
    const bits = DIGITS.indexOf(digit);
    if (bits < 0) throw new Error(`the mappings hold ${JSON.stringify(digit)}`);
    value += (bits % 32) * shift;
    shift *= 32;
    if (bits >= 32) continue;
    numbers.push(value % 2 === 1 ? -Math.floor(value / 2) : value / 2);
    [value, shift] = [0, 1];
  }
  return numbers;
}

/** The segments of a map, in order. An index map is a list of maps, each with its offset. */
function segmentsOf(map: unknown, fromLine = 0, fromColumn = 0): Segment[] {
  if (!isRecord(map)) throw new Error("no JSON object");
  if (Array.isArray(map["sections"]))
    return map["sections"].flatMap((section: unknown) => {
      const { offset, map: inner } = isRecord(section) ? section : {};
      const { line, column } = isRecord(offset) ? offset : {};
      if (typeof line !== "number" || typeof column !== "number") throw new Error("no offset");
      return segmentsOf(inner, fromLine + line, line === 0 ? fromColumn + column : column);
    });
  const { mappings, sources, sourceRoot } = map;
  if (typeof mappings !== "string") throw new Error("no mappings");
  const root = typeof sourceRoot === "string" ? sourceRoot.replace(/\/?$/, "/") : "";
  const names: readonly unknown[] = Array.isArray(sources) ? sources : [];
  let [source, line, column] = [0, 0, 0];
  return mappings.split(";").flatMap((text, index) => {
    let generated = index === 0 ? fromColumn : 0;
    return text
      .split(",")
      .filter((segment) => segment !== "")
      .map((segment): Segment => {
        const [across = 0, toSource, toLine = 0, toColumn = 0] = numbersOf(segment);
        generated += across;
        const place = { line: fromLine + index, column: generated };
        if (toSource === undefined) return place;
        source += toSource;
        line += toLine;
        column += toColumn;
        const name = names[source];
        if (typeof name !== "string") return place;
        const path = /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(name) || root === "/" ? name : root + name;
        return { ...place, position: { source: path.replace(/^(?:\.\.\/)+/, ""), line, column } };
      });
  });
}

function loadMap(path: string): Segment[] {
  try {
    return segmentsOf(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    throw new InputError(`cannot read the map ${path}: ${String(error)}`);
  }
}

/** The file as it is written in the frame, and with `%5Bid%5D` read as `[id]`. */
function spellings(file: string): string[] {
  try {
    return [file, decodeURIComponent(file)];
  } catch {
    // A lone % is part of the name.
    return [file];
  }
}

function resolveFrames(frames: readonly Frame[], files: ReadonlyMap<string, string>): Resolved[] {
  const loaded = new Map<string, Segment[]>();
  return frames.map((frame) => {
    // The site may live below a path: `app/assets/a.js` is `assets/a.js` in the folder.
    const key = [...files.keys()]
      .filter((name) =>
        spellings(frame.file).some((file) => file === name || file.endsWith(`/${name}`)),
      )
      .toSorted((a, b) => b.length - a.length)[0];
    const path = key === undefined ? undefined : files.get(key);
    if (key === undefined || path === undefined) return { frame: frame.text };
    if (!loaded.has(path) && !key.includes("/") && frame.file.includes("/"))
      console.error(
        `symbolicate: ${frame.file} was read with ${key}.map: check that it is that file`,
      );
    const segments = loaded.get(path) ?? loadMap(path);
    loaded.set(path, segments);
    // A stack counts from 1, a map from 0.
    const found = segments.findLast(
      ({ line, column }) => line === frame.line - 1 && column <= frame.column - 1,
    )?.position;
    if (found === undefined) return { frame: frame.text };
    return {
      frame: frame.text,
      source: found.source,
      line: found.line + 1,
      column: found.column + 1,
    };
  });
}

/** The text of the input, or an input error with its name. */
async function readInput(file: string): Promise<string> {
  try {
    return file === "-" ? await Bun.stdin.text() : readFileSync(file, "utf8");
  } catch (error) {
    throw new InputError(`cannot read ${file}: ${String(error)}`);
  }
}

function print(stack: string, resolved: readonly Resolved[]): string {
  const byText = new Map(resolved.map((item) => [item.frame, item]));
  return stack
    .split("\n")
    .map((text) => {
      const item = byText.get(text);
      if (item?.source === undefined) return text;
      return `    at ${item.source}:${item.line}:${item.column}   <- ${text.trim()}`;
    })
    .join("\n")
    .trimEnd();
}

async function main(): Promise<number> {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    if (options.maps === undefined) throw new InputError("--maps is missing");
    if (!existsSync(options.maps) || !statSync(options.maps).isDirectory())
      throw new InputError(`not a folder: ${options.maps}`);
    const files = mapFiles(options.maps);
    if (files.size === 0) throw new InputError(`no .map file under ${options.maps}`);
    if (options.file === undefined) throw new InputError("name a file, or - for standard input");
    const stack = stackOf(await readInput(options.file));
    const frames = framesOf(stack);
    if (frames.length === 0) throw new InputError("no frame of a stack in the input");

    const resolved = resolveFrames(frames, files);
    const missing = resolved.filter((item) => item.source === undefined).length;
    if (options.json)
      console.log(JSON.stringify({ frames: resolved.length, missing, resolved }, null, 2));
    else console.log(print(stack, resolved));
    if (missing > 0)
      console.error(`symbolicate: ${missing} of ${resolved.length} frames have no map`);
    return missing > 0 ? 1 : 0;
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    console.error(`symbolicate: ${error.message}\n\n${USAGE}`);
    return 2;
  }
}

if (import.meta.main) process.exit(await main());
