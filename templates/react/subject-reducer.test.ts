/**
 * Template: a reducer is tested as a pure function, without rendering.
 * Reading: references/react/state.md
 */
import { describe, expect, test } from "vitest";

import {
  initialSubjectState,
  selectedSubject,
  subjectReducer,
  type SubjectState,
} from "./subject-reducer.ts";

// SUBJECT -------------------------------------------------------------------

const withTwo: SubjectState = {
  items: [
    { id: "a", name: "Alpha" },
    { id: "b", name: "Beta" },
  ],
  selectedId: "a",
};

describe("subjectReducer", () => {
  test("a rename shows in the selected item, because only the id is stored", () => {
    const next = subjectReducer(withTwo, { type: "renamed", id: "a", name: "Alef" });
    expect(selectedSubject(next)).toEqual({ id: "a", name: "Alef" });
  });

  test("removing the selected item clears the selection", () => {
    const next = subjectReducer(withTwo, { type: "removed", id: "a" });
    expect(next.selectedId).toBeNull();
    expect(next.items.map((item) => item.id)).toEqual(["b"]);
  });

  test("adding an id that exists returns the same state object", () => {
    const next = subjectReducer(withTwo, { type: "added", item: { id: "b", name: "Other" } });
    expect(next).toBe(withTwo);
  });

  test("a selection points at the chosen item", () => {
    const next = subjectReducer(withTwo, { type: "selected", id: "b" });
    expect(selectedSubject(next)).toEqual({ id: "b", name: "Beta" });
  });

  test("never changes the previous state", () => {
    const before = structuredClone(withTwo);
    subjectReducer(withTwo, { type: "removed", id: "b" });
    expect(withTwo).toEqual(before);
    expect(subjectReducer(initialSubjectState, { type: "selected", id: null })).toEqual(
      initialSubjectState,
    );
  });
});
