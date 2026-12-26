# Words, sample data, pictures and icons

Read this when a page needs its texts, example content, photographs or icons. It is
judgement, except for the rules on accessibility it links.

## Contents

- Words
- Honesty
- Sample data
- Pictures
- Icons

## Words

1. **The real words come before the code of the layout** on a page that persuades or explains.
   A layout around filler text breaks when the real one comes. The order: the claims, the
   skeleton, the words.
2. **From the user's side:** "notifications", not "webhook configuration".
3. **A button says what happens:** "Save changes", "Book a table". The same action has the
   same name to the end: "Publish", then "Published".
4. **A headline of about five words says something only this product can say.** If it is a
   picture of speech, the sentence below says plainly what the thing is.
5. **An error says what happened and what to do now.** No apology and no "Something went
   wrong" when more is known. The rest: `references/react/screen-states.md`.
6. **Sentence case, active verbs, no exclamation marks.**
7. **Other languages are longer.** Leave a third of room for labels; never a fixed width.
8. **The texts of the owner are not yours.** Facts, prices and promises stay as they are.
   Suggest a change, do not make it silently.

## Honesty

1. **No invented proof:** customers, quotes, reviews, numbers, logos, awards. Not as a
   placeholder either: placeholders get published.
2. **Without proof the page says what it can say,** and the section is left out.
3. **An unfinished feature is not shown as working.**
4. **List in the report** what is sample and must be replaced before the launch.

## Sample data

1. **Uneven, like life:** 1,238, not 1,000; +1.83%, not +10%.
2. **Short and long names, one missing picture, one empty field.** The long name finds the
   fault before the customer does.
3. **One invented world for all examples:** the same product, people and files on each page.
4. **Neutral:** no real person, company or brand. Addresses at `example.com`.
5. **Never "Title", "Description", "Item 1".**
6. For tests, texts are generated: `templates/css/text-stress.ts`.

## Pictures

What shows the thing itself is strongest. In this order:

1. The project's own photographs and recordings.
2. Screenshots of the real product, in a state that says something.
3. A part of the real interface, built from the product's components with good sample data.
4. Pictures with a licence for this use, credited where it asks for that.
5. Type and colour alone. This is better than a picture that means nothing.

Never: a drawn window with grey bars, a picture linked from another site, a stretched photo, a
generated picture presented as the client's room, dish or team.

Then:

1. **One light and one treatment** on a page; few aspect ratios.
2. **Text on a photograph** gets a scrim and is checked over the brightest and the darkest
   place under it.
3. **A phone gets its own crop** (`<picture>`, or `object-position`). A wide scene made small
   shows nothing.
4. **Keep the room free:** `width` and `height`, or `aspect-ratio`. Not lazy above the fold.
   See `references/react/loading-speed.md`.
5. **`alt` says what the picture tells the reader here;** empty for ornament.

## Icons

1. **One set, one stroke, a few sizes.** Icons of two sets side by side look like a
   ransom note.
2. **The stroke follows the text beside it:** thin next to light type. The size is about that
   of the text, or a quarter more.
3. **An icon supports a word.** Alone it needs a name and a meaning everybody knows: close,
   search, menu.
4. **No icon only to fill a card.** Fewer is often the answer.
5. **An arrow up and to the right** means "opens elsewhere". Do not put it on a button that
   sends a form.
6. **No letters or emoji as icons:** they look different on every system.
