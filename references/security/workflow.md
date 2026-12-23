# Security: the order of the work

The rules are in [overview.md](overview.md). This file is for a whole feature or
review of the topic. A small change does not need it.

## Order of a review

```text
- [ ] 1. List the ways in: routes, files, webhooks, messages, URL parameters, stored text of other users
- [ ] 2. Follow each value to where it is used: query, command, path, address, pattern, markup, log
- [ ] 3. For each use, name the rule of the file that overview.md lists for it and the line that holds it
- [ ] 4. Who may do it: the policy and the owner of the record (references/auth/authorization.md)
- [ ] 5. What does it cost: size, count, time, money; where is the limit
- [ ] 6. Secrets: history of the repository, bundle, logs, error answers (secrets.md)
- [ ] 7. Packages, skills and tools that came with the change
- [ ] 8. For every hole: a test that fails, then the repair
```

A finding names the way in, the place of use and what a stranger gains. "Could
be unsafe" without a way in is a question, not a finding.
