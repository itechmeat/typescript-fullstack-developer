# Composition: order, size and space

Read this when deciding what stands where and how large: a first screen, the sections
of a page, spacing, cards, the phone. How it is written in CSS is
`references/css/layout.md` and `references/css/responsive.md`. The numbers are starting
points, not limits. All of it is judgement: a reason from the brief or the owner wins.

## Contents

- The frame
- Space
- The first screen
- Sections
- Cards and lines
- The phone
- Looking for faults

## The frame

1. **One width of the content and equal margins** on every page. On very wide screens the
   margins grow, the lines of text do not.
2. **Two or three left edges on a page, used again and again.** Six different ones mean
   that things were placed one by one.
3. **Asymmetry inside the grid, not of the frame.** An empty half looks meant when
   something closes it on the far side, otherwise it looks forgotten.
4. **Large differences or none.** A heading 10% larger than the text looks like a
   mistake. The same holds for spacing and for weights.

## Space

1. **Near means related.** The gap between a label and its field is smaller than the
   gap to the next field, and the gap between sections is clearly larger than any gap
   inside one. Equal gaps everywhere are the most frequent reason why a tidy page is hard
   to read.
2. **A heading belongs to what follows:** more space above it than below.
3. **All gaps come from the scale,** and from the parent (`gap`). Three layers that each
   add some padding make a distance nobody chose.
4. **Density follows the mode:** 96 to 160 px between the sections of a page that
   persuades, 8 to 32 px on a screen for work.
5. **Emptiness is spent, not left over.** One deliberate pause on a page. More than half a
   screen with nothing in it needs a reason.

## The first screen

1. **It answers the first question in large type:** what this is and what to do here. An
   event: what, when, where. A tool: what it does. A person: who and what they do.
2. **Headline, one sentence and the main action are visible at 1280 by 800** without
   scrolling. The sentence stands under the headline and does not wait for an animation.
3. **Claims, then the skeleton, then the final words.** List what is true and has to be said,
   choose the skeleton for it, write the text for that skeleton. Without the choice every
   text falls into heading, sentence and button next to a picture. Others:
   - a picture over the whole width, the words in its quiet part;
   - the product itself as the screen, with a title and an action on it;
   - type as the picture, large enough to touch the edge;
   - one object or one line in open space;
   - a heading over the full width, the content directly below;
   - several pieces at once, as a collage or an index.
4. **A screen for work opens on the work.** Title, state and filters share one low bar; the
   first rows are visible. No slogan and no paragraph that explains the page.

## Sections

1. **One claim per section, with its proof.** Write the page as a list of claims first. A
   section without a claim is deleted, not filled.
2. **Neighbours are built differently.** Name each layout in a word: split, list, full
   width, statement, index, table.
3. **Fullness comes from size and pictures,** not from more words.
4. **Two sections led by a photograph** do not follow each other on a page that persuades. A
   gallery is made of them.

## Cards and lines

1. **Count the boxes on a screen.** Panels, tiles and frames together read as clutter. A
   row of figures separated by space does the work of five cards.
2. **One visible edge: a line or a shadow.** Shadows are for what floats or is moved. What has
   a shadow keeps a border all the same, a faint or `transparent` one: forced colours remove
   shadows (`references/css/surfaces.md`).
3. **No card in a card.** Inside, use space or one step of tone.
4. **A line separates two things.** No line where space already does it, and no line
   under a box.
5. **One corner language.** The outer radius is the inner one plus the space between them,
   or the corners look wrong without anybody seeing why (`references/css/surfaces.md`).

## The phone

1. **It is a layout of its own:** its own crop, order and line breaks. The wide one squeezed
   together is long and has no centre.
2. **The main action stays in reach.**
3. **The long column gives way, the state does not:** a status stays on one line, an address
   wraps.
4. **Four figures become one strip or a list,** not a grid of huge numbers.
5. **Check at 320 and 390 px.** `templates/css/text-stress.browser.test.tsx` tries long and
   foreign texts by itself.

## Looking for faults

| It looks | Usually | Try |
| --- | --- | --- |
| crowded | equal gaps, too many boxes | larger gaps between groups, frames away |
| empty | everything small, one half unused | a larger lead element, a picture to the edge |
| restless | many left edges, many sizes | two edges, five sizes |
| flat | one weight, one size, one tone | one jump of size, one step of tone |
| unfinished | misaligned by a few pixels, orphaned words | the grid, `text-wrap: balance` |
| cheap | many effects at once | one effect, on the one thing that matters |
