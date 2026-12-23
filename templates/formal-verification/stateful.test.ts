/**
 * Template: a stateful component checked against a simple model with
 * fast-check commands (model-based testing) under `bun test`.
 *
 * How to adapt:
 * 1. Replace the SUBJECT block with an import of the real code.
 * 2. Write the model as the most obvious data structure that states the
 *    contract. It must not share code with the subject.
 * 3. One command per public operation. `check` says when the operation is
 *    allowed, `run` applies it to both sides and compares what a caller sees.
 * 4. Keep the seeded fault and the run that catches it.
 *
 * Reading: references/formal-verification/stateful-and-races.md
 */
import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

// SUBJECT (replace with an import) ------------------------------------------

interface Cache {
  get(key: string): number | undefined;
  set(key: string, value: number): void;
  readonly size: number;
}

/** Keeps at most `capacity` entries and evicts the least recently used one. */
class LruCache implements Cache {
  readonly #entries = new Map<string, number>();
  readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }

  get(key: string): number | undefined {
    const value = this.#entries.get(key);
    if (value === undefined) return undefined;
    this.#entries.delete(key);
    this.#entries.set(key, value);
    return value;
  }

  set(key: string, value: number): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size > this.capacity) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}

// SEEDED FAULT ----------------------------------------------------------------

/** A read does not refresh the entry, so a recently read key is evicted. */
class LruCacheReadDoesNotRefresh implements Cache {
  readonly #entries = new Map<string, number>();
  readonly capacity: number;
  constructor(capacity: number) {
    this.capacity = capacity;
  }

  get(key: string): number | undefined {
    return this.#entries.get(key);
  }

  set(key: string, value: number): void {
    this.#entries.delete(key);
    this.#entries.set(key, value);
    if (this.#entries.size > this.capacity) {
      const oldest = this.#entries.keys().next().value;
      if (oldest !== undefined) this.#entries.delete(oldest);
    }
  }

  get size(): number {
    return this.#entries.size;
  }
}

// MODEL: the contract as plain data -------------------------------------------

/** Entries from the least to the most recently used. */
interface Model {
  entries: Array<[key: string, value: number]>;
  readonly capacity: number;
}

function touch(model: Model, key: string, value: number): void {
  model.entries = model.entries.filter(([present]) => present !== key);
  model.entries.push([key, value]);
  if (model.entries.length > model.capacity) model.entries.shift();
}

// COMMANDS --------------------------------------------------------------------

class SetCommand implements fc.Command<Model, Cache> {
  readonly key: string;
  readonly value: number;
  constructor(key: string, value: number) {
    this.key = key;
    this.value = value;
  }
  check = () => true;
  run(model: Model, real: Cache): void {
    touch(model, this.key, this.value);
    real.set(this.key, this.value);
    expect(real.size).toBe(model.entries.length);
  }
  toString = () => `set(${this.key}, ${this.value})`;
}

class GetCommand implements fc.Command<Model, Cache> {
  readonly key: string;
  constructor(key: string) {
    this.key = key;
  }
  check = () => true;
  run(model: Model, real: Cache): void {
    const expected = model.entries.find(([present]) => present === this.key)?.[1];
    if (expected !== undefined) touch(model, this.key, expected);
    expect(real.get(this.key)).toBe(expected);
  }
  toString = () => `get(${this.key})`;
}

// A small key space makes collisions, and so evictions, frequent.
const key = fc.constantFrom("a", "b", "c");

const commands = fc.commands(
  [
    fc.tuple(key, fc.integer()).map(([name, value]) => new SetCommand(name, value)),
    key.map((name) => new GetCommand(name)),
  ],
  // The default size gives ten commands at most, too few to fill the cache,
  // read an old entry and then overflow it. The seeded fault showed that.
  { size: "medium" },
);

const behavesLikeTheModel = (create: (capacity: number) => Cache) =>
  fc.property(fc.integer({ min: 1, max: 2 }), commands, (capacity, sequence) => {
    fc.modelRun(() => ({ model: { entries: [], capacity }, real: create(capacity) }), sequence);
  });

// RUNS ------------------------------------------------------------------------

describe("LRU cache", () => {
  test("behaves like the model for every command sequence", async () => {
    await fc.assert(behavesLikeTheModel((capacity) => new LruCache(capacity)));
  });

  test("the model catches the cache whose reads do not refresh", async () => {
    let report = "";
    try {
      await fc.assert(
        behavesLikeTheModel((capacity) => new LruCacheReadDoesNotRefresh(capacity)),
        { seed: 1 },
      );
    } catch (error) {
      report = String(error);
    }
    expect(report).toContain("Counterexample");
  });
});
