# Looking at a result

Read this before a visual change is called done, and when somebody asks for a review,
a critique or "what do you think of it". The report has a form:
`templates/design/visual-review.md`.

## Contents

- Pictures first
- The passes
- How bad it is
- Repair, or the owner's decision
- The rounds
- A second pair of eyes
- What a review must not do

## Pictures first

1. **Judge the picture, not the code.** Who wrote the code reads the intention into it.
2. **Make the pictures with one command:**
   `bun <skill>/scripts/design/page-look.ts <url> --out <folder>` gives 1440 and 390 px in light
   and dark, and counts. Then open every picture. What it prints hides credentials and the
   values of a query; the pictures show what the page shows, so do not pass on those of a page
   with personal data.
3. **Add the states that matter:** open, empty, long content, failed, a bad day. Data for a
   state comes from the project's own test data, never from changing real accounts.
4. **Who cannot see pictures does not accept a look.** Hand the files over, give the counts,
   and write that nobody has judged them.

## The passes

One after the other, each with its own question:

1. **One second:** what was the one thing? **Five seconds:** what is this, for whom, what
   can be done here?
2. **Small:** the wide picture scaled down to 480 px, which kind of product and which year does it look like?
3. **Squint:** two or three masses of clearly different size, or many alike?
4. **Without the logo:** a competitor's page? Does the idea reach the last section?
5. **Edges:** how many left edges? (`page-look.ts` counts them.)
6. **Space:** related things near, sections far, no accidental hole.
7. **Type:** one clear jump, five or six sizes, no single word on a last line.
8. **Colour:** where is the accent and what does it say? What is loudest on a calm day?
9. **Pictures:** real, one treatment, each with a job?
10. **Phone:** a layout of its own, or the wide one squeezed?
11. **States:** focus, disabled, empty, error, loading.
12. **Overlaps:** anything over text or a control, at any place of scrolling?
13. **Defaults:** those of [defaults.md](defaults.md) that nobody can give a reason for.

For a screen people work in, walk its main job from the entry to the result and note each
place where you hesitated.

## How bad it is

| Level | Meaning |
| --- | --- |
| P0 | Cannot be used or is untrue: unreadable, out of reach, broken, an invented claim |
| P1 | Hurts the main job or the identity: the wrong thing leads, the action is hidden |
| P2 | Visible fault of craft: spacing, alignment, a part that differs from its siblings |
| P3 | Polish |

When the skeleton itself is wrong, the first finding says **redo this block** and why, and no
polish is listed for it. A polished wrong page only looks more finished.

Say also what works and must survive the repairs. Without it the next round sands off the
best part.

## Repair, or the owner's decision

- **Repair:** against the `DESIGN.md`, the components, or the floor of accessibility. It gets
  built when the task was to change something; in a review it is proposed.
- **Decision:** taste, or a change of a written rule. Give a recommendation, what it goes
  against, and a picture of both. Write the answer down with its reason, also a no.

Every finding has a place (page, width, theme), the effect on a person and a concrete change:
"the gap above the heading from 16 to 48 px", not "needs more air".

## The rounds

1. The scripts first: `scripts/css/css-audit.ts`, `scripts/css/contrast-check.ts`,
   `scripts/accessibility/page-audit.ts`.
2. Pictures, passes, findings by level.
3. Repair the three worst, take new pictures, look again.
4. Stop after three rounds, or when only P3 is left. Name what still falls short.

## A second pair of eyes

A fresh agent sees what the builder no longer sees. It gets the pictures, the
`DESIGN.md` and the question of the owner in their own words. It does not get the builder's
defence. For a flow, another one gets only the running page and an account for tests, says what
it thinks the product is, and does the most important thing it finds. It reports what
it saw, not how many users would fail.

Sort its findings: a real fault, a fault of the tool or of the test data, a guess.

## What a review must not do

1. **Claim a check that was not run.** An honest gap is worth more than an invented pass.
2. **Change the page,** when a review was asked for.
3. **Give a mark in place of findings.** A number compares two rounds of the same work, no more.
4. **Correct taste in somebody's name.** "I would" is a decision for the owner.
