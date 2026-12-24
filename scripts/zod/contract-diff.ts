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
 *            A new optional field checks a key that was unknown before.
 *            The old schema decides: a stripping object dropped the key, so
 *            what it stored has none, and the check is a note (only a writer
 *            that sent the key with another type now fails). A loose object
 *            or a catchall kept the value, so the check is a break. A strict
 *            object refused the key: nothing is reported. A field that goes
 *            is judged the same way for readers.
 *            Of a union that takes exactly one option (z.xor), two options
 *            that can both match are a break where the other side accepted
 *            such a value. Options count as able to match together unless
 *            their types, fixed values, limits or required fields exclude it.
 * --export   only these exports. Repeatable. Default: every export that is
 *            a Zod schema, and every schema in an exported plain object
 *            (named Object.field).
 * --json     print one JSON object instead of text.
 *
 * The module is imported, so its top-level code runs: point the script at
 * a module that only defines schemas. Zod is loaded from the module's own
 * node_modules. Types with no JSON Schema form (Date, bigint, Map, Set)
 * become "any": a change to or from such a type is reported, a change
 * between two of them is not. What Zod leaves out of JSON Schema is not
 * compared: refinements, transforms, the flags of a regular expression, the
 * protocol of z.httpUrl(). A clean result is evidence for the shape only.
 * Two different patterns count as a change even when they match the same.
 *
 * Exit codes:
 *   0  snapshot written or printed, or no breaking change
 *   1  at least one breaking change (each is listed)
 *   2  input error (missing module or snapshot, a module that does not
 *      load, no exported Zod 4 schema, an empty snapshot, no zod next to the
 *      module, unknown export, bad argument, a file that cannot be written)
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

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Every exported value that can be a schema: the exports, and the fields of an exported plain object. */
function candidates(exports: Record<string, unknown>): Map<string, unknown> {
  const found = new Map<string, unknown>();
  for (const [name, value] of Object.entries(exports)) {
    found.set(name, value);
    if (!isRecord(value) || isSchema(value)) continue;
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) continue;
    for (const [key, field] of Object.entries(value)) found.set(`${name}.${key}`, field);
  }
  return found;
}

/** A schema of Zod 3, or of zod/v3: it has no JSON Schema form. */
const isOldSchema = (value: unknown): boolean =>
  isRecord(value) && "_def" in value && typeof value["safeParse"] === "function";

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
  let exports: unknown;
  try {
    exports = await import(absolute);
  } catch (error) {
    throw new InputError(`cannot load ${modulePath}: ${errorText(error)}`);
  }
  if (!isRecord(exports)) throw new InputError(`${modulePath} is not a module`);
  const found = candidates(exports);
  for (const [name, value] of found)
    if (!isSchema(value) && isOldSchema(value))
      console.error(`not compared: ${name} is a schema of Zod 3`);
  const names =
    only.length > 0
      ? only
      : [...found.keys()].filter((name) => isSchema(found.get(name))).toSorted();
  if (names.length === 0) throw new InputError(`no exported Zod 4 schema in ${modulePath}`);
  const schemas: Record<string, Schema> = {};
  for (const name of names) {
    const value = found.get(name);
    if (!isSchema(value))
      throw new InputError(`${name} is not an exported Zod schema of ${modulePath}`);
    let shape: unknown;
    try {
      // The input side is the wire form: what a writer sends and what a reader accepts.
      const produced = zod.toJSONSchema(value, {
        io: "input",
        unrepresentable: "any",
        cycles: "ref",
      });
      // The snapshot is the JSON text of the schema: read it back the same way here.
      shape = JSON.parse(JSON.stringify(produced));
    } catch (error) {
      throw new InputError(`${name} has no JSON Schema: ${errorText(error)}`);
    }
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

/** The JSON Schema type of a plain value; a whole number is an integer, as in JSON Schema. */
function typeOf(value: Json): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "number";
  return typeof value;
}

