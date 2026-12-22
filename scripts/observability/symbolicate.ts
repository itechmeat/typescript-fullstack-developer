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
 * by the path of the file: `assets/a.js` needs `assets/a.js.map`.
 *
 * Exit codes:
 *   0  every frame of the stack has a position in the source
 *   1  at least one frame has no map or no position; it is printed as it was
 *   2  input error (bad argument, no .map file in the folder, no frame in
 *      the input, unreadable map)
 *
 * Needs: Bun. No other dependency. Reads only.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { SourceMap } from "node:module";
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

/** The path below the origin, without a query: `assets/a.js`. */
const pathOf = (address: string): string =>
  address
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+/, "");

function framesOf(stack: string): Frame[] {
  return stack.split("\n").flatMap((text) => {
    const match = /(?:^|[\s(@])([^\s()@]+):(\d+):(\d+)\)?\s*$/.exec(text);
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

const texts = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((entry) => (typeof entry === "string" ? entry : "")) : [];

function loadMap(path: string): SourceMap {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(parsed) || typeof parsed["mappings"] !== "string") throw new Error("no mappings");
    const { mappings, sources, names, file, sourceRoot } = parsed;
    return new SourceMap({
      version: 3,
      file: typeof file === "string" ? file : "",
      sourceRoot: typeof sourceRoot === "string" ? sourceRoot : "",
      sources: texts(sources),
      sourcesContent: [],
      names: texts(names),
      mappings,
    });
  } catch (error) {
    throw new InputError(`cannot read the map ${path}: ${String(error)}`);
  }
}

function resolveFrames(frames: readonly Frame[], files: ReadonlyMap<string, string>): Resolved[] {
  const loaded = new Map<string, SourceMap>();
  return frames.map((frame) => {
    // The site may live below a path: `app/assets/a.js` is `assets/a.js` in the folder.
    const key = [...files.keys()]
      .filter((name) => frame.file === name || frame.file.endsWith(`/${name}`))
      .toSorted((a, b) => b.length - a.length)[0];
    const path = key === undefined ? undefined : files.get(key);
    if (path === undefined) return { frame: frame.text };
    const map = loaded.get(path) ?? loadMap(path);
    loaded.set(path, map);
    // A stack counts from 1, a map from 0.
    const entry = map.findEntry(frame.line - 1, frame.column - 1);
    if (!("originalSource" in entry) || entry.generatedLine !== frame.line - 1)
      return { frame: frame.text };
    return {
      frame: frame.text,
      source: entry.originalSource.replace(/^(?:\.\.\/)+/, ""),
      line: entry.originalLine + 1,
      column: entry.originalColumn + 1,
    };
  });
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
    if (options.file !== "-" && !existsSync(options.file))
      throw new InputError(`no such file: ${options.file}`);
    const input =
      options.file === "-" ? await Bun.stdin.text() : readFileSync(options.file, "utf8");
    const stack = stackOf(input);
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
