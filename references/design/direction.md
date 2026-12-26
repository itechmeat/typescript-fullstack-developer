# Direction: deciding how something should look

Read this for a new page or product, a redesign, or a theme made from a brand. A
change inside an existing look skips it. All of it is judgement.

## Contents

- What the surface is for
- Refine or redesign
- What belongs to this subject alone
- The idea in one sentence
- The plan before the code
- Words that decide nothing
- A theme from a brand
- Testing the plan

## What the surface is for

Decide this from the surface, not from the product: the start page of a tool
persuades, its settings are worked in.

| Mode | The person | Good looks like |
| --- | --- | --- |
| Persuade | decides and acts: landing page, pricing, launch | one point of view, one memorable thing, real pictures |
| Work | does a task: dashboard, table, editor, settings | order, quick reading, known patterns, the brand in details |
| Read | understands: documentation, article, help | a good measure, rhythm, easy ways through |
| Show | looks at the work itself: portfolio, gallery | the work leads, the interface steps back |

A mode answers most later questions. A surface to work in rarely wants a big
entrance, and a launch page rarely wants the density of a table.

## Refine or redesign

- **Refine** keeps the identity, the behaviour, the texts and all that the request did
  not name. This is what is meant unless somebody says otherwise.
- **Redesign** replaces the look and keeps the truth: content, functions, limits.
- A rejected direction is not mixed into the next one. Start again from the brief
  and from the decisions that were kept by name.
- When feedback moves several foundations at once (mood, type, colour), or
  the second correction brings new faults, start over. More patches
  only make the wrong thing look finished.

## What belongs to this subject alone

Before any styling, write eight to twelve things that belong to this subject and
to no competitor: what its name means, its objects and materials, its numbers, its
limits, its hours and rituals, its papers (a ticket, a label, a chart), its place and
light, the words its people use. Good choices come from this list. The
category gives only what everybody has.

Then list the **material that exists**: pictures, screenshots, data, quotes. A
plan that needs a photograph nobody has ends in a grey box.

## The idea in one sentence

> On this page, **something that belongs to the subject** becomes **the device the
> layout uses**.

A timetable site sets its first screen as a departure board. A bakery orders its page
by the hours of the night. The device carries through to the last section, the empty state
and the page that was not found. An idea that lives on the first screen only is a
cover.

**Test:** put the nearest competitor into the sentence. If it still holds, the idea
belongs to the category. "Clean and modern" is not an idea.

Spend the courage in one place. One remembered thing with calm around it beats five
loud ones. Places that reward it beyond the first screen: the moment of the main action,
the first success, waiting, an empty list.

## The plan before the code

Eight lines, in the brief (`templates/design/design-brief.md`) or as the first
version of the `DESIGN.md`:

1. **Palette:** four to six roles with values, and how much of the surface each has.
2. **Type:** one or two families with their jobs, the ratio of the scale.
3. **Layout:** one sentence and a sketch in characters of the first screen.
4. **Shape and depth:** the corners per level, and steps of tone or shadows.
5. **Motion:** still, calm, brisk or lively, and the one moment that is staged.
6. **Controls and icons:** what buttons, fields and selection have in common; the icon
   set and its stroke.
7. **Given up:** the usual moves this direction leaves out.
8. **How far:** variety of the layout, motion and density, each low, middle or high.
   For work: low, low, high. For persuasion mostly the reverse.

## Words that decide nothing

A word that changes nothing visible is no reason. Turn it into decisions:

| Word | Decide instead |
| --- | --- |
| premium | few hues, contrast between large and small type, wide spacing, how things are separated |
| clean, simple | what is removed and why, the step of density |
| bold | the size of the largest type, how much of the screen the picture has |
| restrained | how much of the surface the accent may have, how far things move |
| playful | corners, illustration, how far a movement overshoots |
| smooth | which change is shown, from where to where, how long |
| professional | which product of this trade its people respect, and what it does |

Asked for one of these, state your reading in one line and go on. Ask only when
the answer would change the whole direction.

## A theme from a brand

1. **Keep** what people recognise: the hues, the logo, the character of the type, the
   voice, the kind of pictures.
2. **Repair** what is only old: contrast, sizes, spacing, too many families,
   centred long text. Say what was changed and why.
3. **Take colours from evidence.** The main colour is the one in the logo, the header
   and the declared CSS. The colour that covers most of a screenshot is often a photograph.
4. **For contrast keep the hue and move the lightness.** Check every pair:
   `scripts/css/contrast-check.ts`.
5. **Each value names its source:** a file, an address, "described" or "invented".
6. **Two questions at the end:** would its people recognise it, and would nobody
   mistake it for the untouched component library?

The site of somebody else is evidence of what works, not a template. Take the
principle; never its logo, letters, pictures or texts.

## Testing the plan

1. **Mirror:** would the neighbouring request in the same trade lead to this very
   plan? Then change one decision and say which.
2. **Grey blocks:** the sketch without colour and type still shows what leads and
   where the main action is. If not, colour will not save it. Two directions with the same
   blocks are one direction.
3. **Defaults:** go through [defaults.md](defaults.md).
4. **Material:** each planned picture, number and quote exists.
5. **Light or dark** follows from who uses it where and when, not from the category.
