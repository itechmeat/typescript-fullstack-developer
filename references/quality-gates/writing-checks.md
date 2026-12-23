# Writing a check script

Read this when writing or reviewing a program that verifies a rule of the
repository and returns a verdict.

**Size first.** A rule of one project ("every package has a test script") is
one file of about fifty lines, one entry in `scripts` and one step in the
pipeline: start from `templates/quality-gates/small-check.ts`. Only when a
program reads the findings, or several rules share one run, start from
`templates/quality-gates/check.ts`, which has reasons, `--json` and tests. The
sections "The output contract" and "A check is code: test it" are for that one;
the small one is proven by breaking the rule once and seeing it red. Neither may
pass empty.

## Contents

- Fail closed, never empty
- The list of items comes from a declaration
- One verdict per item
- Check the whole contract
- Compare in canonical form
- Read state from its real signal
- Files and processes
- The output contract
- A check is code: test it
- Speed
- Mistakes

## Fail closed, never empty

A check that could not look must not say "fine".

- **Missing input is a failure.** A configured path that does not exist,
  a broken link, a folder the manifest names and the tree lacks. Returning
  an empty list where a refusal was due is the defect this file is about.
- **Zero work is a failure, in two ways.** Nothing was discovered, or
  things were discovered and every one was left out. Both get their own
  message and their own test. "Checked 0 of 12, no findings" must not
  print as a pass.
- **An unreadable item is a finding**, attributed to that item. It is not
  dropped from the list.
- **An unsupported shape is refused loudly.** When the input arrives in a
  form the check does not fully handle, fail and say what would have to be
  extended. Do not handle half of it and pass the rest.
- **An early exit still reports.** A check that aborts on one failure
  prints the findings it had collected first, in the same format.
- **A tool that is called is checked.** The exit code, and where the exit
  code is ambiguous also the text. A missing binary, a timeout or a crash
  is "could not check", which is a failure, never a pass.

## The list of items comes from a declaration

What a check covers is decided by something written down for that purpose
(a manifest, a workspace list, a registry file, a configuration), not by
what happens to be on disk and not by a proxy.

- Classify by declared intent. Whether a folder is a package is what the
  workspace list says, not whether a `package.json` happens to exist in
  it. The two disagree exactly when something is wrong.
- **Every classification is complete.** When items are sorted into kinds,
  a check fails on an item that is in no kind. A fallback such as
  `?? {}` for "unknown" turns a missing decision into a silent pass. An
  item that fits no kind goes into an explicit interim list, which is
  itself checked.
- **The list that scopes a check is in scope.** When the registry of what
  is covered changes, every entry is checked again. An entry that names
  something that does not exist is a failure, not coverage. A check that
  does not look at its own registry can be turned off by editing the
  registry.
- **Removal is checked once more.** When an entry leaves the list, the
  check runs over the union of the old and the new list, so that removing
  an entry is not the way to stop being checked.

## One verdict per item

- Check inside the loop and attribute each failure to its item. A total
  over several packages hides the failure of one behind the success of
  another.
- A finding names the item, the field and the value, and says what to do.
  A reader should not have to rerun the check with more output to act.
- Count the measured set, and word the pass after what happened. "Nothing
  changed, nothing checked" is a different sentence from "42 checked, no
  finding".

## Check the whole contract

- A rule about a shape with several fields asserts every field. A check
  that looks only at the field which usually goes wrong lets a corrupted
  value in another field through.
- A comparison reads both sides. What the old side had and the new side
  lacks is a finding, not a case to leave out because the key is missing.
- A "same as before, nothing to do" shortcut compares everything the
  check owns, not one representative field.
- A verdict about compatibility is tested in both directions: the change
  that must fail and passes, and the change that is compatible and gets
  refused. The second costs as much as the first, because the only way
  past it is to weaken the gate.

## Compare in canonical form

- Sort collections before comparing their serialized form, so that a
  reorder is not a change.
