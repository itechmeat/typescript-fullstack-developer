# Security Policy

## Supported versions

Fixes land in the latest version on `main`. Earlier versions do not receive
backports. Update before reporting a problem you found in an older version.

## Reporting an issue

Please report security issues privately through GitHub's private vulnerability
reporting:
<https://github.com/itechmeat/typescript-fullstack-developer/security/advisories/new>

Include the version (`metadata.version` in `SKILL.md`), the file, and the steps
that reproduce the problem. Please do not open a public issue or pull request
for a report that is not yet resolved.

## Is my copy the real one

The only source is this repository, and the only install command is the one in
`README.md`. Fake skills with the names of real ones exist in public
registries. This skill never asks to run something at the install, brings no
`node_modules` folder and no packed code.

From version 0.2.0 each release has the file `SHA256SUMS` with the checksum of
every file. Compare a copy from a clone of this repository, not from the copy:

```bash
git clone https://github.com/itechmeat/typescript-fullstack-developer official
gh release download v0.6.0 -R itechmeat/typescript-fullstack-developer -p SHA256SUMS
bun official/maintenance/checksums.ts --verify SHA256SUMS <folder of the copy>
```

It reports every file that was changed or added. Releases are immutable on
GitHub: neither the tag nor the file can be replaced later.

## Scope

In scope:

- a rule or template that leads to insecure code, for example in the topics
  `security`, `auth`, `hono`, `database` or `pwa`;
- a script that writes, deletes or sends something its header does not name;
- a script that runs code from the project it inspects without saying so;
- a way out of the sandbox in which the evaluation runs agents and their work, `maintenance/sandbox.ts`, that
  its header does not name.

Problems in the tools the skill speaks about belong with their maintainers.
