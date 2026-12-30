# Linter configuration: categories, plugins, rules, overrides, ignores

Read this when adding, changing or reading an entry of `.oxlintrc.json`.
Checked against Oxlint 1.100.0.

## Contents

- Defaults without a configuration
- Categories and their severity
- Plugins
- Rules and rule options
- Rules a configuration names but that never run
- Overrides per file kind
- Ignore patterns
- Inspecting the effective configuration

## Defaults without a configuration

With no configuration file, Oxlint 1.100.0 runs 96 rules: the
`correctness` category of the default plugins `eslint`, `typescript`,
`unicorn` and `oxc`, all as warnings. A run with only warnings exits 0.

So a project without `.oxlintrc.json` has a lint step that never fails.
`oxlint --init` writes a starting file with `correctness` as `error`. Use
the templates of this topic instead (see [setup.md](setup.md)).

## Categories and their severity

| Category | Holds | Rules in 1.100.0 | Default of this topic |
| --- | --- | --- | --- |
| `correctness` | Code that is wrong or useless | 272 | `error` |
| `suspicious` | Code that is most likely wrong | 69 | `error` |
| `pedantic` | Strict rules with occasional false positives | 126 | off, chosen rules on |
| `perf` | Code that could run faster | 15 | off |
| `style` | Idiomatic style | 295 | off, the formatter owns layout |
| `restriction` | Bans of language or library features | 101 | off, chosen rules on |
| `nursery` | Rules under development, not covered by semver | 11 | off |

The counts include the rules of every plugin. Count them with
`oxlint --rules -f json` (each entry has `category`, `type_aware` and
`fix`).

1. **Severities are `off`, `warn`, `error`.** `allow` and `deny` are
   accepted as synonyms. Use the three words only.
2. **A rule entry beats its category.** `"categories": {"suspicious":
   "error"}` with `"rules": {"eslint/no-shadow": "off"}` turns that one
   rule off.
3. **`all` exists on the command line only** (`-A all`, `-D all`). It
   covers every category except `nursery` and enables no plugin.
4. **Never turn a whole category off to silence one rule.** Turn the rule
   off with a reason. A category switched off drops every rule in it,
   including the next ones a release adds.
5. **`perf` stays off by default.** On a 2,000-file codebase its findings
   were mostly object spreads inside `map` calls, which is the idiomatic
   immutable form. Turn single `perf` rules on where speed matters.

## Plugins

| Plugin | Default | Turn it on |
| --- | --- | --- |
| `eslint`, `typescript`, `unicorn`, `oxc` | yes | keep, list them |
| `import` | no | yes: `import/no-cycle` needs it |
| `promise` | no | yes in code with promises |
| `node` | no | yes for code that runs on a server or in a script |
| `react`, `react-perf`, `jsx-a11y` | no | yes in React code |
| `jsdoc` | no | for a library that publishes documentation from comments |
| `jest`, `vitest` | no | only for those runners, see below |
| `nextjs`, `vue` | no | only in those frameworks |

1. **`plugins` replaces the default set.** `"plugins": ["import"]` turns
   `typescript`, `unicorn` and `oxc` off. Always list the defaults you
   keep.
2. **The `jest` and `vitest` plugins do not see tests that import from
   `bun:test`.** In 1.100.0 `no-focused-tests`, `no-disabled-tests` and
   `expect-expect` reported a `test.only`, a `test.skip` and a test
   without assertions when the file used global functions, and reported
   nothing when the same file imported them from `bun:test`. Do not count
   on these plugins to catch a committed `test.only` in a Bun project; the
   topic about Bun covers what its test runner does with it.
3. **`import/no-cycle` resolves TypeScript path aliases** from the
   `tsconfig.json` it discovers. A cycle through an alias is found.
4. **JavaScript plugins** (`jsPlugins`) load ESLint plugins that Oxlint
   has no native version of. They are alpha and not covered by semver.
   Use one only when a rule the project needs exists nowhere else, and
   pin its version.

## Rules and rule options

```json
{
  "rules": {
    "typescript/return-await": ["error", "in-try-catch"],
    "eslint/eqeqeq": "error"
  }
}
```

1. **Write the plugin prefix.** `no-console` and `eslint/no-console` are
   the same rule, but the prefix tells the reader which plugin must be on.
