# Screens people work in

Read this for a dashboard, a table, settings, an inbox or an editor. Quiet is
where such a screen begins, not its aim: it should show more of the work than a template
does. States of data (loading, empty, partial, failed) are
`references/react/screen-states.md`. This file is judgement.

## Contents

- The jobs first
- What separates a real screen from a generated one
- Substance
- Density and tables
- Charts
- Controls
- Checking it

## The jobs first

One line per job before the first screen: **the job in the user's words, the screen, the
one question it answers, the main action.** A screen without a line is merged or dropped.

If the product replaces a tool that people know, the order of that tool is the default. Each
departure needs a reason, because each costs them a habit.

How the system stores something is no information for the user. "12 orders wait for you",
not "12 records with status PENDING".

## What separates a real screen from a generated one

1. **Colour is on the data, the state and the one action,** not on the frame.
2. **A figure is type, not a tile:** the number, its label, the comparison in words. No icon in
   a circle, no tiny chart as ornament.
3. **Surfaces lie flat.** One step of tone or a line. Shadows for what floats or is moved.
4. **No entrance.** The title has 20 to 24 px and the content starts high.
5. **The navigation steps back.** The current place has a neutral tint.
6. **A table is alignment:** no stripes and no coloured header by default.
7. **Good or bad, not up or down:** more errors are not green because the number rose.

## Substance

1. **The first screen is complete.** At 1440 by 900 every block the job needs shows its title
   and its first rows, and the most frequent action is one click away.
2. **The product has a face:** its name, its mark and one element that only it has, made
   from its own objects.
3. **The words of the trade:** "Waiting for the customer", "Due on the 28th". Not "Items",
   "Records", "Status".
4. **Offer what works.** A feature that does not exist yet says so, or is not there.
5. **Say what the view covers.** "Nothing late in this team" is true where "Nothing late" is
   not.

## Density and tables

1. **Rows of at least 32, 40 or 48 px,** chosen per table by how it is read, and written down.
   It is a minimum (`min-block-size` or padding): a row grows with a wrapped value or larger text.
2. **Numbers at the end, texts at the start, headers like their column** (`text-align: end` and
   `start`: right and left in English).
3. **The column people search by comes first** and stays while the table scrolls sideways.
4. **Actions of a row** are visible or in a menu with a name. What appears only under the pointer
   does not exist on a phone.
5. **A date is written as people say it:** "yesterday 16:12", and the full date where it
   decides something.

## Charts

1. **First the question, then the form.** Change over time: a line. Comparison: bars from zero.
   Shares: one bar in parts, seldom a pie. One number: the number.
2. **The title says the finding,** not the axis.
3. **Names next to the lines** instead of a legend, few and faint grid lines, no gradient
   under the line.
4. **Two series differ in lightness too,** not only in hue, and the colours of state are not
   used for series.
5. **A table with the same data** is reachable: for people who do not see the chart, and for
   those who need the number.

## Controls

1. **One main button in a group.** Cancel is a quiet one, not loose text.
2. **A setting that acts at once is a switch.** One that waits for "Save" is a checkbox.
3. **Options that need explaining are a list,** not a row of buttons.
4. **Dangerous actions stand apart** and say what they do: "Delete 3 invoices".
5. **A dialog is for an interruption.** What can happen in place happens in place.

## Checking it

1. Look at a good day and at a bad day, in both themes, wide and on a phone.
2. Ask somebody who knows only the job what the screen is for and what to press next. A
   fresh agent that gets only the page can do this too. Repair what they could not say, not by
   an explanation but at its place.
