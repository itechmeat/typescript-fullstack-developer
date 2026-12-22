/** The law of the port on the adapter in memory, and two seeded faults that it must catch. */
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

test("control: a store that accepts an old copy breaks S2", async () => {
  const forgiving = (): SubjectStore => {
    const store = makeStore();
    return { ...store, save: async (subject) => ({ ok: true, subject }) };
  };
  await expect(checkStoreLaw(forgiving)).rejects.toThrow();
});
