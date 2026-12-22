/**
 * Template: what every adapter of the port must do, for every input. Run it
 * against each adapter, the one in memory and the one on the database, and
 * the use cases mean the same on both.
 *
 * Statements:
 *   S1  After any list of adds, the store holds exactly the accepted ones, in
 *       order, and no two of them share a name in any letter case.
 *   S2  Of two saves of one loaded copy the first succeeds, the second is stale.
 *
 * Reading: references/architecture/slices.md
 */
import { expect } from "bun:test";

import * as fc from "fast-check";

import type { SubjectStore } from "../domain/subject-store.ts";
import { nameKey, type Subject } from "../domain/subject.ts";

// SUBJECT ----------------------------------------------------------------------

/** Few letters, so that names often differ only in case. */
const names = fc.array(
  fc.string({ unit: fc.constantFrom("a", "A", "b"), minLength: 1, maxLength: 2 }),
  {
    maxLength: 12,
  },
);

/** `makeStore` gives an empty store on each call. */
export async function checkStoreLaw(makeStore: () => SubjectStore): Promise<void> {
  await fc.assert(
    fc.property(names, async (wanted) => {
      const store = makeStore();
      const accepted: Subject[] = [];
      for (const name of wanted) {
        // Each add must see the one before it.
        const result = await store.add(name);
        const isFree = accepted.every((subject) => nameKey(subject.name) !== nameKey(name));
        expect(result.ok).toBe(isFree);
        if (result.ok) accepted.push(result.subject);
      }
      expect(await store.list()).toEqual(accepted);

      const [first] = accepted;
      if (first === undefined) return;
      const loaded = await store.get(first.id);
      expect(loaded).toEqual(first);
      expect((await store.save(first)).ok).toBe(true);
      expect(await store.save(first)).toEqual({ ok: false, refusal: "stale" });
    }),
  );
}
