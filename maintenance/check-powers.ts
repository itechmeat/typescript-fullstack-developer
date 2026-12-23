#!/usr/bin/env bun
/**
 * For maintainers of the skill: compares assets/security/script-powers.json,
 * the list of what the scripts can do, with the code of the scripts.
 *
 *   bun maintenance/check-powers.ts [--root <skill>]
 *
 * A script has the powers of its own code and of the modules it imports by a
 * relative path. It reports:
 *   unlisted   a script uses a power that the list does not name for it
 *   unused     the list names a power that the script does not use
 *   missing    the list names a script that does not exist
 *   unresolved a relative import points at no file, so its powers are not known
 *   no-reason  an entry has no sentence that says what the power is for
 *
 * Exit codes:
 *   0  the list and the code agree
 *   1  at least one difference; each is printed
 *   2  input error: no list, a broken list, or no script to compare
 *
 * Needs only Bun. It reads files and changes nothing.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

import {
  importsOf,
  InputError,
  isRecord,
  printFindings,
  readArgs,
  readJson,
  readRoot,
  resolveFile,
  runScript,
} from "../scripts/architecture/source.ts";
import type { Finding } from "../scripts/architecture/source.ts";
import { POWERS, powersOf } from "../scripts/security/capabilities.ts";
import type { Power } from "../scripts/security/capabilities.ts";

const USAGE = `Usage: bun maintenance/check-powers.ts [--root <skill>]

Compares assets/security/script-powers.json with the code of scripts/.

Exit codes: 0 they agree, 1 at least one difference, 2 input error.`;
const REASON_MIN = 20;

/** The powers of a file and of everything it imports by a relative path. */
function reach(
  file: string,
  unresolved: (specifier: string) => void,
  seen = new Set<string>(),
): Set<Power> {
  if (seen.has(file)) return new Set();
  seen.add(file);
  const source = readFileSync(file, "utf8");
  const powers = powersOf(source);
  for (const { specifier, typeOnly } of importsOf(source)) {
    // The import of a type is gone when the program runs.
    if (!specifier.startsWith(".") || typeOnly) continue;
    const target = resolveFile(file, specifier);
    if (target === null) unresolved(specifier);
    else for (const power of reach(target, unresolved, seen)) powers.add(power);
  }
  return powers;
}

function main(argv: readonly string[]): number {
  const root = readRoot(
    readArgs(argv, ["--root"], []).value("--root") ?? join(import.meta.dir, ".."),
  );
  const list = readJson(join(root, "assets/security/script-powers.json"))["scripts"];
  if (!isRecord(list)) throw new InputError('the list needs an object "scripts"');
  const folder = join(root, "scripts");
  const scripts = existsSync(folder)
    ? readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((name) =>
        name.endsWith(".ts"),
      )
    : [];
  if (scripts.length === 0) throw new InputError(`${folder} holds no script`);

  const findings: Finding[] = [];
  for (const file of scripts.toSorted()) {
    const entry = list[file];
    const named: unknown = isRecord(entry) ? entry["powers"] : [];
    if (!Array.isArray(named)) throw new InputError(`${file}: "powers" must be a list`);
    const used = reach(join(folder, file), (specifier) => {
      findings.push({ kind: "unresolved", file, detail: specifier });
    });
    for (const power of POWERS) {
      if (used.has(power) && !named.includes(power)) {
        findings.push({ kind: "unlisted", file, detail: power });
      }
    }
    for (const power of named) {
      if (!POWERS.some((known) => known === power && used.has(known))) {
        findings.push({ kind: "unused", file, detail: String(power) });
      }
    }
    const why = isRecord(entry) ? entry["why"] : undefined;
    if (isRecord(entry) && (typeof why !== "string" || why.trim().length < REASON_MIN)) {
      findings.push({ kind: "no-reason", file, detail: 'say in "why" what the powers are for' });
    }
  }
  for (const file of Object.keys(list)) {
    if (!scripts.includes(file)) {
      findings.push({ kind: "missing", file, detail: `not under ${relative(root, folder)}/` });
    }
  }
  printFindings(findings);
  if (findings.length === 0) console.log(`ok: ${scripts.length} script(s) match the list`);
  return findings.length === 0 ? 0 : 1;
}

runScript(USAGE, main);
