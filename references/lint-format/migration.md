# Migration from ESLint, Prettier and Biome

Read this when a project moves its linting or formatting to Oxlint and
Oxfmt. Checked against Oxlint 1.100.0, `@oxlint/migrate` 1.100.0, Oxfmt
0.85.0, ESLint 10.17.0 and Biome 2.6.11 configurations.

## Contents

- The shape of every migration
- From ESLint
- From Prettier
- From Biome
- After the migration

## The shape of every migration

1. **One change for the tools, one change for the reformatting.** The
   first change adds the new tools, their configuration and the scripts,
   and removes the old ones. The second change only runs the formatter
   over the repository. Then the reformatting commit can be listed in
   `.git-blame-ignore-revs` and reviewed as "no change of meaning".
2. **Do it when no other work is open in the repository.** A repository
   reformatted under open branches gives every branch conflicts.
3. **Replace, do not run both.** Running ESLint next to Oxlint for the
   rules Oxlint lacks is possible (with `eslint-plugin-oxlint` turning the
   overlap off in ESLint), but it keeps two configurations that drift.
   Use it only when a rule the project relies on has no equivalent and
   no JavaScript plugin can load it.
4. **The gate is green before and after.** Run the old gate, migrate, run
   the new gate. New findings are fixed or adopted by the procedure in
   [discipline.md](discipline.md), never set to `warn`.

## From ESLint

The tool reads an ESLint flat configuration (`eslint.config.js`,
`.mjs`, `.ts`) and writes `.oxlintrc.json`. Run it without installing it:

```bash
bunx @oxlint/migrate@1.100.0 eslint.config.js --type-aware --details
```

1. **ESLint and its plugins must still be installed**: the tool loads the
   flat configuration, which imports them. Uninstall ESLint after the
   migration.
2. **`--type-aware`** carries over the type-aware rules of
   typescript-eslint and sets `options.typeAware`. Install a backend (see
   [type-aware.md](type-aware.md)).
3. **`--details`** lists the rules that could not be migrated. Read the
   list: each is either covered by another Oxlint rule, loaded through a
   JavaScript plugin, or dropped with a reason in the change description.
4. **`--js-plugins`** is on by default and moves unsupported ESLint
   plugins into `jsPlugins`. Pass `--js-plugins=false` to see what is
   missing without them.
5. **Local ESLint plugins** of the repository are not migrated. Add them
   to `jsPlugins` by path, or drop them.
6. **Legacy configurations** (`.eslintrc.*`, ESLint 8) are not read.
   Convert them to a flat configuration with `@eslint/migrate-config`
   first, per the Oxlint documentation.
7. **`--replace-eslint-comments` is a separate run.** In `@oxlint/migrate`
   1.100.0 a run with this flag rewrote `eslint-disable` comments into
   `oxlint-disable` comments and wrote no configuration. This topic removes such comments
   instead (see [discipline.md](discipline.md)); do not convert them.

Sharp edge: the generated file had `"categories": {"correctness":
"off"}`. The tool copies the ESLint rules and turns Oxlint's own
defaults off, so every `correctness` rule that the ESLint configuration
did not list stops running. After migrating, set:

```json
{ "categories": { "correctness": "error", "suspicious": "error" } }
```

then compare with `templates/lint-format/oxlintrc.app.json` and add its
`options` (`denyWarnings`, `reportUnusedDisableDirectives`). The
generated file also holds a long `overrides` block for `**/*.ts` that
turns core rules off for TypeScript files, copied from typescript-eslint's
recommended set. Keep it: typescript-eslint turns those core rules off
for TypeScript files because the compiler checks the same things.

Then:

1. Run `bun run lint:check` and fix or adopt the new findings.
2. Remove `eslint`, its plugins except those that `jsPlugins` names,
   `eslint.config.*`, `.eslintignore`
   (move its patterns into `ignorePatterns`) and ESLint editor settings.
