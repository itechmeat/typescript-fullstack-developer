/**
 * Template: one screen, one state, one summary. The headline, the badge in
 * the navigation, the status line and the list of a screen are often
 * computed in four places and then contradict each other. Here one pure
 * function turns the query and its answer into one tagged union, and one
 * more turns the union into every number and sentence of the screen.
 *
 * The rules this file follows:
 * 1. Every state is a case of its own: loading, failed, empty, no matches,
 *    partial, ready. What a state cannot have, its type does not have: a
 *    `ready` without items or an `empty` with an error does not compile.
 * 2. A screen claims only what its answer covers. "No subjects yet" needs a
 *    whole answer without a filter. One page of many or an answer with a
 *    part that failed is `partial`, and it says what is missing.
 * 3. The filter comes with the answer, not from the search field. While the
 *    next answer loads, the words still describe the rows on the screen.
 * 4. Rows stay when a refetch fails: they are data plus a `problem`. With no
 *    rows to keep, an error is `failed`, never `empty`.
 * 5. Zero is the text "0". A number that is not known is `null`, no text.
 *
 * SUBJECT: the words. Reading: references/react/screen-states.md
 */

export type NonEmpty<Item> = readonly [Item, ...Item[]];

/** What the server said, together with the filter it was asked with. */
export interface Answer<Item> {
  readonly items: readonly Item[];
  /** How many items fit the filter in the whole; `null` when the server does not know. */
  readonly total: number | null;
  /** Names of the sources that did not answer, for people. */
  readonly failedParts: readonly string[];
  readonly filter: string | null;
}

/** The part of a query that decides the screen; a result of `useQuery` fits. */
export interface QueryView<Item> {
  readonly data: Answer<Item> | undefined;
  readonly error: Error | null;
  readonly fetchStatus: "fetching" | "paused" | "idle";
}

interface Rows {
  readonly filter: string | null;
  /** The last refetch failed: the rows may be out of date. */
  readonly problem: Error | null;
  readonly refreshing: boolean;
}

export type ScreenState<Item> =
  | { readonly kind: "loading"; readonly offline: boolean }
  | { readonly kind: "failed"; readonly error: Error; readonly retrying: boolean }
  | { readonly kind: "empty" }
  | { readonly kind: "no-matches"; readonly filter: string }
  | (Rows & {
      readonly kind: "partial";
      readonly items: readonly Item[];
      readonly total: number | null;
      readonly failedParts: readonly string[];
    })
  | (Rows & { readonly kind: "ready"; readonly items: NonEmpty<Item> });

/** The text of a search field as a filter: spaces alone are no filter. */
export function toFilter(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === "" ? null : trimmed;
}

function isNonEmpty<Item>(items: readonly Item[]): items is NonEmpty<Item> {
  return items.length > 0;
}

export function screenState<Item>(query: QueryView<Item>): ScreenState<Item> {
  const { data, error, fetchStatus } = query;
  const refreshing = fetchStatus === "fetching";
  // Nothing to keep on the screen: an error decides before any word about absence.
  if (error !== null && (data === undefined || !isNonEmpty(data.items)))
    return { kind: "failed", error, retrying: refreshing };
  if (data === undefined) return { kind: "loading", offline: fetchStatus === "paused" };

  const { items, filter, failedParts } = data;
  const rows = { filter, problem: error, refreshing };
  // A total counts only what answered, and one below the rows on the screen is wrong.
  const total =
    failedParts.length === 0 && data.total !== null && data.total >= items.length
      ? data.total
      : null;
  if (total !== items.length) return { kind: "partial", items, total, failedParts, ...rows };
  if (isNonEmpty(items)) return { kind: "ready", items, ...rows };
  return filter === null ? { kind: "empty" } : { kind: "no-matches", filter };
}

/** Every number and sentence of the screen. A component prints these and counts nothing. */
export interface Summary {
  /** The count as text; `null` when it is not known, which is not zero. */
  readonly count: string | null;
  readonly headline: string;
  readonly badge: string | null;
  /** The line that is shown and announced. */
  readonly status: string;
}

// SUBJECT -------------------------------------------------------------------

const LOCALE = "en";
const NOUN = { one: "subject", other: "subjects" };
const TITLE = "Subjects";

const pluralRules = new Intl.PluralRules(LOCALE);
const numbers = new Intl.NumberFormat(LOCALE);
const names = new Intl.ListFormat(LOCALE);

function noun(count: number): string {
  return pluralRules.select(count) === "one" ? NOUN.one : NOUN.other;
}

/** `amount` decides between "subject" and "subjects". */
function counted(count: string, amount: number, filter: string | null, status: string): Summary {
  const found = filter === null ? "" : " found";
  return {
    count,
    headline: `${count} ${noun(amount)}${found}`,
    badge: `${count}${found}`,
    status,
  };
}

function uncounted(status: string): Summary {
  return { count: null, headline: TITLE, badge: null, status };
}

export function summarize<Item>(state: ScreenState<Item>): Summary {
  switch (state.kind) {
    case "loading":
      return uncounted(
        state.offline
          ? `No connection. The ${NOUN.other} load when it is back.`
          : `Loading ${NOUN.other}.`,
      );
    case "failed":
      // The alert speaks for a failure; the status line speaks again on a retry.
      return uncounted(state.retrying ? `Loading ${NOUN.other}.` : "");
    case "empty":
      return counted(numbers.format(0), 0, null, `No ${NOUN.other} yet.`);
    case "no-matches": {
      const { filter } = state;
      return counted(numbers.format(0), 0, filter, `No ${NOUN.other} match "${filter}".`);
    }
    case "partial": {
      const { items, total, failedParts, filter } = state;
      const shown = numbers.format(items.length);
      const scope = filter === null ? "" : ` for "${filter}"`;
      if (total !== null) {
        const count = `${shown} of ${numbers.format(total)}`;
        return counted(count, total, filter, `Showing ${count} ${noun(total)}${scope}.`);
      }
      const missing =
        failedParts.length === 0
          ? "There may be more."
          : `Not loaded: ${names.format(failedParts)}.`;
      if (items.length === 0)
        return uncounted(
          `The answer${scope} has no ${NOUN.other}, but it is not whole. ${missing}`,
        );
      const status = `Showing ${shown} ${noun(items.length)}${scope}. ${missing}`;
      return counted(`${shown}+`, items.length + 1, filter, status);
    }
    case "ready": {
      const { items, filter } = state;
      const count = numbers.format(items.length);
      const scope = filter === null ? "" : ` for "${filter}"`;
      const status = `Showing ${count} ${noun(items.length)}${scope}.`;
      return counted(count, items.length, filter, status);
    }
    default: {
      const unhandled: never = state;
      throw new Error(`Unhandled state ${JSON.stringify(unhandled)}`);
    }
  }
}