/** The finite list of values a schema accepts, when it has one. */
function values(schema: Schema): Json[] | undefined {
  if (schema.const !== undefined) return [schema.const];
  if (Array.isArray(schema.enum)) return schema.enum;
  if (schema.type === "boolean") return [true, false];
  return schema.type === "null" ? [null] : undefined;
}

function types(schema: Schema): string[] | undefined {
  if (typeof schema.type === "string") return [schema.type];
  if (Array.isArray(schema.type))
    return schema.type.filter((item): item is string => typeof item === "string");
  return undefined;
}

/** The options of a union that accepts a value only when exactly one of them matches, such as z.xor. */
const exclusiveOptions = (schema: Schema): Schema[] | undefined =>
  Array.isArray(schema.oneOf) && schema.anyOf === undefined
    ? schema.oneOf.filter(isObject)
    : undefined;

/** The options of a union, exclusive or not; a list of types is one option per type. */
function options(schema: Schema): Schema[] | undefined {
  const list = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(list)) return list.filter(isObject);
  return Array.isArray(schema.type) && schema.type.length > 1
    ? schema.type.map((type) => ({ ...schema, type }))
    : undefined;
}

/** The parts that must all hold: the schema without its allOf, and each branch of it. */
function parts(schema: Schema): Schema[] {
  if (!Array.isArray(schema.allOf)) return [schema];
  const { allOf, ...base } = schema;
  return [base, ...allOf.filter(isObject)];
}

/** Keywords that restrict a value. Any other keyword is metadata. */
const RESTRICTS = new Set(
  (
    "$ref type const enum anyOf oneOf allOf not properties required additionalProperties propertyNames " +
    "patternProperties items prefixItems minimum exclusiveMinimum maximum exclusiveMaximum multipleOf " +
    "minLength maxLength minItems maxItems minProperties maxProperties pattern format"
  ).split(" "),
);
const acceptsAll = (schema: Schema): boolean =>
  !Object.keys(schema).some((name) => RESTRICTS.has(name));
const acceptsNothing = (schema: Schema): boolean => isObject(schema.not) && acceptsAll(schema.not);

/** A lower or upper limit; `sign` -1 turns an upper limit into a lower one. */
interface Limit {
  readonly at: number;
  readonly strict: boolean;
}

function limit(list: readonly Schema[], name: string, strictName: string, sign: 1 | -1) {
  const whole = list.some((part) => part.type === "integer");
  let found: Limit | undefined;
  for (const part of list) {
    for (const key of [name, strictName]) {
      const value = part[key];
      if (typeof value !== "number") continue;
      let next: Limit = { at: value * sign, strict: key === strictName };
      if (whole)
        next = { at: next.strict ? Math.floor(next.at) + 1 : Math.ceil(next.at), strict: false };
      if (found === undefined || next.at > found.at || (next.at === found.at && next.strict))
        found = next;
    }
  }
  return found;
}

const LIMITS = [
  ["minimum", "exclusiveMinimum", 1],
  ["maximum", "exclusiveMaximum", -1],
  ["minLength", "", 1],
  ["maxLength", "", -1],
  ["minItems", "", 1],
  ["maxItems", "", -1],
  ["minProperties", "", 1],
  ["maxProperties", "", -1],
] as const;

const divides = (value: number, step: number): boolean => {
  const ratio = value / step;
  return Math.abs(ratio - Math.round(ratio)) < 1e-9;
};

function matches(pattern: string, text: string): boolean {
  try {
    return new RegExp(pattern, "u").test(text);
  } catch {
    return new RegExp(pattern).test(text);
  }
}

/** Whether a schema without options and allOf accepts one plain value. */
function acceptsValue(schema: Schema, value: Json): boolean {
  const type = typeOf(value);
  const allowed = types(schema);
  if (
    allowed !== undefined &&
    !allowed.includes(type) &&
    !(type === "integer" && allowed.includes("number"))
  )
    return false;
  const list = values(schema);
  if (list !== undefined && !list.some((item) => same(item, value))) return false;
  if (typeof value === "number") {
    for (const [name, strictName, sign] of LIMITS.slice(0, 2)) {
      const need = limit([schema], name, strictName, sign);
      if (need !== undefined && (need.strict ? value * sign <= need.at : value * sign < need.at))
        return false;
    }
    return typeof schema.multipleOf !== "number" || divides(value, schema.multipleOf);
  }
  if (typeof value !== "string") return true;
  const { minLength, maxLength, pattern, format } = schema;
  const size = Array.from(value).length;
  if (typeof minLength === "number" && size < minLength) return false;
  if (typeof maxLength === "number" && size > maxLength) return false;
  // A format without a pattern cannot be tried here: it counts as refused.
  return typeof pattern === "string" ? matches(pattern, value) : format === undefined;
}

