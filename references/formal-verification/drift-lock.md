# The drift lock of a critical path

Read this when a proof must fail as soon as the code it describes changes, and
when choosing which proofs a change must run. The registry is in
[critical-paths.md](critical-paths.md).

## The drift lock

A model describes the code as it was when the model was written. The
code moves on, the model stays green, and after a few months it proves
things about a system that no longer exists. The lock makes that
impossible to do quietly.

```bash
bun <skill>/scripts/formal-verification/drift-lock.ts            # check
bun <skill>/scripts/formal-verification/drift-lock.ts --confirm checkout
```

- The check computes a digest over the owner files of each path, files that
  start with a dot included, and compares it with `confirmed`. A
  difference is the finding `drifted`: the code of a critical path changed
  and nobody has confirmed the proofs against the new code.
- `--confirm <id>` runs the command of the path. Only when it passes and
  the owner files did not change meanwhile does it write the new digest.
- The changed digest is a line in the diff. A reviewer sees that the
  proofs were run against this code, and can ask whether the statements
  and the model were updated where the behaviour changed.

When a path has drifted, the work is, in this order:

1. Did the behaviour change? Then the statements and the model change
   first, and the checks are seen to fail against the old expectation.
2. Did only the structure change? Then the proofs stay as they are.
3. Run `--confirm`. Never write the digest by hand, and never confirm
   proofs that were not looked at.

The check also fails on a registry that has gone wrong: an owner pattern
that matches no file, a proof that was deleted, a path without a digest.
A lock that guards a folder which was renamed last month is the classic
gate that passes on nothing.

## Running only what a change touches

```bash
bun <skill>/scripts/formal-verification/drift-lock.ts --base origin/main
bun <skill>/scripts/formal-verification/drift-lock.ts --touched src/orders/order.ts
```

Both print the ids of the paths that the changed files belong to, deleted
and moved files included, with their commands. A change to the registry
itself selects every path.

- While working, run the proofs of the touched paths only.
- A change that touches no critical path runs the fast checks and none of
  the slow ones.
- Before a merge and in the build, the check without options runs for
  every path, and the full set of proofs runs when something shared by
  all paths changed: the registry, the model checker, the lockfile.

Model checks are slow. This selection is what keeps them from being the
reason they are dropped.
