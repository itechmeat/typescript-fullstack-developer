/**
 * Template: asynchronous code checked under random interleavings from the
 * fast-check scheduler, with `bun test`. The default is 100 per run: raise
 * `numRuns` for a race that needs one rare order.
 *
 * How to adapt:
 * 1. Replace the SUBJECT block with an import of the real code.
 * 2. Wrap every asynchronous dependency of the subject with the scheduler
 *    (`scheduleFunction` or `schedule`). Anything left unwrapped resolves in
 *    its natural order and hides the race.
 * 3. State what must hold once everything has settled, whatever the order.
 * 4. Keep the seeded fault and the run that catches it.
 *
 * Needs fast-check 5 or newer: `fc.property` with an async predicate. From
 * 4.2 on, `fc.asyncProperty` does the same.
 * Reading: references/formal-verification/stateful-and-races.md
 */
import { describe, expect, test } from "bun:test";

import * as fc from "fast-check";

// SUBJECT (replace with an import) ------------------------------------------

type Fetcher = (query: string) => Promise<string>;

interface SearchBox {
  search(query: string): Promise<void>;
  readonly shown: string | null;
}

/** Shows the answer to the last query asked, whatever order answers arrive in. */
function createSearchBox(fetcher: Fetcher): SearchBox {
  let latest = 0;
  let shown: string | null = null;
  return {
    async search(query) {
      const ticket = ++latest;
      const answer = await fetcher(query);
      if (ticket === latest) shown = answer;
    },
    get shown() {
      return shown;
    },
  };
}

// SEEDED FAULT ----------------------------------------------------------------

/** Shows every answer as it arrives, so a slow old answer overwrites a new one. */
function createSearchBoxLastAnswerWins(fetcher: Fetcher): SearchBox {
  let shown: string | null = null;
  return {
    async search(query) {
      shown = await fetcher(query);
    },
    get shown() {
      return shown;
    },
  };
}

// PROPERTY --------------------------------------------------------------------

const queries = fc.uniqueArray(fc.string({ minLength: 1 }), { minLength: 1, maxLength: 5 });

const showsTheLastQuery = (create: (fetcher: Fetcher) => SearchBox) =>
  fc.property(fc.scheduler(), queries, async (scheduler, asked) => {
    const fetcher = scheduler.scheduleFunction(async (query: string) => `answer to ${query}`);
    const box = create(fetcher);

    const pending = asked.map((query) => box.search(query));
    await scheduler.waitIdle();
    await Promise.all(pending);

    expect(box.shown).toBe(`answer to ${asked.at(-1)}`);
  });

// RUNS ------------------------------------------------------------------------

describe("search box", () => {
  test("shows the answer to the last query whatever order answers arrive in", async () => {
    await fc.assert(showsTheLastQuery(createSearchBox));
  });

  test("the property catches the box where the last answer wins", async () => {
    let report = "";
    try {
      await fc.assert(showsTheLastQuery(createSearchBoxLastAnswerWins), { seed: 1 });
    } catch (error) {
      report = String(error);
    }
    // The report lists the order in which the scheduler released the answers.
    expect(report).toContain("Counterexample");
  });
});
