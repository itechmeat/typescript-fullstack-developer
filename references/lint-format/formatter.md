# Formatter: Oxfmt options, ignores, modes, sorting, languages, editors

Read this when setting up or changing the formatter, when `format:check`
fails, or when setting up an editor. Checked against Oxfmt 0.84.0.

## Contents

- Options: keep the defaults
- Check mode and write mode
- What it formats besides TypeScript
- Ignore files and patterns
- Import sorting
- package.json sorting
- Inline ignore comments
- Editor integration
- Mistakes agents make with the formatter

## Options: keep the defaults

| Option | Default | Note |
| --- | --- | --- |
| `printWidth` | `100` | Prettier uses 80 |
| `tabWidth` | `2` | |
| `useTabs` | `false` | |
| `semi` | `true` | |
| `singleQuote` | `false` | |
| `trailingComma` | `"all"` | |
| `endOfLine` | `"lf"` | `"auto"` does not exist |
| `insertFinalNewline` | `true` | |
| `embeddedLanguageFormatting` | `"auto"` | Formats CSS, GraphQL and HTML inside tagged templates and code blocks in Markdown |
| `sortPackageJson` | on | See below |
| `sortImports` | off | This topic turns it on |

The `.oxfmtrc.json` of this topic sets only `$schema`, `sortImports` and
`ignorePatterns`. Every other option stays at its default. Reasons:

1. A style option settles a debate that costs more than any of its
   answers. The defaults are what most TypeScript code in the ecosystem
   already looks like.
2. An option that is not set cannot drift between the configuration and
   an `.editorconfig` (see [setup.md](setup.md) for how `.editorconfig`
   fills unset options).

Options are set in the configuration file only. Oxfmt has no style flags:
`oxfmt --no-semi` exits 1 with `--no-semi is not expected in this
context`.

`overrides` set options per glob (`files`, `excludeFiles`, `options`).
`associations` format matching files as a named language, for example an
SVG as HTML.

## Check mode and write mode

| Command | Writes | Exit |
| --- | --- | --- |
| `oxfmt` | every supported file under the current folder | 0 |
| `oxfmt <paths>` | the named files and folders | 0 |
| `oxfmt --check` | nothing, prints the files that differ | 1 when a file differs |
| `oxfmt --list-different` | nothing, prints only the paths | 1 when a file differs |

1. **A gate runs `--check`.** A gate that writes hides the difference and
   passes.
2. **An agent runs write mode on the files of its change only.** Bare
   `oxfmt` rewrites every file under the folder, including files of other
   work in progress. See [discipline.md](discipline.md).
3. **Quote globs**: `oxfmt "src/**/*.ts"`. An unquoted glob is expanded
   by the shell, differently in each shell.
4. A path with a `!` prefix excludes: `oxfmt "!**/fixtures/**"`.
5. Exit 2 means that no file matched or that a file does not parse; read
   the output. A hook passes
   `--no-error-on-unmatched-pattern` because the staged files may all be
   of a kind the formatter does not handle.

## What it formats besides TypeScript

Natively: JavaScript, JSX, TypeScript, TSX, JSON, JSONC, JSON5, CSS, SCSS,
Less, GraphQL, TOML, YAML, Markdown, HTML, Vue, Angular templates, Astro,
Svelte. Through a Prettier bundled in the npm package: MDX, Handlebars,
MJML.

Svelte is native since 0.84.0: a `.svelte` file is formatted without the
`svelte` package and without an option, and `"svelte": false` does not
turn it off. Before 0.84.0 it went through the bundled Prettier and
needed both.

Seen in 0.84.0 on a fresh folder: Markdown lists `*` became `-`, tables
were aligned, TypeScript in a fenced block was formatted, YAML
indentation was normalised, CSS was expanded, TOML got spaces around `=`,
and a GraphQL query in a `gql` template was laid out. The lock file was
left alone.

So `bun run format` changes documentation and configuration files too. That
is intended: they get the same review-free formatting as code. A folder of
text that must stay as written goes into `ignorePatterns`.

Lock files (`bun.lock`, `package-lock.json` and others), `.git`, `.svn`,
`.jj` and `node_modules` are always skipped.

## Ignore files and patterns

| Mechanism | Scope | Note |
| --- | --- | --- |
| `ignorePatterns` in `.oxfmtrc.json` | Files governed by that configuration file | The default place |
| `.gitignore`, `.git/info/exclude` | Directory traversal | A file named explicitly is still formatted |
| `.prettierignore`, `--ignore-path` | Global | Kept for migration only |
| A `!path` argument | Global | For one run |

