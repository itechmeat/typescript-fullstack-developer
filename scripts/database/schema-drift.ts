#!/usr/bin/env bun
/**
 * Reports whether the Drizzle schema of a project has changes that no
 * migration holds yet: a schema edited without `drizzle-kit generate`, or a
 * generated migration that was deleted. The kit compares the schema with
 * the latest snapshot, not with the SQL files: a hand edit of a SQL file is
 * found by migration-audit.ts, not here.
 *
 *   bun schema-drift.ts [--root <project>] [--config <file>] [--json]
 *
 * How: it imports the kit configuration to learn the migration folder, copies
 * that folder into a temporary one, runs the project's own `drizzle-kit
 * generate` against the copy without a terminal, and reads what the kit did.
 * The kit gets a small configuration that imports the project's own and
 * changes only `out`, so a function or a regular expression in it is kept.
 * This script writes nothing in the project.
 *
 * It runs code of the project: the configuration (with all that it imports)
 * runs in this process and again in the kit, and the kit loads the schema. Use
 * it only on a project whose code you would run.
 *
 * Statements (the contract):
 *   1. "No schema changes" from the kit is no drift (exit 0).
 *   2. A migration the kit writes into the copy is drift; its SQL is printed
 *      (exit 1).
 *   3. A kit that stops to ask whether a column or table was renamed is
 *      drift too (exit 1). Without a terminal drizzle-kit 0.31 prints an
 *      error and exits 0 without writing a file, and 1.0 asks for hints.
 *   4. The exit code of 0.31 is 0 after an error too: only the last line of
 *      its output, with no error beside it, is an answer. Anything else (a broken configuration, a schema that
 *      does not load) is an input error (exit 2), never a pass.
 *
 * Exit codes:
 *   0  the migrations hold the schema
 *   1  drift: a migration is missing, or the kit needs a decision
 *   2  input error: no configuration, no drizzle-kit in the project or a
 *      folder above it, no migration folder, or the kit failed
 *
 * Needs Bun and drizzle-kit installed in the project or its workspace. The
 * temporary folder is removed.
 */

import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const USAGE = `Usage: bun schema-drift.ts [options]

Runs the project's drizzle-kit generate against a copy of its migration
folder and reports a schema that no migration holds. Changes nothing itself,
but it runs the project's kit configuration and loads its schema.

  --root <dir>     the project (default: the current directory)
  --config <file>  the kit configuration (default: <root>/drizzle.config.ts)
  --json           print the result as JSON
  --help           print this text

Exit codes: 0 no drift, 1 drift, 2 input error.`;

class InputError extends Error {}

function parseArgs(argv: readonly string[]) {
  const options = {
    root: process.cwd(),
    config: undefined as string | undefined,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const next = argv[++i];
      if (next === undefined || next.startsWith("--")) throw new InputError(`${arg} needs a value`);
      return next;
    };
    if (arg === "--root") options.root = resolve(value());
    else if (arg === "--config") options.config = resolve(value());
    else if (arg === "--json") options.json = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new InputError(`unknown argument: ${arg}`);
  }
  return options;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function listFiles(dir: string): Set<string> {
  const found = new Set<string>();
  const walk = (folder: string) => {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) walk(path);
      else found.add(relative(dir, path));
    }
  };
  walk(dir);
  return found;
}

/** The kit of the project: a workspace may hold it in a folder above. */
function findKit(root: string): string {
  for (let folder = root; ; folder = dirname(folder)) {
    const kit = join(folder, "node_modules/.bin/drizzle-kit");
    if (existsSync(kit)) return kit;
    if (folder === dirname(folder))
      throw new InputError(`drizzle-kit is not installed in ${root} or a folder above it`);
  }
}

interface Result {
  readonly drift: boolean;
  readonly reason: string;
  readonly sql: readonly { readonly file: string; readonly text: string }[];
}

async function check(root: string, configPath: string): Promise<Result> {
  if (!existsSync(root) || !statSync(root).isDirectory())
    throw new InputError(`not a folder: ${root}`);
  if (!existsSync(configPath)) throw new InputError(`no kit configuration: ${configPath}`);
  const kit = findKit(root);

  let loaded: unknown;
  try {
    loaded = (await import(configPath)) as unknown;
  } catch (error) {
    throw new InputError(`cannot load ${configPath}: ${String(error)}`);
  }
  const config = isRecord(loaded) ? loaded["default"] : undefined;
  if (!isRecord(config)) throw new InputError(`${configPath} has no default export object`);
  const outSetting = typeof config["out"] === "string" ? config["out"] : "drizzle";
  const out = isAbsolute(outSetting) ? outSetting : join(root, outSetting);
  if (!existsSync(out) || listFiles(out).size === 0)
    throw new InputError(
      `no migration folder at ${out}: generate the first migration before checking drift`,
    );

  const scratch = mkdtempSync(join(tmpdir(), "schema-drift-"));
  try {
    const copy = join(scratch, "out");
    cpSync(out, copy, { recursive: true });
    const before = listFiles(copy);
    const driftConfig = join(scratch, "drift.config.ts");
    // Relative to the project: drizzle-kit 0.31 prefixes "./" to the folder when it reads snapshots.
    // The original is imported, not printed: JSON has no functions and no regular expressions.
    writeFileSync(
      driftConfig,
      `import config from ${JSON.stringify(configPath)};\nexport default { ...config, out: ${JSON.stringify(relative(root, copy))} };\n`,
    );

    const run = spawnSync(kit, ["generate", "--config", driftConfig, "--name", "drift"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      // The kit leaves compile caches in TMPDIR: keep them in the scratch folder, removed below.
      env: { ...process.env, CI: "1", NO_COLOR: "1", TMPDIR: scratch },
      timeout: 180_000,
    });
    const output = `${run.stdout}\n${run.stderr}`;
    const added = [...listFiles(copy)]
      .filter((file) => !before.has(file) && file.endsWith(".sql"))
      .toSorted();

    if (added.length > 0)
      return {
        drift: true,
        reason: "the schema has changes that no migration holds",
        sql: added.map((file) => ({ file, text: readFileSync(join(copy, file), "utf8") })),
      };
    if (/Interactive prompts require a TTY|created or renamed|^missing_hints:/im.test(output))
      return {
        drift: true,
        reason:
          "the kit must ask whether a table or column was renamed or created: run `drizzle-kit generate` in a terminal, or split the change into add, copy, drop",
        sql: [],
      };
    const failed = run.status !== 0 || /^\s+at \S/m.test(run.stderr);
    if (!failed && /^No schema changes/i.test(run.stdout.trim().split("\n").at(-1) ?? ""))
      return { drift: false, reason: "the migrations hold the schema", sql: [] };
    throw new InputError(
      `drizzle-kit generate did not finish (exit ${String(run.status)}):\n${output.trim()}`,
    );
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

async function main(): Promise<number> {
  let options: ReturnType<typeof parseArgs>;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(
      `schema-drift: ${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`,
    );
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const config = options.config ?? join(options.root, "drizzle.config.ts");
  try {
    const result = await check(options.root, config);
    if (options.json)
      console.log(JSON.stringify({ root: options.root, config, ...result }, null, 2));
    else {
      console.log(`${result.drift ? "drift" : "ok"}: ${result.reason}`);
      for (const { file, text } of result.sql) console.log(`\n-- ${file}\n${text.trim()}`);
    }
    return result.drift ? 1 : 0;
  } catch (error) {
    if (error instanceof InputError) {
      console.error(`schema-drift: ${error.message}`);
      return 2;
    }
    throw error;
  }
}

if (import.meta.main) process.exit(await main());