3. Set `options.respectEslintDisableDirectives: false` so the old
   `eslint-disable` comments stop working. The unused-directive check then
   skips them; the suppression scan without `--base` lists them.

## From Prettier

```bash
bun add -d --exact oxfmt@0.85.0
bunx oxfmt --migrate prettier
```

What it did in 0.85.0:

1. Read `.prettierrc.json` (also supported, per the documentation: the
   `prettier` key of `package.json`, `.prettierrc` in JSON, and JavaScript
   or TypeScript configurations, whose values are evaluated once). YAML,
   JSON5 and TOML Prettier configurations are not read; convert them to
   JSON first.
2. Wrote `.oxfmtrc.json` with the same options, and `printWidth: 80` when
   neither Prettier's file nor an `.editorconfig` set a width, so the
   output stays at Prettier's width. With `max_line_length` in
   `.editorconfig` it left `printWidth` unset, so Oxfmt takes the width
   from `.editorconfig`. Before 0.84.0 it wrote `printWidth: 80` over
   it.
3. Wrote `sortPackageJson: false`, because Prettier does not sort
   `package.json`.
4. Moved `overrides` across, and turned `overrides[].options.parser` into
   `associations`.
5. Moved the patterns of `.prettierignore` into `ignorePatterns`.
6. Skipped unsupported plugins with a warning, for example an
   import-organizing plugin. Use `sortImports` instead.

For an existing codebase keep the migrated options: the goal of the
migration is the same output with a new tool. Moving to Oxfmt's defaults
is a separate decision and a separate reformatting change.

Then:

1. Replace `prettier --write .` with `oxfmt` and `prettier --check .` with
   `oxfmt --check` in scripts, hooks and CI.
2. Remove `prettier`, its plugins, `.prettierrc*`, `.prettierignore` and
   `eslint-plugin-prettier`. Keep `eslint-config-prettier` only while
   ESLint still runs.
3. Run `bunx oxfmt` in its own change. The differences from Prettier that
   remain are listed by the Oxfmt documentation under "Beyond Prettier"
   and are intended; do not revert them.
4. A nested Prettier configuration is not searched. Run the migration in
   each folder that has one.

## From Biome

Formatter:

```bash
bunx oxfmt --migrate biome
```

In 0.85.0 it read `biome.json` and wrote `.oxfmtrc.json` with the
formatter options mapped (`indentWidth` to `tabWidth`, `lineWidth` to
`printWidth`, `quoteStyle` to `singleQuote`, `semicolons: "asNeeded"` to
`semi: false`, `trailingCommas` to `trailingComma`) and the negated
entries of `files.includes` as `ignorePatterns`, except those with `!!`,
which it dropped without a message: add them by hand. It did not carry over
Biome's import organizing: add `"sortImports": true` by hand.

Linter: there is no automatic migration from Biome's linter in Oxlint
1.100.0; `@oxlint/migrate` reads ESLint configurations only. Do it by
hand:

1. Start from `templates/lint-format/oxlintrc.app.json`.
2. For each Biome rule the project configured away from its default, find
   the Oxlint rule with the same intent in `bunx oxlint --rules` (most
   Biome rules port an ESLint, typescript-eslint or unicorn rule) and set
   it the same way, with the reason if it is `off`.
3. Remove `// biome-ignore` comments by fixing the code or by moving the
   exception into the configuration.
4. Remove `@biomejs/biome`, `biome.json` and the Biome editor settings.

## After the migration

```
- [ ] bun <skill>/scripts/lint-format/lint-setup-audit.ts exits 0
- [ ] bun run verify exits 0
- [ ] bun <skill>/scripts/lint-format/suppression-scan.ts lists no directive, or each listed one has a task to remove it
- [ ] The reformatting is its own commit, listed in .git-blame-ignore-revs
- [ ] The project's instruction files (AGENTS.md and the like) name the new scripts
```