interface Problem {
  readonly path: string;
  readonly message: string;
  /** Worth reading, but no break: "data" is said of the data only, "both" for readers too. */
  readonly note?: "data" | "both";
}

const breaks = (problems: readonly Problem[]): boolean =>
  problems.some((problem) => problem.note === undefined);

/** The fields with a fixed value, such as `{"type":"created"}`: they tell the options of a union apart. */
function tags(schema: Schema): Schema {
  const props = isObject(schema.properties) ? schema.properties : {};
  const fixed = Object.entries(props).flatMap(([name, prop]) =>
    isObject(prop) && prop.const !== undefined ? [[name, prop.const] as const] : [],
  );
  return Object.fromEntries(fixed);
}

function label(schema: Schema): string {
  const list = values(schema);
  if (list !== undefined) return JSON.stringify(list);
  const fixed = tags(schema);
  if (Object.keys(fixed).length > 0) return JSON.stringify(fixed);
  return types(schema)?.join(" | ") ?? "any value";
}

const labels = (schema: Schema): string => options(schema)?.map(label).join(" | ") ?? label(schema);

/** The label of an option, with the required fields of an object that has no tag. */
function optionLabel(schema: Schema): string {
  if (schema.type !== "object" || Object.keys(tags(schema)).length > 0) return label(schema);
  const needed = Array.isArray(schema.required) ? schema.required.map(String) : [];
  return `object with ${needed.length > 0 ? needed.join(", ") : "no required field"}`;
}

/** A schema as the options and single values it is made of. */
function pieces(schema: Schema, root: Schema, depth = 0): Schema[] {
  const own = deref(schema, root);
  const list = depth < 8 ? options(own) : undefined;
  if (list !== undefined) return list.flatMap((option) => pieces(option, root, depth + 1));
  return parts(own).length === 1
    ? (values(own)?.map((value) => ({ const: value })) ?? [own])
    : [own];
}

/** Whether the limits of two schemas of one type leave no value. */
function limitsExclude(a: Schema, b: Schema): boolean {
  return LIMITS.some(([name, strictName, sign], index) => {
    const upper = LIMITS[index + 1];
    if (sign === -1 || upper === undefined) return false;
    const low = limit([a, b], name, strictName, sign);
    const high = limit([a, b], upper[0], upper[1], upper[2]);
    if (low === undefined || high === undefined) return false;
    return low.at > -high.at || (low.at === -high.at && (low.strict || high.strict));
  });
}

/** Whether one value can fit two schemas. True unless the shapes exclude it. */
class Overlap {
  readonly #rootA: Schema;
  readonly #rootB: Schema;
  readonly #known = new Map<Schema, Map<Schema, boolean>>();

  constructor(rootA: Schema, rootB: Schema) {
    this.#rootA = rootA;
    this.#rootB = rootB;
  }

