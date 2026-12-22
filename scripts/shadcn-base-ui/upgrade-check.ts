#!/usr/bin/env bun
/**
 * Says whether the installed Base UI is the newest release and, when it is
 * not, prints the lines of every newer release note that concern the
 * components the project imports, plus the general changes. It also prints
 * the newest shadcn CLI version, whose registry the components were
 * rewritten from.
 *
 *   bun upgrade-check.ts [--root <dir>] [--src <dir>] [--json]
 *
 * --root  the project folder with package.json and node_modules.
 *         Default: the current folder.
 * --src   where the components live. Default: src/ under the root.
 * --json  print one JSON object instead of text.
 *
 * Sources, read over the network: the npm registry for the newest
 * versions, https://base-ui.com/llms.txt for the list of release notes and
 * the release note pages themselves (markdown). Prereleases are skipped.
 *
 * Exit codes:
 *   0  the installed @base-ui/react is the newest release
 *   1  a newer release exists (its relevant notes are listed)
 *   2  input error (no package.json, @base-ui/react not installed, bad argument)
 *   3  a source could not be fetched or read
 *
 * Needs only Bun and network access. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const USAGE = `Usage: bun upgrade-check.ts [--root <dir>] [--src <dir>] [--json]

Compares the installed @base-ui/react with the newest release and prints
the release-note lines that concern the components the project imports.

Exit codes: 0 up to date, 1 newer release exists, 2 input error, 3 network error.`;

class InputError extends Error {}
class FetchError extends Error {}

type Version = readonly [number, number, number];

function parseVersion(text: string): Version | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

function parseArgs(argv: readonly string[]) {
  let root = process.cwd();
  let src: string | undefined;
  let json = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      index += 1;
      return next;
    };
    if (arg === "--help" || arg === "-h") {
      console.log(USAGE);
      process.exit(0);
    } else if (arg === "--root") root = resolve(value());
    else if (arg === "--src") src = resolve(value());
    else if (arg === "--json") json = true;
    else throw new InputError(`unknown argument ${arg}`);
  }
  return { root, src: src ?? join(root, "src"), json };
}

async function fetchText(url: string): Promise<string> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { accept: "text/markdown, application/json, text/plain" },
    });
  } catch (error) {
    throw new FetchError(`${url}: ${String(error)}`);
  }
  if (!response.ok) throw new FetchError(`${url}: HTTP ${response.status}`);
  return response.text();
}

function versionField(value: unknown): unknown {
  return typeof value === "object" && value !== null && "version" in value
    ? value.version
    : undefined;
}

async function latestVersion(name: string): Promise<string> {
  const url = `https://registry.npmjs.org/${name.replace("/", "%2f")}/latest`;
  const text = await fetchText(url);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    throw new FetchError(`${url}: the answer is not JSON: ${String(error)}`);
  }
  const version = versionField(body);
  if (typeof version !== "string")
    throw new FetchError(`registry answer for ${name} has no version`);
  return version;
}

/** Component folders the project imports: "@base-ui/react/alert-dialog" gives "alert-dialog". */
function usedComponents(src: string): Set<string> {
  const used = new Set<string>();
  const visit = (path: string) => {
    if (!existsSync(path)) return;
    if (statSync(path).isFile()) {
      if (!/\.(ts|tsx|js|jsx)$/.test(path)) return;
      for (const match of readFileSync(path, "utf8").matchAll(/["']@base-ui\/react\/([\w-]+)["']/g))
        if (match[1] !== undefined) used.add(match[1]);
      return;
    }
    for (const name of readdirSync(path))
      if (name !== "node_modules" && !name.startsWith(".")) visit(join(path, name));
  };
  visit(src);
  return used;
}

/** "Alert Dialog" gives "alert-dialog", the folder name of the import. */
function slug(heading: string): string {
  return heading.trim().toLowerCase().replace(/\s+/g, "-");
}

interface Note {
  readonly version: string;
  readonly url: string;
  readonly sections: Record<string, string[]>;
}

async function main(argv: readonly string[]): Promise<number> {
  const options = parseArgs(argv);
  if (!existsSync(join(options.root, "package.json")))
    throw new InputError(`no package.json in ${options.root}`);
  const installedFile = join(options.root, "node_modules", "@base-ui", "react", "package.json");
  if (!existsSync(installedFile))
    throw new InputError("@base-ui/react is not installed (run bun install first)");
  let installedManifest: unknown;
  try {
    installedManifest = JSON.parse(readFileSync(installedFile, "utf8"));
  } catch (error) {
    throw new InputError(`cannot read ${installedFile}: ${String(error)}`);
  }
  const installedText = versionField(installedManifest);
  if (typeof installedText !== "string") throw new InputError(`${installedFile} has no version`);
  const installed = parseVersion(installedText);
  if (installed === undefined)
    throw new InputError(`installed version is not a release: ${installedText}`);

  const [latestText, shadcnLatest] = await Promise.all([
    latestVersion("@base-ui/react"),
    latestVersion("shadcn"),
  ]);
  const latest = parseVersion(latestText);
  if (latest === undefined) throw new FetchError(`newest version is not a release: ${latestText}`);
  const used = usedComponents(options.src);

  const notes: Note[] = [];
  if (compare(installed, latest) < 0) {
    const index = await fetchText("https://base-ui.com/llms.txt");
    const releases = [
      ...index.matchAll(/^- \[v(\d+\.\d+\.\d+)\]\((https:\/\/base-ui\.com\/[^)]+\.md)\)/gm),
    ]
      .flatMap(([, version, url]) => {
        const parsed = version === undefined ? undefined : parseVersion(version);
        return version === undefined || url === undefined || parsed === undefined
          ? []
          : [{ version, url, parsed }];
      })
      .filter(
        (release) => compare(release.parsed, installed) > 0 && compare(release.parsed, latest) <= 0,
      )
      .toSorted((a, b) => compare(a.parsed, b.parsed));
    for (const release of releases) {
      const text = await fetchText(release.url);
      const sections: Record<string, string[]> = {};
      let current: string | undefined;
      for (const line of text.split("\n")) {
        const heading = /^## (.+)$/.exec(line);
        if (heading?.[1] !== undefined) {
          const name = heading[1];
          current = name === "General changes" || used.has(slug(name)) ? name : undefined;
          continue;
        }
        if (current !== undefined && line.startsWith("- "))
          (sections[current] ??= []).push(line.slice(2).replace(/\s*\(\[#\d+\]\([^)]*\)\)$/, ""));
      }
      notes.push({ version: release.version, url: release.url, sections });
    }
  }

  const upToDate = compare(installed, latest) >= 0;
  if (options.json) {
    console.log(
      JSON.stringify(
        {
          installed: installedText,
          latest: latestText,
          upToDate,
          shadcnLatest,
          used: [...used].toSorted(),
          notes,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(
      `@base-ui/react installed ${installedText}, newest ${latestText}: ${upToDate ? "up to date" : "behind"}`,
    );
    console.log(`components used: ${[...used].toSorted().join(", ") || "none found"}`);
    console.log(
      `shadcn CLI newest ${shadcnLatest}: compare the registry items you rewrote with \`shadcn view\` in a scratch folder`,
    );
    for (const note of notes) {
      console.log(`\nv${note.version} (${note.url})`);
      for (const [section, lines] of Object.entries(note.sections)) {
        console.log(`  ${section}`);
        for (const line of lines) console.log(`    - ${line}`);
      }
    }
  }
  return upToDate ? 0 : 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (error instanceof InputError) {
      console.error(`upgrade-check: ${error.message}`);
      console.error("Run with --help for usage.");
      process.exit(2);
    }
    if (error instanceof FetchError) {
      console.error(`upgrade-check: could not read a source: ${error.message}`);
      process.exit(3);
    }
    throw error;
  },
);