1. Put ignores in `ignorePatterns`. The editor reads the configuration
   file. Patterns use the syntax of `.gitignore`, rooted at the folder of
   the configuration file. A pattern with `..` is a configuration error.
2. A file matched by `ignorePatterns` or `.prettierignore` is not
   formatted even when named on the command line.
3. `--no-ignore` takes the kinds `vcs`, `cli`, `config`, `all`. Lock files
   and `node_modules` stay skipped.

## Import sorting

The template turns it on with the default groups:

```json
{ "sortImports": true }
```

Default order (0.84.0): built-in modules, external packages, internal
aliases (`~/`, `@/`, `#`), parent, sibling and index files, style imports,
the rest. A blank line separates the groups. Type imports are sorted with
their group.

Why on: import order is the most common source of merge conflicts and of
review comments that carry no meaning. A sorted block has one correct
form.

Sharp edge, checked in 0.84.0: **a side-effect import keeps its line, and
the other imports are sorted around it.** In

```ts
import { z } from "./z.ts";
import "./setup.ts";
import { a } from "./a.ts";
```

`./z.ts` can end up after `./setup.ts`, so the order in which the two
modules run changes. Rule: an import whose effect others depend on goes
first in the block, or into its own module that is imported first. Side
effects are not sorted among themselves (`sortSideEffects` is `false` by
default), so their relative order is kept.

Other options: `groups`, `customGroups`, `internalPattern` (for path
aliases, because the sorter does not read `tsconfig.json`), `ignoreCase`
(default `true`), `newlinesBetween` (default `true`),
`partitionByNewline` and `partitionByComment` (default `false`).
`partitionByNewline: true` cannot be combined with `newlinesBetween:
true`; the configuration fails to parse.

The linter has its own ordering rule, `eslint/sort-imports` (category
`style`, off by default). Leave it off: two tools that order imports
disagree.

## package.json sorting

On by default. Oxfmt orders the keys of `package.json` in a fixed order
(for example `type` before `module`). `bun add` keeps that order in Bun
1.5.0, but appends a missing `dependencies` block at the end, behind
`devDependencies`, which fails `format:check`: format `package.json` then. Leave the sorting on.
`{ "sortPackageJson": { "sortScripts": true } }` also sorts the scripts
alphabetically; leave that off, because the scripts are read in the
order a person wrote them.

## Inline ignore comments

`// oxfmt-ignore` skips the next statement in JavaScript and TypeScript;
other languages have their own comment forms, and `prettier-ignore` is
accepted. This topic does not use them (see
[discipline.md](discipline.md)). A block that must keep its layout, such
as a hand-aligned table of constants, moves into its own file that is
listed in `ignorePatterns` with a reason.

## Editor integration

The editor runs `oxfmt --lsp` and `oxlint --lsp` from the project's
`node_modules`, so the project versions are used. Install the packages
first.

VS Code and editors built on it use the extension `oxc.oxc-vscode`. Copy
`templates/lint-format/vscode-settings.json` to `.vscode/settings.json`:

1. `editor.defaultFormatter` set to `oxc.oxc-vscode` and
   `editor.formatOnSave` set to `true`.
2. `editor.codeActionsOnSave` with `"source.fixAll.oxc": "always"` to
   apply safe lint fixes on save.
3. Recommend the extension in `.vscode/extensions.json`:
   `{ "recommendations": ["oxc.oxc-vscode"] }`.

Type-aware findings appear in the editor when the root configuration has
`options.typeAware: true`. The editor setting `oxc.typeAware` overrides
it when set; leave it unset. Zed, JetBrains IDEs and Neovim have their
own Oxc integrations that call the same language servers.

## Mistakes agents make with the formatter

1. Formatting by hand, then running the formatter, then reverting its
   changes. The formatter's output is the answer.
2. Running Prettier, or a second formatter, on files Oxfmt owns.
3. "Fixing" a difference from Prettier. Oxfmt departs from Prettier on
   purpose where Prettier changes meaning or is inconsistent; the list is
   in the Oxfmt documentation under "Beyond Prettier".
4. Passing style options as flags, or editing `.prettierrc`. Oxfmt reads
   neither.
5. Running bare `oxfmt` in a shared working tree.
