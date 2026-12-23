# Input near commands, patterns and keys

Read this when input meets a shell command, a regular expression, a key of an
object, or anything that runs text. SQL is in
`references/database/security.md`, markup in [page.md](page.md). Checked on
Bun 1.5.0, Node 26.15.1 and Zod 4.6.7.

## Contents

- Commands
- Regular expressions
- Keys of objects
- Text that runs
- Limits
- Mistakes agents make

## Commands

1. **A library or an API of the runtime before a command.**
2. **`Bun.$` passes a value as one argument.** ``Bun.$`echo ${value}` `` printed
   `; echo HACKED` as text (run).
3. **Two ways around that, both run:** `{ raw: value }` puts text into the
   command, and `sh -c ${value}` hands it to a second shell. Never with a
   value from outside. The same holds for `spawn(..., { shell: true })`.
4. **A value that begins with `-` is an option.** ``Bun.$`git log ${value}` ``
   with `--output=pwned` wrote the file `pwned` (run). Quoting does not help,
   because it is one argument. Put the end of the options before it:
   `--end-of-options` for git, `--` for most programs. Better: parse the value
   with a schema that cannot begin with a dash.
5. Name the program by a constant. A program from input is a remote shell.

## Regular expressions

A pattern with a repetition inside a repetition can need time that doubles
with each character. One request then stops the server for everybody,
because JavaScript has one thread.

| Pattern | Input | Time (run) |
| --- | --- | --- |
| `/^(\w+\s?)*$/` | 30 letters and one other sign | Node 26: 40 s at the first run, 5 s once compiled; Bun 1.5: 0.5 s |
| `/\s+$/` | 40,000 spaces and a letter | Bun 1.5: 0.9 s |

1. **Limit the length before the pattern, in a step of its own:**
   `z.string().max(200).pipe(z.string().regex(PATTERN))`. In
   `z.string().max(5).regex(PATTERN)` the pattern still ran on a text that was
   too long, for 371 ms; with `.pipe()` it did not run.
2. **No nested repetition, and no alternatives that begin alike** inside one.
   `trim()`, `split()` and `URL` replace many patterns.
3. **A pattern never comes from input.** For a search, `RegExp.escape(text)`
   (present in Bun 1.5) or `includes()`.
4. A pattern of a user as a feature runs in a Worker with a limit of time:
   `worker.terminate()` stopped a running pattern after 200 ms (run).

## Keys of objects

1. **A merge written by hand opens the prototype.** `JSON.parse` keeps
   `__proto__` as an own key, and a recursive `target[key] = ...` then wrote
   `admin: true` into **every** object of the process (run).
2. `Object.assign({}, parsed)` changed the prototype of the new object: its
   `admin` was `true` (run). The spread `{ ...parsed }` did not.
3. **A schema at the border ends this:** `z.object()` drops keys it does not
   know, and `z.record()` dropped `__proto__` (run).
4. **An object is not a table for keys from outside.** `table["constructor"]`
   is a function (run). Use a `Map`, or `Object.hasOwn(table, key)` first.
5. **Never write a whole body into a record.** `update({ ...body })` lets the
   caller set `role` and `ownerId`. Name the fields in the schema of the
   request, not in the schema of the table.

## Text that runs

`eval`, `new Function` and `node:vm` are not used. `node:vm` is no wall: Node
itself says so in its documentation. Formulas or rules of users get a parser
for a small language of your own. Oxlint reports `no-eval` and
`no-implied-eval` in the configuration of the topic `lint-format`.

## Limits

Everything a stranger can repeat or enlarge has a limit: length of a text,
number of items, depth, size of a page, number of attempts, mails per hour,
cost of a call to a model. The limit is in the schema, or in the database
where several instances count together.

## Mistakes agents make

1. ``exec(`convert ${file.name} out.png`)``.
2. `new RegExp(query, "i")` for a search field.
3. An `if` that removes `__proto__` and forgets `constructor.prototype`.
