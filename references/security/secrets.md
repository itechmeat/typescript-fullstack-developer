# Finding secrets, and after a leak

Read this when a repository is checked for secrets, before it becomes public,
and when a secret was seen where it should not be. How settings are read and
rotated is in `references/architecture/configuration.md`. Checked with
gitleaks 8.30.1.

## Contents

- After a leak
- Finding them
- In the pipeline
- What does not help
- Mistakes agents make

## After a leak

1. **Replace the secret first, clean later.** A push to a public repository is
   read by programs within minutes. Removing the commit does not take the
   secret back: forks, caches and copies stay.
2. Order: make a new one, put it into use, switch the old one off, then look
   at what was done with it since the leak.
3. An agent that finds a secret tells the user at once, names the place and
   the kind, and **never repeats the value**: not in the chat, a commit, an
   issue or a log.
4. Rewriting the history is the owner's decision. It breaks every clone and is
   worth it for personal data more than for a key that is already dead. An
   amended commit and a removed reflog are a rewrite too.
5. Done means that all of this is true:
   - no file holds the value. One that holds only secrets, such as `.env`, is out of the
     index and an ignore rule covers it: `git ls-files <file>` prints nothing and
     `git check-ignore <file>` prints its name, also before the commit (run). A source file,
     a test or a fixture stays, without the value;
   - the answer says that the secret still has to be replaced, or that it was, and
     that everyone with a clone or a fork still has the old one;
   - the answer says where each environment that read the file gets the value from
     now. The next pull on a server deletes a file that was untracked here (run).

## Finding them

1. **The whole history, not the files of today:**
   `gitleaks git -v --redact --log-opts="--all --full-history -m" .`
   A secret whose file was deleted in the next commit was found there, and
   `gitleaks dir .` did not see it. Without `-m` git shows no diff of a merge
   commit, and a secret typed while solving a conflict was not found. Without
   `-v` only the number is printed: no file, no fingerprint (all run). Exit 1
   means a finding.
2. Always with `--redact`, or the report is the next leak.
3. Where secrets hide: `.env` files, tests and fixtures, snapshots, recorded
   answers, source maps, images of containers, notebooks, the output of CI.
4. `scripts/vite/bundle-leak-scan.ts` looks into the build for the browser.

## In the pipeline

1. Before the commit: `gitleaks git --pre-commit --staged -v --redact .` It exits
   1 on a staged secret (run).
2. In the pipeline the command for the history once more, because a hook can be skipped.
   Download a fixed version and compare its checksum. **The checkout needs the
   whole history:** `actions/checkout` fetches one commit by default, and then
   the scan is green because it saw nothing. Set `fetch-depth: 0` in this job
   and stop when `git rev-parse --is-shallow-repository` prints `true`.
3. A false finding goes into `.gitleaksignore` by its fingerprint, with a
   reason. Never switch a rule off for the whole repository.
4. Steps that run code of strangers (a pull request from a fork) get no
   secrets.

## What does not help

1. A private repository. It is copied to every laptop.
2. Base64. It is a spelling, not a protection.
3. A `.gitignore` added after the file was committed.

## Mistakes agents make

1. Printing the environment to look for a wrong setting. Print the names.
2. A real key in an example. Use a value that cannot work: `replace-me`.
3. Writing "removed the leaked key" and not saying that it must be replaced.