2. **Options are the array form** `[severity, options]`. The options of a
   rule are those of the ESLint or typescript-eslint rule it ports, and
   its page on the Oxlint rules reference lists them.
3. **Options cannot be changed in a comment.** Directives only turn rules
   on and off. Options live in the configuration.
4. **CLI flags beat the top-level `rules`, not `overrides`.** `-A`, `-W`,
   `-D` apply from left to right; a rule set in a matching override keeps
   that severity. Use them for an experiment, never in a gate script: the
   editor does not see them.

## Rules a configuration names but that never run

A rule of a plugin that is not in `plugins` is dropped without a word. In
1.100.0, `"rules": {"import/no-cycle": "error"}` without `import` in
`plugins` produced no error, no finding, and no entry in
`oxlint --print-config`. A misspelled rule name of an enabled plugin, on
the other hand, stops the run with `Rule '...' not found`.

So after adding a rule, prove that it runs: write the fault it catches
into a file and see the finding. `scripts/lint-format/lint-setup-audit.ts`
lists rules whose plugin is not enabled.

## Overrides per file kind

```json
{
  "overrides": [
    {
      "files": ["**/*.test.ts", "tests/**"],
      "rules": {
        // Tests define small helpers next to the test that uses them.
        "unicorn/consistent-function-scoping": "off"
      }
    }
  ]
}
```

1. `files` and `excludeFiles` are globs relative to the folder of the
   configuration file. An override can also set `env`, `globals`,
   `plugins` and `jsPlugins`.
2. **An override only narrows where a rule applies. It never turns a rule
   from `error` to `warn`.**
3. **Tests get the same rules as code.** The unsafe-`any` rules and
   `no-floating-promises` find real bugs in tests: an `expect(...).rejects`
   without `await` is an assertion the test never waits for, and the rule
   reports it. Relax a rule
   for tests only with a reason that holds for every test file.
4. **Scripts** (`scripts/**`) differ from code in one usual place: a
   library forbids `console`, a script prints. Turn `eslint/no-console`
   off there with that reason.
5. **Configuration files** (`*.config.ts`) need no override with the
   defaults of this topic. Keep them inside the `include` of a
   `tsconfig.json`: a TypeScript file outside every `include` is still
   linted with type information in 1.100.0, but against a program with no
   tsconfig of its own, so the strict options of the project do not apply
   to it.

## Ignore patterns

Oxlint ignores, without configuration: `.git` folders, minified files
(`.min.`, `-min.`, `_min.` in the name), and what `.gitignore` and
`.git/info/exclude` match during directory traversal. It reads no global
gitignore.

1. **`node_modules` is skipped only because `.gitignore` names it.** In a
   folder without a `.gitignore` (a fresh scaffold, a copy outside Git)
   Oxlint 1.100.0 linted every declaration file in `node_modules`.
   `--no-ignore` and `--no-ignore=vcs` also lint `node_modules`.
2. **Put the other ignores in `ignorePatterns` of `.oxlintrc.json`**, not
   in a `.eslintignore` or on the command line: the editor reads the
   configuration file and nothing else.
3. **Ignore generated code, never written code.** Build output, coverage,
   vendored files and generated clients belong in `ignorePatterns`. A
   folder of hand-written code with many findings is adopted, not
   ignored (see [discipline.md](discipline.md)).
4. **To keep one file of an ignored folder**, ignore the content, not the
   folder: `["build/**/*", "!build/keep.ts"]`.
5. **A file named on the command line is linted even when `.gitignore`
   matches it**; a named folder that `.gitignore` matches is skipped.
6. **Folders of Git worktrees inside the repository** are linted unless
   ignored. Add them to `.gitignore`.
7. `--no-ignore` takes kinds since Oxlint 1.98.0: `vcs`, `cli`,
   `config`, `all`. Before Oxlint 1.98.0 a bare `--no-ignore` meant `cli`
   only; now it means `all`.

## Inspecting the effective configuration

```bash
bunx oxlint --print-config   # the configuration of this folder, overrides listed, not applied
bunx oxlint --rules          # every rule, enabled ones marked
bunx oxlint --debug files    # the files a run would lint, then exit
```

`--print-config` ignores a path behind it: it prints the same for every
file. To see whether a rule runs on a file, write the fault into that file
and lint it.
