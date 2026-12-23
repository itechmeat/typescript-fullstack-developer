/**
 * Reading a value of the type `unknown` without a cast: the small guards
 * that turn "something from outside" into a type the compiler can follow.
 *
 * Invariant: no function here trusts a shape it has not looked at, and no
 * lookup can be answered by Object.prototype.
 *
 * Use these for small reads. A whole document from outside is parsed by a
 * schema at the border. Copy the file as it is; the SUBJECT block shows use.
 */

export type UnknownRecord = Readonly<Record<string, unknown>>;

/** A plain object or a class instance, not null and not an array. */
export function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Reads an own property. A plain `record[key]` with a key from outside
 * can return an inherited member such as `constructor` or `toString`.
 */
export function ownProperty(record: UnknownRecord, key: string): unknown {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/** A number that is safe to compute with: not NaN, not an infinity. */
export function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Narrows an array and every element of it. A hole counts as undefined. */
export function isArrayOf<T>(
  value: unknown,
  isItem: (item: unknown) => item is T,
): value is readonly T[] {
  return Array.isArray(value) && Array.from(value).every((item) => isItem(item));
}

/**
 * Reads a whole number from text, for environment variables and query
 * parameters. `Number("")` is 0 and `parseInt("12px")` is 12, so neither is
 * used: the text must be digits only.
 */
export function wholeNumberFrom(text: string | undefined): number | undefined {
  if (text === undefined || !/^-?\d+$/.test(text.trim())) return undefined;
  const value = Number(text.trim());
  return Number.isSafeInteger(value) ? value : undefined;
}

// SUBJECT ----------------------------------------------------------------------
// A small read from a parsed JSON value. Replace it.

export interface Dimensions {
  readonly width: number;
  readonly height: number;
  readonly tags: readonly string[];
}

/** Returns the narrowed value or null. It never returns its input under a cast. */
export function readDimensions(value: unknown): Dimensions | null {
  if (!isRecord(value)) return null;
  const width = ownProperty(value, "width");
  const height = ownProperty(value, "height");
  const tags = ownProperty(value, "tags") ?? [];
  if (!isFiniteNumber(width) || !isFiniteNumber(height)) return null;
  if (!isArrayOf(tags, isNonEmptyString)) return null;
  return { width, height, tags };
}
