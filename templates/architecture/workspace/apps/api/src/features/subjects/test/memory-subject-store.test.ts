/** The law of the port on the adapter in memory, and seeded faults that it must catch. */
import { expect, test } from "bun:test";

import { createMemorySubjectStore } from "../adapters/memory-subject-store.ts";
import type { SubjectStore } from "../domain/subject-store.ts";
import { checkStoreLaw } from "./store-law.ts";

const makeStore = (): SubjectStore => createMemorySubjectStore(() => crypto.randomUUID());

test("the store in memory keeps the law of the port", async () => {
  await checkStoreLaw(makeStore);
});

test("control: a store that lists in reverse breaks S1", async () => {
  const reversed = (): SubjectStore => {
    const store = makeStore();
    return { ...store, list: async () => (await store.list()).toReversed() };
  };
  await expect(checkStoreLaw(reversed)).rejects.toThrow();
});

test("control: a store that accepts one name from two calls at once breaks S1", async () => {
  const racy = (): SubjectStore => {
    const store = makeStore();
    let running = 0;
    return {
      ...store,
      add: async (name) => {
        // The second of two calls at once does not see what the first one writes.
        running += 1;
        const seen = running > 1 ? makeStore() : store;
        await Promise.resolve();
        running -= 1;
        return seen.add(name);
      },
    };
  };
  await expect(checkStoreLaw(racy)).rejects.toThrow();
});

test("control: a store that raises the version and drops the change breaks S2", async () => {
  const lossy = (): SubjectStore => {
    const store = makeStore();
    return {
      ...store,
      save: async (subject) => {
        const before = await store.get(subject.id);
        return store.save(before === undefined ? subject : { ...before, version: subject.version });
      },
    };
  };
  await expect(checkStoreLaw(lossy)).rejects.toThrow();
});

test("control: a store that accepts an old copy breaks S2", async () => {
  const forgiving = (): SubjectStore => {
    const store = makeStore();
    return { ...store, save: async (subject) => ({ ok: true, subject }) };
  };
  await expect(checkStoreLaw(forgiving)).rejects.toThrow();
});
