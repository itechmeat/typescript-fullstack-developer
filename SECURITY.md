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

## Scope

In scope:

- a rule or template that leads to insecure code, for example in the topics
  `auth`, `hono`, `database` or `pwa`;
- a script that writes, deletes or sends something its header does not name;
- a script that runs code from the project it inspects without saying so.

Problems in the tools the skill speaks about belong with their maintainers.