- Compare text by code units when the result must be the same on every
  machine. Locale-aware comparison differs between environments.
- Match tokens structurally, not by substring. `includes("scripts")` also
  matches `scripts-dev`. Parse the fields and compare them whole; when
  prefixes can nest, take the longest match.
- Compare versions with `Bun.semver.order` or the package `semver`, never as
  text ("10" sorts before "9") nor by the numbers alone (`1.0.0-rc.1` is
  before `1.0.0`).
- Parse numbers strictly: a pattern for digits only, not a parser that
  turns "1440px" into 1440.
- Resolve a baseline before comparing with it. A reference that does not
  resolve (a branch name with a typo, a missing snapshot) is an input
  error. A helper that returns "nothing" on any failure turns the typo
  into "everything is new, exit 0".

## Read state from its real signal

Detect the condition itself, not the text it usually leaves behind. A
merge in progress is the marker file of the version control system, not a
commit subject that starts with a certain word. A generated file is
current when generating it again gives the same bytes, not when its
timestamp is newer.

## Files and processes

- A string from outside (a name from a registry, an argument) is cleaned
  before it becomes part of a path, and the resolved path is asserted to
  stay under the intended root. A name with `../` in it is a traversal.
- Leave folders that start with a dot, and dependency folders, out of
  every walk over a repository. Copies of the code in worktrees, caches
  and fixtures produce findings against stale files.
- Pass a command as a program and a list of arguments, not as one string
  to split. Paths contain spaces.
- Resolve paths from the location of the script or from an explicit root,
  not from the current folder of whoever starts it.
- A check reads. It writes only under an explicit flag, and then says
  what it wrote.

## The output contract

- Exit codes are documented in the header: 0 for no finding, 1 for
  findings, 2 for "could not run". A caller must be able to tell a
  violation from a broken check.
- Results go to standard output, diagnostics to standard error.
- A `--json` mode prints one object with a stable shape. Every exit path
  honours it, also an argument error: a caller that asked for JSON must
  not get a usage text.
- A finding carries a `reason` from a closed set for programs and a
  message for people. Callers switch on the reason and never parse the
  message.
- Output is bounded. A check that can print ten thousand lines offers a
  summary first and the list on request.
- `--help` prints the usage with an example and the exit codes.

## A check is code: test it

The tests of a check are about the ways it could say "fine" wrongly.
`templates/quality-gates/check.test.ts` has one per way:

1. a clean input passes;
2. a violation is found and attributed to the right item;
3. nothing discovered fails;
4. everything unreadable fails;
5. one unreadable item among good ones fails;
6. a shape the rule does not know is refused;
7. every syntactic form the rule can be written in is covered, one test
   each;
8. the program itself exits with the right code, with JSON when asked.

Then prove it on the real repository: break the rule, see red for that
reason, restore. A check that is wired in without ever having been red
has never been tested where it matters.

When a hand-kept list must mirror the output of a rule (a list of public
exports, a table of supported kinds), add a test that asserts the two
match, so drift fails the suite and does not split the policy in two.

## Speed

- A gate that takes minutes is run rarely. Measure before deciding a
  check is too slow for every commit.
- Do expensive work once and share it between the checks of one run.
- A step that cannot fail the build must not be the slowest step of the
  job that can. Run reports on demand, or reuse what the blocking checks
  already computed.
- Carry state forward when scanning text. Scanning again from the start
  for every token is both slow and a source of wrong answers.

## Mistakes

- A rule with a convincing name and an empty or stub body.
- A check wired into neither the hook nor the pipeline.
- A check and its counterpart in the pipeline that parse the same input
  with different tolerance, so they disagree.
- `catch` around the whole check that prints a warning and exits 0.
- An exclusion pattern anchored at the start that misses the nested case:
  `^node_modules` does not match `packages/a/node_modules`.
- An exclusion list with entries a broader rule already covers. They read
  as meaningful exceptions and hide that the list is incomplete.
- A path filter on a job that does not include every input the job reads,
  such as the lockfile.
