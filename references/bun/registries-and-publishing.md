# Publishing, registries and the cache

Read this when publishing a package, using a private registry, or looking for
the package cache. Facts checked on Bun 1.5.0.

## Publishing

1. `bun publish` packs, replaces `workspace:` and `catalog:` versions and
   uploads. `bun publish --dry-run` still needs credentials.
2. Credentials in CI: `NPM_CONFIG_TOKEN`, or `.npmrc` with
   `//registry.npmjs.org/:_authToken=${NPM_TOKEN}`.
3. **Provenance is not supported in 1.5**: `--provenance`,
   `publishConfig.provenance` and `NPM_CONFIG_PROVENANCE=true` are errors.
   Publish with npm when provenance is required.
4. A prerelease version needs `--tag` (`--tag next`); otherwise Bun refuses
   to make it `latest`.
5. `-r` or `--filter` publishes workspaces in dependency order and skips
   private ones. `--tolerate-republish` exits 0 when the version exists.
6. `bun pm pack --dry-run` shows the tarball contents; `bun pm version
   patch` bumps the version and creates a git commit and tag unless
   `--no-git-tag-version`.

## Registries, `.npmrc` and the cache

1. **A private scope with a token from the environment**:

   ```toml
   [install.scopes]
   "@myorg" = { token = "$NPM_TOKEN", url = "https://registry.example.com/" }
   ```

   The token is sent as `Authorization: Bearer`. When the variable is
   unset Bun warns and sends no credentials. `NPM_CONFIG_TOKEN` applies to
   the default registry, not to a scope. In this form `password` is plain,
   not base64; in `.npmrc` `_password` is base64.
2. `.npmrc` is honoured: `registry`, `@scope:registry`,
   `//host/:_authToken`, `save-exact`, `ignore-scripts`, `node-linker`,
   with `${VAR}` expansion. Precedence, lowest first: `~/.npmrc`,
   `./.npmrc`, `bunfig.toml`, environment variables, `--registry`.
3. `bun install` loads `.env` files, so a token can come from `.env`.
4. **`bun pm cache rm` deletes the whole cache**, including the `bunx`
   cache and the global store of every project that uses it. It takes no
   package name. Do not use it to refresh metadata.
5. Copy `bunfig.toml` and `.npmrc` into the image when they configure a
   registry.
