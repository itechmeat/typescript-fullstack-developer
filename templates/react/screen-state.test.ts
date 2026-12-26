/**
 * Template: the laws of a screen that cannot contradict itself, with
 * fast-check on Node. Each law takes the implementation, so it runs on the
 * real functions, where it must hold, and on a seeded fault, which it must
 * catch. SubjectScreen.browser.test.tsx proves that the page prints what
 * these functions say.
 *
 * SUBJECT: `Row`, and the words in `claimsAbsence` when the sentences change.
 * Reading: references/react/screen-states.md,
 * references/formal-verification/property-testing.md
 * Checked against fast-check 5.0.1 and Vitest 5.1.2.
 */
import * as fc from "fast-check";
import { describe, expect, test } from "vitest";

import {
  screenState,
  summarize,
  toFilter,
  type Answer,
  type QueryView,
  type ScreenState,
  type Summary,
} from "./screen-state.ts";

// SUBJECT -------------------------------------------------------------------

interface Row {
  readonly id: string;
}

/** The screen says that there is nothing, for now or for this filter. */
const claimsAbsence = ({ status }: Summary) => /^No .* (?:yet|match)/.test(status);

// What cannot be, does not compile. Checked by the type check, never run. -----

const problem = new Error("down");
const rows = { filter: null, problem: null, refreshing: false };

export const impossible: readonly ScreenState<Row>[] = [
  // @ts-expect-error a ready list has at least one item
  { kind: "ready", items: [], ...rows },
  // @ts-expect-error an error is not an empty screen
  { kind: "empty", problem },
  // @ts-expect-error "no matches" needs the filter that hides the items
  { kind: "no-matches", filter: null },
  // @ts-expect-error a loading screen has no items to count
  { kind: "loading", offline: false, items: [] },
  // @ts-expect-error a partial list says what is known of the whole
  { kind: "partial", items: [], ...rows },
];

// GENERATORS ------------------------------------------------------------------

const filters = fc.option(fc.constantFrom("be", "a b", "yet"));
const answers: fc.Arbitrary<Answer<Row>> = fc
  .record({
    items: fc.uniqueArray(fc.record({ id: fc.uuid() }), {
      maxLength: 5,
      selector: (row) => row.id,
    }),
    // How far the total is from the number of items: -1 is a server that contradicts itself.
    more: fc.option(fc.constantFrom(0, 0, 0, 1, 2000, -1)),
    failedParts: fc.oneof(fc.constant([]), fc.subarray(["Archive", "Shared"], { minLength: 1 })),
    filter: filters,
  })
  .map(({ more, ...answer }) => ({
    ...answer,
    total: more === null ? null : Math.max(0, answer.items.length + more),
  }));
const fetchStatus = fc.constantFrom("fetching", "paused", "idle");
const queries: fc.Arbitrary<QueryView<Row>> = fc.record({
  data: fc.option(answers, { nil: undefined }),
  error: fc.option(fc.constant(problem)),
  fetchStatus,
});
const answered = fc.record({ data: answers, error: fc.constant(null), fetchStatus });

// LAWS ------------------------------------------------------------------------

interface Screen {
  readonly stateOf: (query: QueryView<Row>) => ScreenState<Row>;
  readonly summaryOf: (state: ScreenState<Row>) => Summary;
}

/** A law takes the implementation: the real one or a seeded fault. */
type Law = (screen: Screen) => Parameters<typeof fc.assert>[0];

const itemsOf = (state: ScreenState<Row>) => ("items" in state ? state.items : []);

/** The numbers of a sentence, without the ones that people typed. */
const numbersIn = (sentence: string) =>
  sentence
    .replace(/"[^"]*"/, "")
    .match(/\d[\d,]*/g)
    ?.map((digits) => Number(digits.replaceAll(",", ""))) ?? [];

/** The headline, the badge, the status line and the list say the same number. */
const partsAgree: Law = ({ stateOf, summaryOf }: Screen) =>
  fc.property(queries, (query) => {
    const state = stateOf(query);
    const { count, headline, badge, status } = summaryOf(state);
    if (count === null) {
      expect(badge).toBeNull();
      expect([...numbersIn(headline), ...numbersIn(status)]).toEqual([]);
      return;
    }
    expect(numbersIn(count)[0]).toBe(itemsOf(state).length);
    expect(numbersIn(headline)).toEqual(numbersIn(count));
    expect(numbersIn(badge ?? "")).toEqual(numbersIn(count));
    expect([[], numbersIn(count)]).toContainEqual(numbersIn(status));
  });

/** Every item that is in the cache is on the screen, whatever the request does. */
const nothingIsLost: Law = ({ stateOf }: Screen) =>
  fc.property(queries, (query) => {
    expect(itemsOf(stateOf(query))).toEqual(query.data?.items ?? []);
  });

/** "Nothing here" needs a whole answer, no error and no items; then it is said. */
const absenceIsKnown: Law = ({ stateOf, summaryOf }: Screen) =>
  fc.property(queries, (query) => {
    const { data, error } = query;
    const known =
      error === null &&
      data !== undefined &&
      data.items.length === 0 &&
      data.total === 0 &&
      data.failedParts.length === 0;
    expect(claimsAbsence(summaryOf(stateOf(query)))).toBe(known);
  });

