<!--
Template: the lint and format section of a project's AGENTS.md (or the
instruction file the project's agents read). Paste it under its own heading.
Replace SUBJECT with the folder this skill is installed in, or with the
paths of the copied scripts.
Reading: references/lint-format/overview.md
-->

## Linting and formatting

1. Oxlint lints and Oxfmt formats. Their settings live in `.oxlintrc.json`
   and `.oxfmtrc.json` only. Do not format by hand and do not run another
   formatter.
2. After changing code, format and fix only the files you changed:
   `bun SUBJECT/scripts/lint-format/format-changed.ts --write`.
   Never run bare `bun run format` or `bun run lint:fix` while other work is
   open in this working tree.
3. Before reporting work as done, run `bun run verify` in full. It must exit 0.
4. Fix findings in the code. Never add `oxlint-disable`, `eslint-disable`,
   `oxfmt-ignore` or `prettier-ignore` comments. Never set a rule to
   `warn`, add an ignore pattern, or skip the Git hook to get a green run.
5. If a rule seems wrong for this code, stop and propose the change of
   `.oxlintrc.json` with its reason and the number of findings. Do not make
   it yourself.
6. Run `bun SUBJECT/scripts/lint-format/suppression-scan.ts --base origin/main`
   before opening a pull request. It must exit 0. Exit 2 with `touches no
   file this scan reads` is fine for a change without code or text files.