  possible(a: Schema, b: Schema): boolean {
    const left = deref(a, this.#rootA);
    const right = deref(b, this.#rootB);
    const known = this.#known.get(left) ?? new Map<Schema, boolean>();
    this.#known.set(left, known);
    const before = known.get(right);
    if (before !== undefined) return before;
    // A recursive schema that meets the pair again assumes that it can fit.
    known.set(right, true);
    const found = this.#find(left, right);
    known.set(right, found);
    return found;
  }

  #find(left: Schema, right: Schema): boolean {
    if (acceptsNothing(left) || acceptsNothing(right)) return false;
    const leftOptions = options(left);
    if (leftOptions !== undefined)
      return leftOptions.some((option) => this.possible(option, right));
    const rightOptions = options(right);
    if (rightOptions !== undefined)
      return rightOptions.some((option) => this.possible(left, option));
    const [leftParts, rightParts] = [parts(left), parts(right)];
    if (leftParts.length > 1 || rightParts.length > 1)
      return leftParts.every((part) => rightParts.every((other) => this.possible(part, other)));
    const [leftValues, rightValues] = [values(left), values(right)];
    if (leftValues !== undefined) return leftValues.some((value) => mayAccept(right, value));
    if (rightValues !== undefined) return rightValues.some((value) => mayAccept(left, value));
    const [mine, other] = [types(left)?.[0], types(right)?.[0]];
    if (mine === undefined || other === undefined) return true;
    const numbers = [mine, other].every((type) => type === "number" || type === "integer");
    if (mine !== other && !numbers) return false;
    if (limitsExclude(left, right)) return false;
    return mine !== "object" || !this.#fieldsExclude(left, right);
  }

  /** Whether a field that one object requires can never fit the other one. */
  #fieldsExclude(left: Schema, right: Schema): boolean {
    const names = [left.required, right.required].flatMap((list) =>
      Array.isArray(list) ? list.filter((name): name is string => typeof name === "string") : [],
    );
    return names.some((name) => {
      const [mine, other] = [fieldOf(left, name), fieldOf(right, name)];
      if (mine === false || other === false) return true;
      return isObject(mine) && isObject(other) && !this.possible(mine, other);
    });
  }
}

/** What an object says of one key: its schema, false when it refuses the key, else undefined. */
function fieldOf(schema: Schema, name: string): Json | undefined {
  const own = isObject(schema.properties) ? schema.properties[name] : undefined;
  return own ?? (schema.patternProperties === undefined ? schema.additionalProperties : undefined);
}

/** acceptsValue for a format that cannot be tried here: it may accept the value. */
function mayAccept(schema: Schema, value: Json): boolean {
  if (schema.pattern !== undefined) return acceptsValue(schema, value);
  const { format: _, ...rest } = schema;
  return acceptsValue(rest, value);
}

/**
 * Lists why a value valid under `a` may be invalid under `b`.
 * Side data: a = old, b = new. Side readers: a = new, b = old.
 */
class Comparison {
  readonly #rootA: Schema;
  readonly #rootB: Schema;
  readonly #side: Side;
  /** Pairs being compared: a recursive schema meets them again and may assume that they fit. */
  readonly #open = new Map<Schema, Set<Schema>>();
  readonly #done = new Map<Schema, Map<Schema, Problem[]>>();
  /** The unions whose options exclude each other, read as plain ones. */
  readonly #plainUnions = new Map<Schema, Schema>();
  readonly #assumed: { count: number };
  #reverse: Comparison | undefined;

  constructor(rootA: Schema, rootB: Schema, side: Side, reverse?: Comparison) {
    this.#rootA = rootA;
    this.#rootB = rootB;
    this.#side = side;
    this.#reverse = reverse;
    this.#assumed = reverse === undefined ? { count: 0 } : reverse.#assumed;
  }

  run(): Problem[] {
    return same(this.#rootA, this.#rootB) ? [] : this.#compare(this.#rootA, this.#rootB);
  }

  #say(data: string, readers: string, path = ""): Problem {
    return { path, message: this.#side === "data" ? data : readers };
  }

  #at(path: string, a: Schema, b: Schema): Problem[] {
    return this.#compare(a, b).map((problem) => ({ ...problem, path: path + problem.path }));
  }

