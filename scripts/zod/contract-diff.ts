#!/usr/bin/env bun
/**
 * Saves the shape of every exported Zod schema of a module and later says
 * which changes break old data or old readers. Use it on a contract module
 * (request and response schemas shared with clients) and on the schemas of
 * stored data, before the change is merged.
 *
 *   bun contract-diff.ts snapshot <module> [--export <name>]... [--out <file>]
 *   bun contract-diff.ts check <module> --against <file> [--export <name>]... [--json]
 *
 * snapshot   prints a JSON snapshot: the wire form (the input side) of each
 *            exported schema as JSON Schema. --out writes it to a file
 *            instead (the only write this script does).
 * check      compares the module with a snapshot in two directions:
 *              data     every value the old schema accepted must still be
 *                       accepted: stored data, queued messages and older
 *                       clients still send it
 *              readers  every value the new schema accepts must be
 *                       accepted by the old one: older readers (clients,
 *                       consumers) still parse what the new side writes
 *            A field that the new schema silently drops is listed as a
 *            note: the data is lost, but nothing fails. A field that got a
 *            default is optional on the wire and counts as "may be
 *            missing" for readers, though the encoder always writes it.
 * --export   only these exports. Repeatable. Default: every export that is
 *            a Zod schema.
 * --json     print one JSON object instead of text.
 *
 * The module is imported, so its top-level code runs: point the script at
 * a module that only defines schemas. Zod is loaded from the module's own
 * node_modules. Types with no JSON Schema form (Date, bigint, transforms)
 * become "any" and are not compared; refinements are not compared either.
 * A clean result is evidence for the shape, not for the refinements.
 *
 * Exit codes:
 *   0  snapshot written or printed, or no breaking change
 *   1  at least one breaking change (each is listed)
 *   2  input error (missing module or snapshot, no zod next to the module,
 *      unknown export, bad argument)
 *
 * Needs only Bun and the project's own zod.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const USAGE = `Usage:
  bun contract-diff.ts snapshot <module> [--export <name>]... [--out <file>]
  bun contract-diff.ts check <module> --against <file> [--export <name>]... [--json]

Snapshots exported Zod schemas as JSON Schema and reports breaking changes.

Examples:
  bun contract-diff.ts snapshot src/contract.ts --out contract.snapshot.json
  bun contract-diff.ts check src/contract.ts --against contract.snapshot.json

Exit codes: 0 no breaking change, 1 breaking changes, 2 input error.`;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Schema = { [key: string]: Json };
type Side = "data" | "readers";

interface Snapshot {
  readonly tool: "contract-diff";
  readonly zod: string;
  readonly schemas: Record<string, Schema>;
}

interface Change {
  readonly level: "breaking" | "note";
  readonly schema: string;
  readonly side: Side;
  readonly path: string;
  readonly message: string;
}

class InputError extends Error {}

/** A snapshot as read back from a file: `zod` is printed as it was saved. */
interface SavedSnapshot {
  readonly zod: unknown;
  readonly schemas: Record<string, Schema>;
}

