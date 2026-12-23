# Security

Read this first when a task takes input from strangers, sends a request to an
address from outside, stores files or secrets, shows text of other people as
HTML, installs a skill, a plugin or an MCP server, or asks for a security
review. It says which file owns what and which rules always hold.

Checked on 2026-12-23 against Bun 1.5.0, Hono 5.0.5, Zod 4.6.7, React 19.3.1,
DOMPurify 3.5.2, gitleaks 8.30.1 and Chromium 161.

## Contents

- Who owns what
- Rules that always hold
- Order of a review
- Which file to read
- Tools of this topic
- Limits

## Who owns what

| Subject | Home |
| --- | --- |
| Sign-in, sessions, permissions, forged requests | `references/auth/overview.md` |
| Security headers, CORS, body limits, JWT, cookies | `references/hono/security.md` |
| SQL injection, database roles, rows of other users | `references/database/security.md` |
| Packages: install scripts, release age, audit | `references/bun/supply-chain.md` |
| Secrets in settings, and their rotation | `references/architecture/configuration.md` |
| Secrets in the bundle of the browser | `references/vite/env-and-modes.md` |
| Secrets and personal data in logs | `references/observability/redaction-and-privacy.md` |
| Parsing at the border | `references/zod/borders.md` |
| A redirect target from the address bar | `templates/routing/src/safe-redirect.ts` |
| Everything else in this list of files | This topic |

## Rules that always hold

1. **Input is data until a parser has turned it into a value.** Never a part
   of a command, a path, an address, a pattern, a query or markup.
2. **Allow what is known, refuse the rest.** A list of bad values is as
   complete as the memory of its author: `127.0.0.1` is also `2130706433`,
   `0x7f.1` and `[::ffff:127.0.0.1]`.
3. **Check the thing that is used.** Checking a name and then using what it
   points to a moment later leaves a gap: a name server answers differently,
   a symbolic link leads elsewhere.
4. **The refusal tells the stranger nothing**, and the log tells you which
   rule refused.
5. **Code from outside is read before it runs.** That holds for a skill, a
   plugin and a one-off command as much as for a package.
6. **A guard has a test that shows the refusal.** A guard that only saw good
   input proves nothing (topic `methodology`).

## Order of a review

```text
- [ ] 1. List the ways in: routes, files, webhooks, messages, URL parameters, stored text of other users
- [ ] 2. Follow each value to where it is used: query, command, path, address, pattern, markup, log
- [ ] 3. For each use, name the rule of the file below and the line that holds it
- [ ] 4. Who may do it: the policy and the owner of the record (auth/authorization.md)
- [ ] 5. What does it cost: size, count, time, money; where is the limit
- [ ] 6. Secrets: history of the repository, bundle, logs, error answers (secrets.md)
- [ ] 7. Packages, skills and tools that came with the change
- [ ] 8. For every hole: a test that fails, then the repair
```

A finding names the way in, the place of use and what a stranger gains. "Could
be unsafe" without a way in is a question, not a finding.

## Which file to read

| Task | File |
| --- | --- |
| Install or judge a skill, a plugin, an MCP server or a setup command from the net | [skills-and-tools.md](skills-and-tools.md) |
| The server asks an address that a user or a partner gave: webhook, preview, import | [requests-to-given-addresses.md](requests-to-given-addresses.md) |
| Downloads, uploads, archives, file names from outside | [files.md](files.md) |
| Input near a command, a regular expression, an object key, `eval` | [input-near-code.md](input-near-code.md) |
| HTML, links, frames and messages in the page | [page.md](page.md) |
| Find a secret in the repository, or act after a leak | [secrets.md](secrets.md) |

## Tools of this topic

| Path | Use |
| --- | --- |
| `scripts/security/skill-audit.ts` | Signs of hidden behaviour in a skill, before it is installed |
| `scripts/security/capabilities.ts` | What a script can do, read from its code; used by the audit |
| `assets/security/script-powers.json` | What each script of this skill can do |
| `templates/security/safe-fetch.ts` and `templates/security/safe-fetch.test.ts` | A request to a given address, with its laws |
| `templates/security/safe-path.ts` and `templates/security/safe-path.test.ts` | A path that stays under its folder, with its law |

The templates run on Bun and need `fast-check` for the tests.

## Limits

These files hold the mistakes that agents make in a TypeScript project. They
are no penetration test and no threat model of a product. Say in a report what
was looked at and what was not.