/** With a filter the screen speaks about the filter, not about the whole. */
const filterIsNamed: Law = ({ stateOf, summaryOf }: Screen) =>
  fc.property(answered, (query) => {
    const { filter } = query.data;
    const { headline, badge, status, count } = summaryOf(stateOf(query));
    expect(status.includes(`"${filter}"`)).toBe(filter !== null);
    if (count === null) return;
    expect([headline, badge].map((text) => text?.endsWith(" found"))).toEqual([
      filter !== null,
      filter !== null,
    ]);
  });

/** A view of a part never passes as the whole, and it names what is missing. */
const partSaysSo: Law = ({ stateOf, summaryOf }: Screen) =>
  fc.property(answered, (query) => {
    const { data } = query;
    const { count, status } = summaryOf(stateOf(query));
    const whole = data.failedParts.length === 0 && data.total === data.items.length;
    expect(count === String(data.items.length)).toBe(whole);
    for (const part of data.failedParts) expect(status).toContain(part);
    // A total is said only when the server knows it and every part answered, and it can be true.
    const [shown = 0, total] = numbersIn(count ?? "");
    if (total === undefined) return;
    expect([data.failedParts, data.total]).toEqual([[], total]);
    expect(total).toBeGreaterThan(shown);
  });

/** An error is always on the screen, and loading is said only without one. */
const errorIsShown: Law = ({ stateOf }: Screen) =>
  fc.property(queries, (query) => {
    const state = stateOf(query);
    const shown = state.kind === "failed" ? state.error : "problem" in state && state.problem;
    expect(shown || null).toBe(query.error);
    expect(state.kind === "loading").toBe(query.data === undefined && query.error === null);
  });

const real: Screen = { stateOf: screenState, summaryOf: summarize };

describe("for every answer and every state of the request", () => {
  test.each([
    ["the headline, the badge, the status line and the list agree", partsAgree],
    ["every item in the cache is on the screen", nothingIsLost],
    ["absence is said exactly when it is known", absenceIsKnown],
    ["a filter is named and never reads as an empty whole", filterIsNamed],
    ["a part never passes as the whole", partSaysSo],
    ["an error is always shown", errorIsShown],
  ])("%s", async (_name, law) => {
    await fc.assert(law(real), { numRuns: 500 });
  });
});

// SEEDED FAULTS: the smallest plausible mistakes --------------------------------

/** Counts the answer again for the badge and forgets that it is one page. */
const badgeCountsAgain: Screen = {
  stateOf: screenState,
  summaryOf: (state) => ({ ...summarize(state), badge: String(itemsOf(state).length) }),
};
/** `data ?? []`: a request without an answer looks like an empty one. */
const missingIsEmpty: Screen = {
  ...real,
  stateOf: ({ data, ...query }) =>
    screenState({
      ...query,
      data: data ?? { items: [], total: 0, failedParts: [], filter: null },
    }),
};
/** `if (error) return <Failed />` first: a failed refetch takes the rows away. */
const errorFirst: Screen = {
  ...real,
  stateOf: (query) => screenState(query.error === null ? query : { ...query, data: undefined }),
};
/** Forgets the filter: "No subjects yet" while the search hides all of them. */
const filterForgotten: Screen = {
  ...real,
  stateOf: ({ data, ...query }) =>
    screenState({ ...query, data: data && { ...data, filter: null } }),
};
/** Trusts the number of items on the page. */
const pageIsAll: Screen = {
  ...real,
  stateOf: ({ data, ...query }) =>
    screenState({
      ...query,
      data: data && { ...data, total: data.items.length, failedParts: [] },
    }),
};
/** Keeps the rows and says nothing about the refetch that failed. */
const errorSwallowed: Screen = {
  ...real,
  stateOf: (query) => screenState(query.data === undefined ? query : { ...query, error: null }),
};

test.each([
  ["a badge with a count of its own", partsAgree, badgeCountsAgain],
  ["a missing answer read as an empty list", absenceIsKnown, missingIsEmpty],
  ["rows removed by a failed refetch", nothingIsLost, errorFirst],
  ["a filter left out of the words", filterIsNamed, filterForgotten],
  ["one page counted as the whole", partSaysSo, pageIsAll],
  ["a failed refetch that is not shown", errorIsShown, errorSwallowed],
])("the laws catch %s", async (_name, law, fault) => {
  // A fixed seed: this run must fail every time. The laws above take a new seed on every run.
  await expect(fc.assert(law(fault), { seed: 1 })).rejects.toThrow("Counterexample");
});

// The cases that the contract names -----------------------------------------------

test("zero is the text 0, a number that is not known is no text", () => {
  const whole = { items: [], total: 0, failedParts: [], filter: null };
  const query = { error: null, fetchStatus: "idle" } as const;
  expect(summarize(screenState({ ...query, data: whole })).badge).toBe("0");
  expect(summarize(screenState({ ...query, data: undefined })).badge).toBeNull();
  expect(summarize(screenState({ ...query, data: { ...whole, total: null } })).badge).toBeNull();
});

test("spaces in the search field are no filter", () => {
  expect(["", "  ", " be "].map(toFilter)).toEqual([null, null, "be"]);
});
