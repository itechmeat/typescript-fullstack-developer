# Configuration, environments and flags

Read this when a setting, a secret, an environment or a feature flag is added.

## Contents

- One module reads the environment
- What is configuration
- No named environments in the code
- Secrets
- The front end
- Feature flags
- A flag ends
- Checks
- Mistakes

## One module reads the environment

`apps/api/src/platform/config.ts` parses the environment with a schema, once, at
the start. `main.ts` calls it and passes values on.

1. **A bad setting stops the start**, with every wrong name listed and no value
   printed. Read at the place of use, it fails on the first request that comes
   along, at night.
2. **The rest of the code takes parameters.** A use case that reads
   `process.env` has a hidden input that no test sees.
3. **Pass the part, not the whole.** `createApp({ requestTimeoutMs })` says what
   it needs. A `config` object given to everything is a global with an argument.

The schema rules (numbers and booleans from text) are in
[../zod/coercion-and-defaults.md](../zod/coercion-and-defaults.md).

## What is configuration

Configuration is what differs between two places where the same build runs:
addresses, credentials, limits, the log level. The test: could the repository be
published today without giving anything away, and would another installation work
by changing only the environment?

Not configuration: a business rule ("free up to 3 projects" is domain code with a
test), a list of allowed values, anything that never differs. A setting that has
had one value for a year is a constant with extra ways to fail.

## No named environments in the code

`if (environment === "staging")` is a branch that only runs where nobody looks.
Each difference is a setting with its own name: `MAIL_TRANSPORT=log`,
`SECURE_COOKIES=false`. A new installation then sets values and changes no code.

One build goes through all environments. A build per environment means that what
was tested is not what is released.

## Secrets

1. A secret has no default in the schema, so a missing one stops the start.
2. The names are in the repository, in `.env.example`; the values are not.
   `.env` and `*.local` are in `.gitignore`.
3. Each environment has its own values. A copy of the production secret on a
   laptop is a production secret on a laptop.
4. Rotation is planned when the secret is added: accept two values for a while,
   where the system that checks it allows that.

## The front end

Everything in the bundle is public, and it is fixed at build time. So the front
end gets as little as possible: usually nothing, because it calls `/api` on its
own origin. A value that must differ per installation comes from the API or from
a file that is loaded at the start, not from a build per installation
([../vite/env-and-modes.md](../vite/env-and-modes.md)).

## Feature flags

A flag separates the release of code from the release of a feature. It is worth
its price in four cases, and they live for different times:

| Kind | Purpose | Lives | Read from |
| --- | --- | --- | --- |
| Release | Merge unfinished work, switch it on later | Days or weeks | Configuration |
| Operation | Switch a costly part off under load | As long as the part | Where it can change without a release |
| Experiment | Compare two versions | Until there is a result | An assignment stored per user |
| Permission | A plan or a right | For ever | The domain. It is not a flag |

The last row is the common mistake: what a customer paid for is a rule of the
business, with its own model and tests.

**The default is no flag.** A small change is released whole. A new slice that
is not linked yet needs none.

Decide in one place: the composition root chooses the implementation, or the
route chooses the component. The same `if` in twelve files cannot be removed.

## A flag ends

Each release flag is two systems, and tests see one. It is created with its end:

```ts
const FLAGS = {
  newSubjectList: { owner: "subjects", removeBy: "2027-01-31" },
} as const;
```

1. The task that removes it exists before the flag is merged.
2. A test compares `removeBy` with today and fails when the date has passed:

   ```ts
   const today = new Date().toISOString().slice(0, 10);
   const overdue = Object.entries(FLAGS).filter(([, flag]) => flag.removeBy < today);
   expect(overdue).toEqual([]);
   ```

   This test turns red without a change of the code. That is its purpose, so run
   it in the scheduled build and not in the gate of every merge, where it would
   stop somebody else's work.
3. Removing means the flag, the losing branch, its tests and its setting, in one
   change.

A new date is a decision of the owner, with a reason. The second one in a row is
a sign that nobody wants the feature.

## Checks

| Rule | Check |
| --- | --- |
| Nobody else reads the environment | `scripts/zod/border-scan.ts <src> --env-module <config file>`. It does not see `import { env } from "node:process"` and `const { env } = process`: forbid the imports `process` and `node:process` with `eslint/no-restricted-imports`, and look for the second in the review |
| The same, as a lint rule | `"node"` in `plugins` and `"node/no-process-env": "error"`, with an override for the config module (Oxlint 1.99.0). Without the plugin the rule is ignored in silence. It sees `process.env`, not `Bun.env` |
| No secret in the bundle | `scripts/vite/bundle-leak-scan.ts` |
| Which `.env` file wins | `scripts/bun/env-files.ts` |

## Mistakes

| Mistake | What happens | Instead |
| --- | --- | --- |
| `process.env.X ?? "http://localhost"` at the place of use | Production calls localhost and nobody is told | Required in the schema |
| `NODE_ENV` decides about features | Tests run another program | A setting per difference |
| A settings table for everything | Values without types or review, changed at night | Environment for installations, code for rules |
| A flag "just in case" | A branch that is never taken and never removed | Release it, or keep it on a branch |
