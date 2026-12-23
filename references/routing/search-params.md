# Search params as typed state

Read this when a page has a filter, an order, a page number, a tab, a
selected record or an open modal. Checked against TanStack Router 1.172.1
and Zod 4.6.7. The full pattern is
`templates/routing/src/subject-search.ts`, its test, and
`templates/routing/src/routes/_authenticated/subjects/index.tsx`.

## Contents

- What belongs in the URL
- The schema
- Why the URL may use catch
- How values are written and read
- Defaults out of the address
- Changing one value
- A search field
- Search params shared by several pages
- Mistakes agents make

## What belongs in the URL

| State | Home |
| --- | --- |
| Filter, order, page, tab, open record, open modal | Search params |
| Which record the page is about | A path param |
| Text that is being typed, an open menu, hover | The component |
| A draft of a form | The component, or storage |
| A token, an e-mail address, anything secret | Never the URL: it ends up in logs and in the history |

The test: should a colleague who opens the link see the same? Then it is
in the URL, and it has no copy in `useState`.

## The schema

```ts
export const SubjectSearch = z.object({
  q: z.coerce.string<string>().trim().max(80).default("").catch(""),
  sort: z.enum(["name", "-name"]).default("name").catch("name"),
  page: z.int().positive().default(1).catch(1),
});
```

1. **`.default()` lets a link leave the field out**, and the component
   never sees undefined.
2. **`.catch()` handles a value that is wrong.** With `.default()` alone
   `?page=abc` replaces the whole page by the error component (run).
3. **Numbers need no coercion.** The router has parsed them already.
4. **Free text needs it**, see below. The type argument of
   `z.coerce.string<string>()` matters: without it the input type is
   `unknown`, and a link may pass anything.
5. **Limits belong here**: the length of a text, the largest page size. The
   API still checks its own input.
6. Keep the schema in its own file. The route file exports only `Route`,
   and the schema is tested in Node.

`search: { strict: true }` on the router removes keys that no schema
names. By default they stay in the address and in the object, untyped.

## Why the URL may use catch

The rule for input from a user is a message at the field, not a silent
fallback. The address bar has no field and no place for a message. A
bookmark from last year with `?sort=size` should open the list, not an
error page. A wrong value costs nothing here, because the page only reads.
Do not carry this over to forms, request bodies or stored data.

A search param that names something required (a token in a reset link) is
the exception: leave out `catch` and show an error page that says what to
do.

## How values are written and read

Each value is written as text when it is a plain string, else as JSON:

| Value | In the address (run) |
| --- | --- |
| `page: 2` | `page=2` |
| `q: "ada"` | `q=ada` |
| `q: "2024"` | `q=%222024%22`, in quotes, so that it stays a string |
| `tags: ["a", "b"]` | `tags=%5B%22a%22%2C%22b%22%5D` |

Reading goes the other way, and **a value typed by hand or linked from
outside has no quotes**: `?q=2024` arrives as the number 2024, `?q=true` as
a boolean. A plain `z.string()` refuses it, and with `catch` the filter is
silently empty. Coercion fixes it, but what JSON changed stays changed (run):
`?q=1.0` is read as 1, `1e3` as 1000, and a number of more than 16 digits
loses its last ones. When links from outside carry such text, write your own
`parseSearch`.

Repeated keys are read as a list (`?t=a&t=b`), but written as JSON. When
another system reads the address, or its form is fixed, give the router
your own `parseSearch` and `stringifySearch`, and test that reading undoes
writing.

An object in the URL is legal and hard to read. Use flat keys
(`minPrice`, `maxPrice`), and dates as `YYYY-MM-DD` text.

## Defaults out of the address

```ts
validateSearch: SubjectSearch,
search: { middlewares: [stripSearchParams(SUBJECT_SEARCH_DEFAULTS)] },
```

A schema with defaults fills them in, and the router writes them back:
`/subjects` becomes `/subjects?q=&sort=name&page=1`. `stripSearchParams`
with an object removes each key that equals its default. Write the
defaults once and use them in both places.

## Changing one value

1. Spread the previous values, change one:
   `search={(previous) => ({ ...previous, page: 2 })}`.
2. **A new filter resets the page.** Otherwise page 7 of the old result is
   an empty page of the new one.
3. A change of the search params scrolls to the top (run). Add
   `resetScroll={false}` to a tab, a selection or a modal.
4. Push for what the user would undo with Back (a page, a tab). Replace for
   steps in between.

## A search field

The template submits a form and writes the address once. The field holds
the draft, the URL holds the applied filter, and an Effect copies `q` into
the field when Back changes it.

Do not bind `value={q}` with a `navigate()` per key stroke: a navigation is
a transition, the value comes back late, and letters are lost (run: with a
loader of 30 ms, "hello world" typed at once ended as "d"). For a
filter while typing, keep the text in the component and write the address
after a pause with `replace: true`.

## Search params shared by several pages

1. A child route inherits the validated search of its parents: a layout
   that declares `lang` gives it to every page below, typed (run).
2. Links still drop it. `retainSearchParams(["tenant"])` in the
   `search.middlewares` of the root or layout keeps a param on every link
   below (run).

## Mistakes agents make

1. `useState` for a filter plus an Effect that copies it into the URL.
2. `new URLSearchParams(window.location.search)`: unchecked, and the
   component does not render again.
3. `validateSearch: (search) => search as Filters`: a cast, not a check.
4. A page number as `z.string()`.
5. Reading a value with `search.page ?? 1` in every component instead of a
   default in the schema.
6. An adapter package for Zod 4.
