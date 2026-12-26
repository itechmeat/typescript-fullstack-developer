# Design

Read this first when a task decides how something looks: a new page or
screen, a restyle, a theme from a brand, a page that looks like every other
generated page, a visual review, or a `DESIGN.md`. How the CSS is written is
the topic `css`; the parts are the topic `shadcn-base-ui`. This topic is about
what to build and how to judge it.

**Most of this topic is judgement, not fact.** It gives defaults that hold
up well and the questions that find a better answer. The words of the owner, the
brief and the project's `DESIGN.md` win over each of them. What was run is marked
as checked: `@google/design.md` 0.5.0 and Chromium 161 on 2026-12-26.

## Contents

- Which file to read
- Rules that always hold
- Who owns what
- Tools of this topic
- Limits

## Which file to read

| Task | File |
| --- | --- |
| A new look, a redesign, a landing page, a theme from a brand; the request says "premium" or "modern" | [direction.md](direction.md) |
| It looks generic, templated or machine-made; a check of a plan before it is built | [defaults.md](defaults.md) |
| The order and size of things: first screen, sections, spacing, cards, the phone | [composition.md](composition.md) |
| Choose a palette, a dark theme, an accent; choose fonts and sizes | [colour-and-type.md](colour-and-type.md) |
| A screen people work in: dashboard, table, settings, editor | [app-screens.md](app-screens.md) |
| Words of the interface, sample data, pictures, icons | [words-and-pictures.md](words-and-pictures.md) |
| Look at a result, review a page, answer "what do you think of it" | [visual-review.md](visual-review.md) |
| Read, write or check a `DESIGN.md` | [design-md.md](design-md.md) |
| A whole page or redesign, step by step; the meaning of a word | [workflow.md](workflow.md) |

## Rules that always hold

1. **Find the system before you add to it.** Read the `DESIGN.md`, the token file
   and the components first. A page shares the look of its product. A button
   restyled inside one screen is the start of a second system: change the
   token, or add a variant to the component.
2. **A small request stays small.** "Make this button clearer" is not an order
   for a new look. Keep the identity, the texts and all that was not named.
3. **Decide, do not decorate.** Each choice can be explained by the subject,
   the people or the job. A choice whose only reason is that such pages look so
   is a default: use it knowingly or replace it ([defaults.md](defaults.md)).
4. **One thing leads.** On each screen one element is seen first, and it is what
   the person came for. When everything is emphasised, nothing is.
5. **Never invent proof.** No customer, quote, number, logo, award or review
   that nobody supplied. Leave the place out and say so. Sample data is
   recognisable as sample in the report, not on the screen.
6. **Beauty does not cost use.** Contrast, a visible focus, all states, the
   keyboard, 320 px and reduced motion hold in the most daring design. The floor
   is `references/css/accessibility.md` and
   `references/accessibility/overview.md`.
7. **Look at it.** Code that reads well can look broken. No visual change is
   done before the rendered page was seen, on a wide screen and a phone, in each
   theme. Without eyes for pictures, hand over the screenshots and say that nobody has
   judged them.
8. **Write the decision down.** A new colour role, a changed scale, a rejected
   idea: into the `DESIGN.md` with its reason. Without it the next change undoes it.

## Who owns what

| Subject | Home |
| --- | --- |
| Tokens, `light-dark()`, theme switching | `references/css/tokens.md` |
| Contrast numbers, `oklch()`, font loading | `references/css/color-and-type.md` |
| Layout without breakpoints, fluid sizes | `references/css/layout.md`, `references/css/responsive.md` |
| Whether something should move, and how; springs | `references/css/motion-design.md`, `references/css/motion.md` |
| Corners, glass, gradient borders, shadows | `references/css/surfaces.md` |
| Loading, empty, partial and failed data on a screen | `references/react/screen-states.md` |
| Component anatomy and variants | `references/shadcn-base-ui/component-anatomy.md` |
| Focus, names, keyboard, the audit of a page | `references/accessibility/overview.md` |

## Tools of this topic

| Template | What it gives |
| --- | --- |
| `templates/design/DESIGN.md` | The look of a product in one file: values, roles, rules, decisions |
| `templates/design/design-brief.md` | One page to fill before a new look: people, job, material, idea, plan |
| `templates/design/visual-review.md` | The report of a visual review |

| Script | What it does | Exit codes |
| --- | --- | --- |
| `scripts/design/page-look.ts` | Screenshots of a running page at 1440 and 390 px in light and dark, and counts for the review: font sizes, colours, left edges, corners, shadows | 0 pictures written, 2 input |
| `scripts/design/design-md-check.ts` | Compares the values of a `DESIGN.md` with the token file, theme by theme | 0 they agree, 1 they differ, 2 input |

Contrast: `scripts/css/contrast-check.ts`. A spring as an easing:
`scripts/css/spring-easing.ts`.

## Limits

1. No script says whether a page is beautiful. The counts of `page-look.ts` show
   where to look; they are not a mark.
2. Logos, print, slides, illustration and generated pictures are other work. The
   topic says how to use what exists.
3. Taste ages. When a rule here has become the look of every page, the reason
   behind it still holds and its example does not.
