# Accessibility: the order of the work

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic. A small change does not need it.

## Order of the work

```text
- [ ] 1. Markup: native elements and Base UI parts, names, headings
- [ ] 2. Lint: the jsx-a11y rules of templates/react/oxlintrc.react.json
- [ ] 3. Component test: queries by role and name, the keyboard path, focus after each action
- [ ] 4. The same test: checkAccessibility once per state that looks different
- [ ] 5. Running page: page-audit.ts, 0 wrong; read every "look" line
- [ ] 6. By hand, once per feature: page-audit.md, "What only a person can judge"
```

Steps 1 to 4 belong to every change of a component, step 5 to a new page or
a change of the layout or the tokens, step 6 to a new feature.