  #compare(a: Schema, b: Schema): Problem[] {
    const left = deref(a, this.#rootA);
    const right = deref(b, this.#rootB);
    const known = this.#done.get(left)?.get(right);
    if (known !== undefined) return known;
    const open = this.#open.get(left) ?? new Set<Schema>();
    this.#open.set(left, open);
    if (open.has(right)) {
      this.#assumed.count += 1;
      return [];
    }
    const before = this.#assumed.count;
    open.add(right);
    const all = this.#differ(left, right);
    open.delete(right);
    const seen = new Set<string>();
    const problems = all.filter(({ path, message }) => {
      const key = `${path}: ${message}`;
      return !seen.has(key) && seen.add(key);
    });
    // A result that rests on an assumption holds only inside the comparison that made it.
    if (this.#assumed.count === before) {
      const done = this.#done.get(left) ?? new Map<Schema, Problem[]>();
      this.#done.set(left, done.set(right, problems));
    }
    return problems;
  }

  #differ(left: Schema, right: Schema): Problem[] {
    if (acceptsAll(right) && !acceptsNothing(right)) return [];
    if (acceptsNothing(left)) return [];
    if (acceptsNothing(right)) {
      const what = label(left);
      return [
        this.#say(
          `no value is accepted any more (was ${what})`,
          `can now be ${what}, old readers accept no value`,
        ),
      ];
    }
    if (acceptsAll(left)) {
      const what = labels(right);
      return [
        this.#say(
          `was any value, now only ${what}`,
          `can now be any value, old readers accept only ${what}`,
        ),
      ];
    }
    const rightParts = parts(right);
    if (rightParts.length > 1) return rightParts.flatMap((part) => this.#compare(left, part));
    const leftParts = parts(left);
    // A value fits every part of the left side: one part that fits is enough.
    if (leftParts.length > 1) {
      const fit = leftParts
        .map((part) => this.#compare(part, right))
        .find((problems) => !breaks(problems));
      if (fit !== undefined) return fit;
    }
    const exclusive = exclusiveOptions(right);
    if (exclusive !== undefined)
      return [
        ...this.#compare(left, this.#asPlainUnion(right, exclusive)),
        ...this.#bothMatch(left, exclusive),
      ];
    const leftOptions = options(left);
    const rightOptions = options(right);
    // Options that exclude each other lose that when they are compared one by one.
    if (exclusiveOptions(left) !== undefined && rightOptions !== undefined) {
      const fit = rightOptions
        .map((option) => this.#compare(left, option))
        .find((problems) => !breaks(problems));
      if (fit !== undefined) return fit;
    }
    if (leftOptions !== undefined)
      return leftOptions.flatMap((option) => this.#compare(option, right));
    if (rightOptions !== undefined) return this.#intoUnion(left, rightOptions);
    if (leftParts.some((part) => part.$ref !== undefined || part.properties !== undefined)) {
      if (leftParts.length > 1)
        return this.#best(leftParts.map((part) => this.#compare(part, right)));
    }
    const list = values(left);
    if (list !== undefined) return this.#fixedValues(list, right);
    return [
      ...this.#plain(left, leftParts, right),
      ...this.#fields(left, right),
      ...this.#items(left, right),
    ];
  }

  #asPlainUnion(union: Schema, list: readonly Schema[]): Schema {
    const known = this.#plainUnions.get(union);
    if (known !== undefined) return known;
    const plain: Schema = { anyOf: [...list] };
    this.#plainUnions.set(union, plain);
    return plain;
  }

  /** Values of the left side that fit two options of a union that takes exactly one. */
  #bothMatch(left: Schema, list: readonly Schema[]): Problem[] {
    const own = exclusiveOptions(left);
    const all = pieces(left, this.#rootA);
    const within = new Overlap(this.#rootB, this.#rootB);
    const across = new Overlap(this.#rootA, this.#rootB);
    this.#reverse ??= new Comparison(this.#rootB, this.#rootA, this.#side, this);
    const reverse = this.#reverse;
    /** Two options of the left side took both already, so it refused the value too: yes, no, or but for a new field. */
    const refusedBefore = (one: Schema, two: Schema): "yes" | "no" | "nearly" => {
      const found = own?.flatMap((option, index) => {
        const first = reverse.#compare(one, option);
        if (breaks(first)) return [];
        return own.flatMap((other, at) => {
          const both = at === index ? [] : [...first, ...reverse.#compare(two, other)];
          return at === index || breaks(both) ? [] : [both.some(({ note }) => note === "both")];
        });
      });
      if (found === undefined || found.length === 0) return "no";
      return found.includes(false) ? "yes" : "nearly";
    };
    const clash = (first: Schema, second: Schema): Problem | undefined => {
      for (const one of pieces(first, this.#rootB)) {
        for (const two of pieces(second, this.#rootB)) {
          if (!within.possible(one, two)) continue;
          if (!all.some((piece) => across.possible(piece, one) && across.possible(piece, two)))
            continue;
          // What a single value shares with another option is that value.
          const shared = [one, two].find((piece) => values(piece) !== undefined);
          const refused = refusedBefore(shared ?? one, shared ?? two);
          if (refused === "yes") continue;
          const what = `a value that fits two options, ${optionLabel(one)} and ${optionLabel(two)},`;
          const problem = this.#say(
            `${what} is refused: exactly one may match`,
            `can now be ${what} which old readers refuse: exactly one may match`,
          );
          return refused === "no" ? problem : { ...problem, note: "both" };
        }
      }
      return undefined;
    };
    return list.flatMap((first, index) =>
      list.slice(index + 1).flatMap((second) => clash(first, second) ?? []),
    );
  }

  /** The candidate with the fewest breaking problems, then the fewest notes. */
  #best(results: readonly Problem[][]): Problem[] {
    const weight = (list: readonly Problem[]): number =>
      list.reduce((sum, problem) => sum + (problem.note === undefined ? 1000 : 1), 0);
    return results.toSorted((x, y) => weight(x) - weight(y))[0] ?? [];
  }

  #intoUnion(left: Schema, rightOptions: readonly Schema[]): Problem[] {
    const list = values(left);
    if (list !== undefined && list.length > 1)
      return list.flatMap((value) => this.#intoUnion({ const: value }, rightOptions));
    const results = rightOptions.map((option) => this.#compare(left, option));
    const best = this.#best(results);
    if (!breaks(best)) return best;
    // The one option with the same tag, or the same type, is the one that changed: its problems say more.
    const tag = tags(left);
    const tagged = Object.keys(tag).length > 0;
    const kin = results.filter((_, index) => {
      const option = deref(rightOptions[index] ?? {}, this.#rootB);
      return tagged
        ? same(tags(option), tag)
        : list === undefined && values(option) === undefined && same(option.type, left.type);
    });
    const [problems] = kin;
    if (problems !== undefined && kin.length === 1) return problems;
    const what = label(left);
    return [
      this.#say(
        `${what} is no longer accepted by any option of the union`,
        `can now be ${what}, which no option of old readers accepts`,
      ),
    ];
  }

  #fixedValues(list: readonly Json[], right: Schema): Problem[] {
    const missing = list.filter((value) => !acceptsValue(right, value));
    if (missing.length === 0) return [];
    const what = JSON.stringify(missing);
    return [
      this.#say(
        `value ${what} is no longer accepted`,
        `can now be ${what}, which old readers refuse`,
      ),
    ];
  }

  /** Types, limits, patterns and formats. */
  #plain(left: Schema, leftParts: readonly Schema[], right: Schema): Problem[] {
    const allowed = types(right);
    const missing = (types(left) ?? []).filter(
      (type) =>
        allowed !== undefined &&
        !allowed.includes(type) &&
        !(type === "integer" && allowed.includes("number")),
    );
    if (missing.length > 0) {
      const what = missing.join(" | ");
      return [
        this.#say(
          `type ${what} is no longer accepted`,
          `can now be ${what}, which old readers refuse`,
        ),
      ];
    }
    const accepted = values(right);
    if (accepted !== undefined) {
      const what = JSON.stringify(accepted);
      return [this.#say(`now limited to ${what}`, `is no longer limited to ${what}`)];
    }
    const out: Problem[] = [];
    // An integer bound such as > 0 equals >= 1 only when the left side is an integer.
    const whole = left.type === "integer" ? [{ type: "integer" }] : [];
    for (const [name, strictName, sign] of LIMITS) {
      const need = limit([right, ...whole], name, strictName, sign);
      if (need === undefined) continue;
      const own = limit([...leftParts, ...whole], name, strictName, sign);
      if (
        own !== undefined &&
        (own.at > need.at || (own.at === need.at && (own.strict || !need.strict)))
      )
        continue;
      const show = ({ at, strict }: Limit): string =>
        `${strict ? strictName : name} ${String(at * sign)}`;
      const was = own === undefined ? "no limit" : show(own);
      out.push(
        this.#say(`now ${show(need)} (was ${was})`, `now ${was}, old readers need ${show(need)}`),
      );
    }
    const { multipleOf, pattern, format } = right;
    if (
      typeof multipleOf === "number" &&
      !(left.type === "integer" && divides(1, multipleOf)) &&
      !leftParts.some(
        (part) => typeof part.multipleOf === "number" && divides(part.multipleOf, multipleOf),
      )
    )
      out.push(this.#rule("multipleOf", multipleOf));
    const named = typeof format === "string" && !NAMED_BY_PATTERN.has(format);
    const sameFormat = leftParts.some((part) => part.format === format);
    // A format with a pattern is compared by the pattern, and shown by its name.
    if (
      pattern === undefined
        ? named && !sameFormat
        : !leftParts.some((part) => part.pattern === pattern)
    )
      out.push(
        named && !sameFormat ? this.#rule("format", format) : this.#rule("pattern", pattern ?? ""),
      );
    return out;
  }

  #rule(name: string, value: Json): Problem {
    const what = `${name} ${JSON.stringify(value)}`;
    return this.#say(`must now match ${what}`, `need not match ${what} any more`);
  }

  #fields(left: Schema, right: Schema): Problem[] {
    const out: Problem[] = [];
    const leftProps = isObject(left.properties) ? left.properties : {};
    const rightProps = isObject(right.properties) ? right.properties : {};
    const leftRequired = Array.isArray(left.required) ? left.required : [];
    const rightRequired = Array.isArray(right.required) ? right.required : [];
    const leftRest = left.additionalProperties;
    const rightRest = right.additionalProperties;
    for (const name of rightRequired) {
      if (typeof name === "string" && !leftRequired.includes(name))
        out.push(
          this.#say(
            "is now required",
            "may now be missing, old readers require it",
            `/${escape(name)}`,
          ),
        );
    }
    for (const [name, schema] of Object.entries(leftProps)) {
      if (!isObject(schema)) continue;
      const path = `/${escape(name)}`;
      const target = rightProps[name];
      if (isObject(target)) out.push(...this.#at(path, schema, target));
      else if (rightRest === false)
        out.push(
          this.#say(
            "the field is no longer accepted",
            "a new field that old readers refuse as unknown",
            path,
          ),
        );
      else if (isObject(rightRest)) out.push(...this.#at(path, schema, rightRest));
      else if (right.patternProperties === undefined)
        out.push({ path, message: "the field is no longer declared and is dropped", note: "data" });
      if (!isObject(target) && isObject(right.propertyNames))
        out.push(...this.#at(path, { const: name }, right.propertyNames));
    }
    if (left.type !== "object") return out;
    if (rightRest === false && leftRest !== false)
      out.push(
        this.#say(
          "unknown fields are now refused",
          "unknown fields are now accepted, old readers refuse them",
        ),
      );
    if (isObject(rightRest) && isObject(leftRest)) out.push(...this.#at("/*", leftRest, rightRest));
    else if (isObject(rightRest) && leftRest === undefined && !acceptsAll(rightRest))
      out.push(
        this.#say(
          "unknown fields are now checked",
          "unknown fields are no longer checked, old readers check them",
        ),
      );
    // A key that was unknown and gets a field of its own is checked from now on.
    const names = isObject(left.propertyNames) ? deref(left.propertyNames, this.#rootA) : {};
    for (const [name, schema] of Object.entries(rightProps)) {
      if (leftProps[name] !== undefined || !isObject(schema)) continue;
      if (leftRest === false || !mayAccept(names, name)) continue;
      const path = `/${escape(name)}`;
      if (isObject(leftRest) && !acceptsAll(leftRest)) {
        out.push(...this.#at(path, leftRest, schema));
        continue;
      }
      const target = deref(schema, this.#rootB);
      if (rightRequired.includes(name) || acceptsAll(target)) continue;
      const what = `that does not fit the field (${labels(target)})`;
      const kept = leftRest !== undefined || left.patternProperties !== undefined;
      const problem = this.#say(
        `a new field: the old schema ${kept ? "kept" : "dropped"} this key unchecked, a value ${what} is now refused`,
        `the field is no longer declared: a value ${what} is now ${kept ? "kept" : "dropped"} unchecked, old readers refuse it`,
        path,
      );
      out.push(kept ? problem : { ...problem, note: "both" });
    }
    if (isObject(right.propertyNames) && leftRest !== false)
      out.push(
        ...this.#at(
          "/(keys)",
          isObject(left.propertyNames) ? left.propertyNames : { type: "string" },
          right.propertyNames,
        ),
      );
    const own = isObject(left.patternProperties) ? left.patternProperties : {};
    const checked = isObject(right.patternProperties) ? right.patternProperties : {};
    for (const [pattern, schema] of Object.entries(checked)) {
      const mine = own[pattern];
      if (isObject(schema))
        out.push(...this.#at(`/(${pattern})`, isObject(mine) ? mine : {}, schema));
    }
    return out;
  }

  #items(left: Schema, right: Schema): Problem[] {
    const out: Problem[] = [];
    const count = (schema: Schema): number =>
      Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0;
    const item = (schema: Schema, index: number): Json | undefined =>
      (Array.isArray(schema.prefixItems) ? schema.prefixItems[index] : undefined) ?? schema.items;
    for (let index = 0; index < Math.max(count(left), count(right)); index += 1) {
      const [mine, other] = [item(left, index), item(right, index)];
      if (isObject(mine) && isObject(other)) out.push(...this.#at(`/${index}`, mine, other));
    }
    if (isObject(left.items) && isObject(right.items))
      out.push(...this.#at("/*", left.items, right.items));
    return out;
  }
}

/** Names Zod writes as a format next to patterns of its own; the patterns are compared. */
const NAMED_BY_PATTERN = new Set(["starts_with", "ends_with", "includes", "regex"]);

function compare(name: string, side: Side, before: Schema, after: Schema): Change[] {
  const [a, b] = side === "data" ? [before, after] : [after, before];
  return new Comparison(a, b, side)
    .run()
    .filter((problem) => problem.note !== "data" || side === "data")
    .map(({ path, message, note }) => ({
      level: note === undefined ? "breaking" : "note",
      schema: name,
      side,
      path,
      message,
    }));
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
    if (Object.keys(schemas).length === 0) throw new Error("it holds no schema");
    return { zod: parsed["zod"], schemas };
  } catch (error) {
    throw new InputError(`cannot read snapshot ${path}: ${errorText(error)}`);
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
      try {
        writeFileSync(out, text);
      } catch (error) {
        throw new InputError(`cannot write ${out}: ${errorText(error)}`);
      }
      console.log(`wrote ${Object.keys(snapshot.schemas).length} schema(s) to ${out}`);
    }
    return 0;
  }

  if (against === undefined) throw new InputError("check needs --against <snapshot>");
  const saved = readSnapshot(against);
  const changes: Change[] = [];
  const names = Object.keys(saved.schemas).filter(
    (name) => only.length === 0 || only.includes(name),
  );
  if (names.length === 0) throw new InputError(`${against} holds none of ${only.join(", ")}`);
  for (const [name, before] of Object.entries(saved.schemas)) {
    if (!names.includes(name)) continue;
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
      `${names.length} schema(s) compared: ${breaking.length} breaking, ${changes.length - breaking.length} note(s)`,
    );
  }
  return breaking.length > 0 ? 1 : 0;
}

try {
  process.exit(await main(Bun.argv.slice(2)));
} catch (error) {
  if (error instanceof InputError) {
    console.error(`input error: ${error.message}\n\n${USAGE}`);
  } else console.error(`error: ${errorText(error)}`);
  process.exit(2);
}
