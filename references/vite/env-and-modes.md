# Environment variables, modes and secrets

Read this when front-end code reads a variable, when a `.env` file is
added or changed, when builds for several stages are needed, or before
anything that looks like a key, a token or a password goes near the
front end. Checked against Vite 8.4.6 and Bun 1.5.0.

## Contents

- The one rule
- What reaches the bundle
- `.env` files and their order
- Modes and `NODE_ENV`
- Typing the variables
- Checking the values at startup
- Runtime configuration instead of a rebuild
- HTML replacement
- Errors and fixes

## The one rule

**Everything the browser receives is public.** A value in the bundle can
be read by anyone who loads the page, minified or not. A secret belongs
on a server, and the front end calls that server (the topic `hono`). No
prefix, no obfuscation and no `define` trick changes that.

## What reaches the bundle

| Source | In the client code | Checked with Vite 8.4.6 |
| --- | --- | --- |
| `VITE_X` in a `.env` file or the shell | Yes, as a string, at every use of `import.meta.env.VITE_X`; a use of the whole `import.meta.env` inlines every `VITE_` variable, used or not | Inlined in the build; inlined into every module in dev |
| `X` without the prefix in a `.env` file or the shell | No: `import.meta.env.X` is `undefined` | Not in the build |
| `import.meta.env.MODE`, `BASE_URL`, `DEV`, `PROD`, `SSR` | Yes | Always present |
| `process.env.NODE_ENV` in client code | Replaced with the mode's `NODE_ENV` | Became `"production"` |
| `process.env.X` in client code | No: the build replaces it with `{}.X`, dev leaves it | `undefined` in the build, `process is not defined` in dev |
| `define: { NAME: JSON.stringify(value) }` | Yes, whatever the value is | See config.md |
| A file in `public/` | Yes, copied and served as it is | A stray `public/.env.backup` was served with 200 |

Rules that follow from the table:

1. **Never put a secret in a `VITE_` variable.** The prefix means
   "publish this". A name like `VITE_API_SECRET` is a leak with a
   descriptive name.
2. **Never widen `envPrefix`.** `envPrefix: ""` is refused by Vite with
   an error. A short or generic prefix (`"APP_"`, `["VITE_", "NEXT_"]`)
   publishes whatever happens to match it on the build machine,
   including CI variables.
3. **Never `define` an environment object** (`"process.env": process.env`
   or `JSON.stringify(env)`); define single keys (config.md).
4. **Never put dotfiles, keys or backups in `public/`.**
5. **After a build, scan the output**:
   `bun <skill>/scripts/vite/bundle-leak-scan.ts --dist dist`. It reads the
   `.env` files as Vite does, takes every value whose key lacks the public prefix, and
   reports each output file that contains one, plus key material, source
   maps and other files that should not be deployed. It prints key
   names, never values. CI has no `.env` files: name each secret of the build with
   `--secret-name`, or only the warning `no-secret-checked` says that none was looked for.

## `.env` files and their order

Vite reads these from `envDir` (default: the project root):

```
.env                 every mode
.env.local           every mode, not committed
.env.[mode]          one mode
.env.[mode].local    one mode, not committed
```

1. A mode file wins over a generic file for the same key; keys only in
   `.env` are still loaded.
2. **The real environment wins over every file.**
   `VITE_API_URL=x vite build` uses `x`. This is how CI sets values.
3. The dev server restarts by itself when one of these files changes. A
   build needs a new build.
4. `.gitignore` gets `*.local`. Committed files (`.env`,
   `.env.production`) hold only public defaults.
5. `$NAME` inside a value expands from other variables; write `\$` for a
   literal dollar.
6. Bun loads `.env` files by itself in some ways of starting Vite, and a
   value Bun loads counts as "the real environment" for Vite. See
   [bun.md](bun.md): it has made a production build ship development
   values.

## Modes and `NODE_ENV`

The mode chooses the `.env.[mode]` files. `NODE_ENV` chooses development
or production behaviour. They are separate:

| Command | `NODE_ENV` | Mode | `import.meta.env.PROD` |
| --- | --- | --- | --- |
| `vite` | `development` | `development` | `false` |
| `vite build` | `production` | `production` | `true` |
| `vite build --mode staging` | `production` | `staging` | `true` |
| `NODE_ENV=development vite build` | `development` | `production` | `false` |

1. **A stage is a mode, not a `NODE_ENV`.** `vite build --mode staging`
   with `.env.staging` gives a minified production build with staging
   values. Changing `NODE_ENV` instead produces a development build.
2. `import.meta.env.DEV` and `PROD` follow `NODE_ENV`, not the mode.
3. Code behind `if (import.meta.env.DEV)` is removed from the production
   build. Use it for debug tools, never for access control: the check
   runs in the user's browser.

## Typing the variables

By default `import.meta.env.ANYTHING` has the type `any`, so a misspelt
name or a server-only key compiles. Make unknown keys an error in
`src/vite-env.d.ts` (`templates/vite/vite-env.d.ts`):

```ts
interface ViteTypeOptions {
  strictImportMetaEnv: unknown;
}

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL: string;
}
```

With it, `import.meta.env.SECRET_TOKEN` is a compile error (checked with
TypeScript 7.1.2). The file must not contain an `import`, or it stops
being a global declaration and the augmentation is ignored.

## Checking the values at startup

The type says what should arrive, not what did. A missing variable is the
empty string or `undefined`, and the app fails later and far away. Parse
the public variables once, at startup, with a schema:
`templates/vite/client-env.ts` with its test. It also refuses a schema
key without the `VITE_` prefix, because such a key can never arrive. Both
checks run in the browser and in the tests: a build without the variables
passes and gives a blank page, so open the built page before a deploy. The
schema rules themselves are the topic `zod`.

The entry `src/main.tsx` is the one file that reads `import.meta.env`,
and it passes each key by name to `readPublicEnv`. Tell the environment scan of
`zod` so: `bun <skill>/scripts/zod/border-scan.ts src --env-module
src/main.tsx`. Without the flag the scan reports that read (`env-read`),
because it allows only files named `env.ts` or `env.*.ts` by default.

## Runtime configuration instead of a rebuild

A `VITE_` value is fixed at build time. When one build must run on
several stages with different public values (an API origin, a feature
flag), serve them at run time instead:

1. Prefer relative URLs (`/api`) and one origin for front end and API.
   Then most values need no configuration at all.
2. Otherwise let the server answer `GET /config.json` with the public
   values of its stage, and fetch it before the app renders. Parse it
   with the same schema.

## HTML replacement

`index.html` may use `%VITE_APP_TITLE%` or `%MODE%`. A name that does not
exist stays in the HTML as written, unlike `import.meta.env` in code,
which becomes `undefined`. The build warns, but only for a name with the
`VITE_` prefix:
`(!) %VITE_X% is not defined in env variables found in /index.html. Is the variable mistyped?`
The check also fires inside HTML comments.

## Errors and fixes

| Symptom | Cause | Fix |
| --- | --- | --- |
| `import.meta.env.X` is `undefined` | No `VITE_` prefix, or a file for another mode | Prefix it if it is public |
| A value from `.env.development` in a production build | Bun loaded `.env.development` before Vite ran | See bun.md: `--no-env-file` or `env = false` in `bunfig.toml` |
| `envPrefix option contains value '', which could lead unexpected exposure` | `envPrefix: ""` | Use the default prefix |
| A secret appears in `dist` | `VITE_` secret, `define` of an object, or a file in `public/` | Move it to the server, rotate it, run `bundle-leak-scan.ts` |
| Staging build has `DEV` true | `NODE_ENV=development` used for a stage | `--mode staging` instead |
| `%NAME%` visible in the page; `(!) %VITE_NAME% is not defined in env variables` in the build | No such variable, or no `VITE_` prefix (then without a warning) | Check the name and the prefix |
