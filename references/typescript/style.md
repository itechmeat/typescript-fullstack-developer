# Names, files and comments

Read this when naming something, creating or splitting a file, or writing
a comment. The conventions of an existing project win over this file
wherever they differ.

## Contents

- Names
- Files
- Size
- Constants
- Comments
- Language

## Names

| Thing | Form | Example |
| --- | --- | --- |
| Type, interface, class, component | PascalCase | `InvoiceLine` |
| Function, variable, parameter, property | camelCase | `parseInvoice` |
| Module-level constant, error code constant | UPPER_SNAKE_CASE | `MAX_RETRIES` |
| Type parameter | A short PascalCase word, or `T` when alone | `Item` |
| File | kebab-case, named after its main export | `invoice-line.ts` |
| Boolean | Reads as a statement | `isOpen`, `hasItems`, `canWrite` |

- One word per concept across the whole codebase. When the domain says
  "order", no layer says "purchase" or "cart item" for the same thing.
  Take the words from the specification and from the people who use the
  system.
- A name says what the thing is in the domain, not what type it has:
  `overdueInvoices`, not `invoiceArray` or `data`. `helper`, `util`,
  `manager`, `info`, `item2` say nothing.
- A number with a unit carries the unit in its name: `timeoutMs`,
  `maxSizeBytes`, `ttlSeconds`. Or it has a branded type.
- Functions are verbs, and the verb tells the truth: `get` and `find` do
  not write, `parse` returns the parsed value or a failure, `ensure`
  creates what is missing.
- No abbreviations beyond the ones every reader of the field knows (`id`,
  `url`, `html`). An acronym is one word: `HttpClient`, `userId`.
- No prefix `I` on interfaces and no suffix `Type` on types.

## Files

- A file has one responsibility that can be named without the word "and".
  The name of the file is that responsibility.
- Tests live where the project puts them. Without a convention: next to
  the file, as `invoice-line.test.ts`.
- A file starts with a doc comment above the imports that states the
  responsibility of the module and the main invariant it keeps. Two to
  five lines. It is the first thing a reader and an agent see, and it is
  what makes a wrong edit visible as wrong.
- Order inside a file: imports, types, constants, the exported functions,
  then the private ones they use. A reader meets the interface first.
- One implementation per concept. Before writing a helper, search for the
  existing one. A second `formatDate` is a future inconsistency.

## Size

A file that keeps growing has usually gained a second responsibility.
Around 400 lines is a reason to look for it; around 700 a split is owed.
Meet a limit by moving a responsibility into its own module with a real
interface. Do not meet it by splitting a file at an arbitrary line, by
renaming, or by raising the limit.

A function that does not fit on a screen is read with difficulty. Extract
named steps, or replace a long chain of branches by a table that maps each
case to its handler.

## Constants

- No magic numbers and no magic strings. A literal with a meaning gets a
  name where the meaning is stated once: `const MAX_ATTEMPTS = 5`.
- A value that is tuned (limits, timeouts, sizes) is a named constant at
  the top of its module or in configuration, with the unit and the reason.
- Literals that are their own meaning stay literals: `0`, `1`, an empty
  string, an index in a tuple.

## Comments

A comment says what the code cannot say: why it is this way.

Write a comment for:

- an invariant that the code relies on and does not check;
- a hazard: an order that matters, a call that must not be moved;
- a deliberate oddity, with the reason, so that nobody "fixes" it;
- a workaround for a defect elsewhere, with the version and a link;
- the security reason behind a check.

Do not write:

- what the next line does in other words;
- the history of the change, the name of the task or the conversation
  that led to it. That is what the commit message is for;
- alternatives that were rejected, unless the rejected one is the obvious
  choice and the reason will save the next person from trying it;
- code that is commented out. Delete it; version control has it;
- a `TODO` without a reference to a tracked task.

Doc comments (`/** ... */`) go on exported names when they add something
the signature does not say: units, ranges, what a failure means, an
example. A doc comment that repeats the names of the parameters adds
nothing and goes stale. When touching code, read its comments and correct
the ones that are no longer true: a false comment is worse than none.

## Language

Identifiers, comments, messages of errors and logs are in English, in one
spelling convention for the whole project. Text shown to users comes from
translation files, not from string literals in the code.