interface ZodLike {
  toJSONSchema(schema: unknown, params: Record<string, unknown>): unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isJson(value: unknown): value is Json {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every((item: unknown) => isJson(item));
  return isRecord(value) && Object.values(value).every((item) => isJson(item));
}

function isSchemaObject(value: unknown): value is Schema {
  return isRecord(value) && Object.values(value).every((item) => isJson(item));
}

/** The zod module must export toJSONSchema (Zod 4); its signature cannot be checked at run time. */
function isZodLike(value: unknown): value is ZodLike {
  return isRecord(value) && typeof value["toJSONSchema"] === "function";
}

async function loadModule(
  modulePath: string,
  only: readonly string[],
): Promise<{ zod: string; schemas: Record<string, Schema> }> {
  const absolute = resolve(modulePath);
  if (!existsSync(absolute)) throw new InputError(`${modulePath} does not exist`);
  let zodEntry: string;
  let zodPackage: string;
  try {
    zodEntry = Bun.resolveSync("zod", dirname(absolute));
    zodPackage = Bun.resolveSync("zod/package.json", dirname(absolute));
  } catch {
    throw new InputError(`no zod is installed next to ${modulePath}`);
  }
  const zod: unknown = await import(zodEntry);
  if (!isZodLike(zod)) throw new InputError(`the zod next to ${modulePath} has no toJSONSchema`);
  const zodManifest: unknown = JSON.parse(readFileSync(zodPackage, "utf8"));
  if (!isRecord(zodManifest) || typeof zodManifest["version"] !== "string")
    throw new InputError(`the zod next to ${modulePath} has no version`);
  const version = zodManifest["version"];
  const exports: unknown = await import(absolute);
  if (!isRecord(exports)) throw new InputError(`${modulePath} is not a module`);
  const names =
    only.length > 0
      ? only
      : Object.keys(exports)
          .filter((name) => isSchema(exports[name]))
          .toSorted();
  const schemas: Record<string, Schema> = {};
  for (const name of names) {
    const value = exports[name];
    if (!isSchema(value))
      throw new InputError(`${name} is not an exported Zod schema of ${modulePath}`);
    // The input side is the wire form: what a writer sends and what a reader accepts.
    const produced = zod.toJSONSchema(value, {
      io: "input",
      unrepresentable: "any",
      cycles: "ref",
    });
    // The snapshot is the JSON text of the schema: read it back the same way here.
    const shape: unknown = JSON.parse(JSON.stringify(produced));
    if (!isSchemaObject(shape))
      throw new InputError(`${name} has no JSON Schema object form in ${modulePath}`);
    schemas[name] = shape;
  }
  return { zod: version, schemas };
}

function isSchema(value: unknown): boolean {
  return typeof value === "object" && value !== null && "_zod" in value;
}

const isObject = (value: Json | undefined): value is Schema =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const same = (a: Json | undefined, b: Json | undefined): boolean =>
  JSON.stringify(a) === JSON.stringify(b);
const escape = (key: string): string => key.replaceAll("~", "~0").replaceAll("/", "~1");

/** Follows "#" and "#/$defs/<name>" references inside one document. */
function deref(schema: Schema, root: Schema): Schema {
  let current = schema;
  for (let hops = 0; typeof current.$ref === "string" && hops < 32; hops += 1) {
    const ref = current.$ref;
    if (ref === "#") current = root;
    else if (ref.startsWith("#/$defs/") && isObject(root.$defs)) {
      const target = root.$defs[ref.slice("#/$defs/".length)];
      if (!isObject(target)) return current;
      current = target;
    } else return current;
  }
  return current;
}

function types(schema: Schema): string[] | undefined {
  if (typeof schema.type === "string")
    return schema.type === "integer" ? ["integer"] : [schema.type];
  if (Array.isArray(schema.type))
    return schema.type.filter((item): item is string => typeof item === "string");
  return undefined;
}

function values(schema: Schema): Json[] | undefined {
  if (schema.const !== undefined) return [schema.const];
  return Array.isArray(schema.enum) ? schema.enum : undefined;
}

function options(schema: Schema): Schema[] | undefined {
  const list = schema.anyOf ?? schema.oneOf;
  return Array.isArray(list) ? list.filter(isObject) : undefined;
}

const LOWER = ["minimum", "exclusiveMinimum", "minLength", "minItems", "minProperties"];
const UPPER = ["maximum", "exclusiveMaximum", "maxLength", "maxItems", "maxProperties"];
const EXACT = ["pattern", "format", "multipleOf"];

/**
 * Records why a value valid under `a` may be invalid under `b`.
 * Direction data: a = old, b = new. Direction readers: a = new, b = old.
 */
interface Context {
  readonly rootA: Schema;
  readonly rootB: Schema;
  readonly path: string;
  readonly seen: Set<string>;
  readonly side: Side;
}

function subset(a: Schema, b: Schema, ctx: Context, out: string[], notes: string[]): void {
  const left = deref(a, ctx.rootA);
  const right = deref(b, ctx.rootB);
  const key = `${JSON.stringify(left).length}:${JSON.stringify(right).length}:${ctx.path}`;
  if (ctx.seen.has(key)) return;
  ctx.seen.add(key);
  const at = ctx.path === "" ? "(root)" : ctx.path;
  if (
    Object.keys(right).every(
      (name) => name === "$schema" || name === "description" || name === "title",
    )
  )
    return;

  const leftOptions = options(left);
  if (leftOptions !== undefined) {
    for (const option of leftOptions) subset(option, right, ctx, out, notes);
    return;
  }
  const rightOptions = options(right);
  if (rightOptions !== undefined) {
    const fits = rightOptions.some((option) => {
      const trial: string[] = [];
      subset(left, option, { ...ctx, seen: new Set() }, trial, []);
      return trial.length === 0;
    });
    if (!fits) out.push(`${at}: no option of the union accepts it any more`);
    return;
  }

  const leftTypes = types(left);
  const rightTypes = types(right);
  if (rightTypes !== undefined) {
    if (leftTypes === undefined)
      out.push(`${at}: was any value, now only ${rightTypes.join(" | ")}`);
    else {
      const missing = leftTypes.filter(
        (type) =>
          !(rightTypes.includes(type) || (type === "integer" && rightTypes.includes("number"))),
      );
      if (missing.length > 0) {
        out.push(
          ctx.side === "data"
            ? `${at}: type ${missing.join(" | ")} is no longer accepted`
            : `${at}: can now be ${missing.join(" | ")}, which old readers refuse`,
        );
        return;
      }
    }
  }

  const rightValues = values(right);
  if (rightValues !== undefined) {
    const leftValues = values(left);
    if (leftValues === undefined) out.push(`${at}: now limited to ${JSON.stringify(rightValues)}`);
    else {
      const missing = leftValues.filter(
        (value) => !rightValues.some((other) => same(value, other)),
      );
      if (missing.length > 0) {
        out.push(
          ctx.side === "data"
            ? `${at}: value ${JSON.stringify(missing)} is no longer accepted`
            : `${at}: can now be ${JSON.stringify(missing)}, which old readers refuse`,
        );
      }
    }
  }

  for (const bound of LOWER) {
    const limit = right[bound];
    if (typeof limit !== "number") continue;
    const own = left[bound];
    if (typeof own !== "number" || own < limit)
      out.push(`${at}: ${bound} is now ${limit}${typeof own === "number" ? ` (was ${own})` : ""}`);
  }
  for (const bound of UPPER) {
    const limit = right[bound];
    if (typeof limit !== "number") continue;
    const own = left[bound];
    if (typeof own !== "number" || own > limit)
      out.push(`${at}: ${bound} is now ${limit}${typeof own === "number" ? ` (was ${own})` : ""}`);
  }
  for (const name of EXACT) {
    if (right[name] !== undefined && !same(left[name], right[name]))
      out.push(`${at}: ${name} changed to ${JSON.stringify(right[name])}`);
  }

  const leftProps = isObject(left.properties) ? left.properties : {};
  const rightProps = isObject(right.properties) ? right.properties : {};
  const rightRequired = Array.isArray(right.required) ? right.required : [];
  const leftRequired = Array.isArray(left.required) ? left.required : [];
  for (const name of rightRequired) {
    if (typeof name === "string" && !leftRequired.includes(name)) {
      out.push(
        `${ctx.path}/${escape(name)}: ${ctx.side === "data" ? "is now required" : "may now be missing, old readers require it"}`,
      );
    }
  }
  for (const [name, schema] of Object.entries(leftProps)) {
    if (!isObject(schema)) continue;
    const path = `${ctx.path}/${escape(name)}`;
    const target = rightProps[name];
    if (isObject(target)) subset(schema, target, { ...ctx, path }, out, notes);
    else if (right.additionalProperties === false) {
      out.push(
        `${path}: ${ctx.side === "data" ? "the field is no longer accepted" : "a new field that old readers refuse as unknown"}`,
      );
    } else if (isObject(right.additionalProperties))
      subset(schema, right.additionalProperties, { ...ctx, path }, out, notes);
    else notes.push(`${path}: the field is no longer declared and is dropped`);
  }
  if (
    right.additionalProperties === false &&
    left.additionalProperties !== false &&
    left.type === "object"
  ) {
    out.push(`${at}: unknown fields are now refused`);
  }
  if (isObject(left.additionalProperties) && isObject(right.additionalProperties)) {
    subset(
      left.additionalProperties,
      right.additionalProperties,
      { ...ctx, path: `${ctx.path}/*` },
      out,
      notes,
    );
  }
  if (isObject(left.items) && isObject(right.items))
    subset(left.items, right.items, { ...ctx, path: `${ctx.path}/*` }, out, notes);
  const leftItems = left.prefixItems;
  const rightItems = right.prefixItems;
  if (Array.isArray(leftItems) && Array.isArray(rightItems)) {
    leftItems.forEach((item, index) => {
      const other = rightItems[index];
      if (isObject(item) && isObject(other))
        subset(item, other, { ...ctx, path: `${ctx.path}/${index}` }, out, notes);
    });
  }
}

/** Splits a line "<path>: <message>" at its first ": ". */
function splitLine(line: string): { path: string; message: string } {
  const index = line.indexOf(": ");
  return { path: line.slice(0, index), message: line.slice(index + 2) };
}

function compare(name: string, side: Side, before: Schema, after: Schema): Change[] {
  const [a, b] = side === "data" ? [before, after] : [after, before];
  const breaking: string[] = [];
  const notes: string[] = [];
  subset(
    a,
    b,
    { rootA: a, rootB: b, path: "", seen: new Set(), side },
    breaking,
    side === "data" ? notes : [],
  );
  return [
    ...breaking.map((line) => ({
      level: "breaking" as const,
      schema: name,
      side,
      ...splitLine(line),
    })),
    ...notes.map((line) => ({ level: "note" as const, schema: name, side, ...splitLine(line) })),
  ];
}

function readSnapshot(path: string): SavedSnapshot {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (!isRecord(parsed) || parsed["tool"] !== "contract-diff")
      throw new Error("not a contract-diff snapshot");
    const saved = parsed["schemas"];
    if (!isRecord(saved)) throw new Error("not a contract-diff snapshot");
    const schemas: Record<string, Schema> = {};
    for (const [name, schema] of Object.entries(saved)) {
      if (!isSchemaObject(schema)) throw new Error(`the schema ${name} is not a JSON object`);
      schemas[name] = schema;
    }
    return { zod: parsed["zod"], schemas };
  } catch (error) {
    throw new InputError(
      `cannot read snapshot ${path}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function main(argv: readonly string[]): Promise<number> {
  if (argv.length === 0 || argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return argv.length === 0 ? 2 : 0;
  }
  const [command, modulePath, ...rest] = argv;
  if (command !== "snapshot" && command !== "check")
    throw new InputError(`unknown command ${command}`);
  if (modulePath === undefined || modulePath.startsWith("-"))
    throw new InputError("a module path is needed");
  const only: string[] = [];
  let out: string | undefined;
  let against: string | undefined;
  let json = false;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === undefined) break;
    const value = rest[index + 1];
    if (arg === "--json") json = true;
    else if (arg === "--export" && value !== undefined) {
      only.push(value);
      index += 1;
    } else if (arg === "--out" && value !== undefined && command === "snapshot") {
      out = value;
      index += 1;
    } else if (arg === "--against" && value !== undefined && command === "check") {
      against = value;
      index += 1;
    } else throw new InputError(`unknown or incomplete option ${arg}`);
  }

  const current = await loadModule(modulePath, only);
  if (command === "snapshot") {
    const snapshot: Snapshot = {
      tool: "contract-diff",
      zod: current.zod,
      schemas: current.schemas,
    };
    const text = `${JSON.stringify(snapshot, null, 2)}\n`;
    if (out === undefined) process.stdout.write(text);
    else {
      writeFileSync(out, text);
      console.log(`wrote ${Object.keys(snapshot.schemas).length} schema(s) to ${out}`);
    }
    return 0;
  }

  if (against === undefined) throw new InputError("check needs --against <snapshot>");
  const saved = readSnapshot(against);
  const changes: Change[] = [];
  for (const [name, before] of Object.entries(saved.schemas)) {
    if (only.length > 0 && !only.includes(name)) continue;
    const now = current.schemas[name];
    if (now === undefined) {
      changes.push({
        level: "breaking",
        schema: name,
        side: "data",
        path: "",
        message: "the schema is no longer exported",
      });
      continue;
    }
    changes.push(...compare(name, "data", before, now), ...compare(name, "readers", before, now));
  }
  for (const name of Object.keys(current.schemas)) {
    if (saved.schemas[name] === undefined)
      changes.push({
        level: "note",
        schema: name,
        side: "readers",
        path: "",
        message: "new schema",
      });
  }
  const breaking = changes.filter((change) => change.level === "breaking");
  if (json)
    console.log(
      JSON.stringify(
        { zod: current.zod, snapshotZod: saved.zod, changes, breaking: breaking.length },
        null,
        2,
      ),
    );
  else {
    for (const change of changes) {
      console.log(
        `${change.level} ${change.schema} ${change.side} ${change.path || "(root)"}: ${change.message}`,
      );
    }
    console.log(
      `${Object.keys(saved.schemas).length} schema(s) compared: ${breaking.length} breaking, ${changes.length - breaking.length} note(s)`,
    );
  }
  return breaking.length > 0 ? 1 : 0;
}

try {
  process.exit(await main(Bun.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
