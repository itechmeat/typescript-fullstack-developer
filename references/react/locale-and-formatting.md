# Numbers, dates and words for people

Read this when a page shows a number, a price, a date, a list or a count, when
names are sorted, or when somebody types a number. Checked in Chromium 161
with the locale `de-DE` and the time zone of New York.

## Contents

- The default
- Dates
- Numbers and money
- Words
- Typing numbers
- Mistakes agents make

## The default

`Intl` is in every browser and knows the rules. Write no format by hand and
add no library for one.

```ts
// One place decides. An empty text would throw a RangeError.
const LOCALE = document.documentElement.lang || undefined;
export const formatDate = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium" }).format;
export const formatPrice = new Intl.NumberFormat(LOCALE, { style: "currency", currency: "EUR" }).format;
```

1. **Make the formatter once.** 2,000 dates with a new formatter each took 87
   ms, with one formatter 2 ms (run). `toLocaleString()` in a long list is the
   slow form.
2. **The language of the page decides**, not the browser: English text with
   German dates reads as a mistake. `lang` on `<html>` is true.
3. A test names the locale and the time zone, or it fails on another machine.

## Dates

1. **A day is not a moment.** `new Date("2026-03-01")` is midnight in UTC, and
   New York showed 28 February (run). A birthday or a due date stays a text
   `2026-03-01` in the API; format it with `timeZone: "UTC"`, or use
   `Temporal.PlainDate`.
2. A moment is stored in UTC and shown in the zone of the reader. Where the
   place matters (a flight, a meeting), store the zone and show its name.
3. `Temporal` is Baseline newly available since 2026-12-14. Load a polyfill
   for older browsers, or keep to the text form.
4. `formatRange` writes "Mar 1 - 5, 2026" without repeating the month;
   `Intl.RelativeTimeFormat` with `numeric: "auto"` says "yesterday". Put the
   exact time into `<time dateTime>`.

## Numbers and money

1. Money is a whole number of the smallest unit in the API. The number of
   digits comes from the currency: yen has none (`¥1,235`).
2. Numbers in a column: `font-variant-numeric: tabular-nums`, aligned to the
   end.
3. Large counts: `notation: "compact"`, with the exact value within reach.

## Words

1. **A count needs `Intl.PluralRules`.** English has 2 forms, Russian 4,
   Arabic 6 (run). `count === 1 ? "file" : "files"` works in English only.
2. A list: `Intl.ListFormat`. Sorting names: `Intl.Collator`. `sort()` put
   `ä` after `z`, and with `numeric: true` `a2` comes before `a10` (run).
3. One visible sign can be five in a string: a family emoji had
   `[...text].length` 5 (run). Cut and count for people with `Intl.Segmenter`.
4. Names, codes and brands get `translate="no"`.

## Typing numbers

1. **`type="number"` is for amounts that go up and down.** A code or a
   card number has digits only: `type="text"` with `inputMode="numeric"`. A
   phone number has a plus sign and a postcode has letters in many countries;
   their attributes are in `references/css/touch-and-scroll.md`.
2. **What the browser cannot read, it hides:** after typing `12abc-` the value
   was `""` and `validity.badInput` was true (run). Without looking at
   `badInput` the form says "required" to somebody who typed something.
3. It accepts `1e3` as 1000 (run). The schema has `min`, `max` and `int`.
4. **The mouse wheel changes a focused field:** 5 became 6 while scrolling
   (run). For money use a text field and parse it.

## Mistakes agents make

1. `date.toISOString().slice(0, 10)` for the day of today. It is the day in
   UTC.
2. `price.toFixed(2) + " €"`.
3. Parsing the text that a formatter made. Keep the number.
