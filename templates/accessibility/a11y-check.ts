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
 * 3. It refuses an element without content: axe finds no problem in nothing.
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
  const ending = document
    .getAnimations()
    .filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity)
    .map(async (animation) => animation.finished);
  await Promise.allSettled(ending);
}

/** For a dialog or a menu pass `document.body`: a popup is rendered outside the container. */
export async function checkAccessibility(root: Element): Promise<AccessibilityReport> {
  if (root.querySelector("*") === null)
    throw new Error("checkAccessibility: the element is empty, so nothing would be checked");
  await transitionsEnded();
  const results = await axe.run(root, { runOnly: { type: "tag", values: WCAG_2_2_AA } });
  return { problems: lines(results.violations), undecided: lines(results.incomplete) };
}
