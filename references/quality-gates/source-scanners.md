# Checks that read source code as text

Read this when a check has to find a pattern in source files and no lint
rule or compiler option can express it.

## Contents

- First try not to write one
- Comments and strings come first
- Every shape the pattern can take
- False positives and false negatives
- Reporting
- Testing a scanner
- When to use a real parser

## First try not to write one

A scanner is the most fragile kind of check. Before writing one:

1. Can the compiler refuse it? A type or a compiler option covers every
   file for free.
2. Does the linter have the rule, or a configurable one such as a list of
   restricted imports or restricted syntax? Use it.
3. Is the pattern about the structure of imports? Use
   `scripts/quality-gates/layer-check.ts`.
4. Is it about escapes from the type checker? Use
   `scripts/typescript/escape-hatch-scan.ts`.

Write a scanner only for what is left, and keep it small.

## Comments and strings come first

Source text contains the pattern in places where it is not code: a
comment that mentions it, a string that holds it, a template literal that
generates it. A regular expression run over the raw file reports all of
those, or worse, misreads the file from there on.

Blank out what is not code before matching, with a scanner that walks the
text once and knows these boundaries:

- line comments and block comments;
- strings in single and double quotes, with escapes;
- template literals, including the code inside `${ }`, which is code
  again and may itself contain strings and templates;
- regular expression literals. A slash starts one or is a division. The
  token before it tells which, except after `)`: `if (x) /re/` against
  `(x) / y` depends on what the bracket belongs to;
- in `.tsx` and `.jsx`, the text between tags: a quote, a backtick or `//`
  is text there, and the slash of `</p>` starts no regular expression.

Order matters: a string must be recognised before a comment marker inside
it is. A glob such as `"src/*.ts"` contains `/*`, and a scanner that
looks for comments first deletes the rest of the file up to the next
`*/`.

Replace the blanked parts by spaces and keep the line breaks, so that
offsets and line numbers of the remaining code stay true.

Start from the function `blank` of `scripts/quality-gates/layer-check.ts`,
which knows all of these, instead of writing the boundaries from memory.

## Every shape the pattern can take

A rule about imports is not only `import x from "y"`. The same edge can
be written as:

- a side-effect import, `import "y"`;
- a dynamic import, `import("y")`, also with a template literal or a second
  argument: ``import(`y`)``, `import("y", { with: { type: "json" } })`;
- a re-export, `export { a } from "y"` and `export * from "y"`;
- a type import and a type re-export;
- a renamed binding on either side of `as`;
- `require("y")` where the project still has it.

List the shapes of the rule at hand before writing the first expression,
and give each one its own test. A scanner that covers the common shape
only is a rule with a documented way around it.

What cannot be covered is said out loud: an import whose path is computed
at run time cannot be resolved by reading text. The scanner reports that
it does not check such lines, in its help text, so nobody assumes it
does.

## False positives and false negatives

A scanner is wrong sometimes. Decide in which direction, on purpose.

- For a gate, prefer the loud error: report a suspicious line that turns
  out to be fine, over passing a violation in silence. A false positive
  costs one look; a false negative costs the rule.
- Write that decision into the header of the scanner and pin it with a
  test, so that a later "fix" of the false positive does not turn it into
  a false negative as a side effect.
- Give the author a way out that is visible in review: an entry in the
  exception list of the check, with a reason. Not a marker comment in the
  code that nobody reads.
- A scanner that produces many false positives is switched off by its
  users one way or another. When that starts, the rule needs a better
  home: a lint rule or a type.

## Reporting

- File and line for every finding, with the line as written.
- One finding per occurrence, in a stable order, so two runs can be
  compared.
- The count of files scanned in the summary. Zero files is a failure.

## Testing a scanner

Test with small source texts held in the test file, one per case:

1. each shape of the pattern is found;
2. the pattern inside a line comment, a block comment, a string and a
   template literal is not found;
3. the pattern inside `${ }` of a template literal is found, because that
   is code;
4. a regular expression that contains a quote or a comment marker does
   not derail what follows;
5. a division is not taken for a regular expression;
6. the line numbers are right after a multi-line comment and a multi-line
   template.

Then run it over the real repository and read every finding once. A
scanner that was only ever run on its own fixtures has not met real code.

## When to use a real parser

When the rule depends on the meaning of the code (which binding a name
refers to, the type of an expression, the scope of a declaration), text is
not enough. Then the rule belongs in a linter with type information, or
in a program that uses the compiler's own interface.

Check first that the interface exists for the installed version. Tools
built on the JavaScript interface of the TypeScript compiler need a
release that supports TypeScript 7, because that interface changed with
the new compiler.
