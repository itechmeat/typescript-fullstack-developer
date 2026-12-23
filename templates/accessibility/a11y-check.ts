/**
 * Template: axe-core as an assertion in component tests that run in a real
 * browser (Vitest browser mode).
 *
 * The pattern:
 * 1. It checks the rules of WCAG 2.2 A and AA. Rules about a whole page
 *    (title, language, landmarks) belong to the audit of the running page,
 *    scripts/accessibility/page-audit.ts of the skill.
 * 2. It waits for transitions first. In the middle of a fade the text has a
 *    lower contrast, and the check fails now and then.
 * 3. It refuses an element that is empty or hidden, such as a closed dialog:
 *    axe finds no problem in nothing.
 * 4. `undecided` holds what axe could not decide, such as text over a
 *    gradient. It is not a pass; a person looks at it.
 *
 * Use it once per state that looks different: open, invalid, empty.
 *
 *   expect((await checkAccessibility(container)).problems).toEqual([]);
 *
 * SUBJECT: nothing. Reading: references/accessibility/automated-checks.md
 * Checked against axe-core 4.14.1 and Vitest 5.1.2.
 */

import axe from "axe-core";

const WCAG_2_2_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

interface AccessibilityReport {
  /** One line per broken rule and element. Empty when nothing was found. */
  readonly problems: readonly string[];
  /** What a person has to look at. */
  readonly undecided: readonly string[];
}

const lines = (results: readonly axe.Result[]) =>
  results.flatMap(({ id, help, nodes }) =>
    nodes.map(({ target, html }) => `${id}: ${help} (${target.join(" ")}) ${html}`),
  );

async function transitionsEnded(): Promise<void> {
  // The end of one animation may start the next one.
  for (let round = 0; round < 5; round++) {
    // An endless, a paused and a scroll-driven animation never finish by themselves.
    const ending = document
      .getAnimations()
      .filter(
        ({ playState, timeline, effect }) =>
          playState === "running" &&
          timeline === document.timeline &&
          effect?.getComputedTiming().endTime !== Infinity,
      );
    if (ending.length === 0) return;
    await Promise.allSettled(ending.map(async (animation) => animation.finished));
  }
}

/** For a dialog or a menu pass `document.body`: a popup is rendered outside the container. */
export async function checkAccessibility(root: Element): Promise<AccessibilityReport> {
  await transitionsEnded();
  const results = await axe.run(root, {
    runOnly: { type: "tag", values: WCAG_2_2_AA },
    elementRef: true,
  });
  // Some rules look at hidden elements too, and one at `body` when nothing is in it.
  const sawSomething = [...results.passes, ...results.violations, ...results.incomplete].some(
    ({ id, nodes }) =>
      id !== "aria-hidden-body" && nodes.some(({ element }) => element?.checkVisibility()),
  );
  if (!sawSomething)
    throw new Error("checkAccessibility: the element is empty or hidden, so nothing was checked");
  return { problems: lines(results.violations), undecided: lines(results.incomplete) };
}
