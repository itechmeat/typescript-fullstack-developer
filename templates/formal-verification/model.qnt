// Template: a protocol model in Quint with its negative control and witness.
//
// The example protocol: a lease that at most one of two workers may hold.
// Replace the state, the actions and the properties, keep the shape:
//
//   - one module with the protocol, parameterised by the rule under test
//     (`guarded`), so the control differs from the model by that rule only;
//   - `model` is the protocol as specified, `control` is the protocol with
//     the rule removed;
//   - `last` records the action of every step, so a trace can be replayed
//     against the implementation;
//   - history variables (`served`) exist only to state witnesses.
//
// Checks are listed in checks.json. Reading:
// references/formal-verification/protocol-models.md

module lease {
  // The rule under test. `true` in the model, `false` in the control.
  const guarded: bool

  // Bounds: the smallest world that still shows the problem.
  val WORKERS = Set("a", "b")

  // Protocol state.
  var holders: Set[str]
  // Trace support: the action taken by the latest step.
  var last: { op: str, worker: str }
  // History: every worker that has ever held the lease.
  var served: Set[str]

  action init = all {
    holders' = Set(),
    last' = { op: "init", worker: "" },
    served' = Set(),
  }

  // Actions take their arguments as parameters, so a scripted run can
  // name them. Every action assigns every variable.
  action acquire(worker: str): bool = all {
    not(holders.contains(worker)),
    guarded implies holders.size() == 0,
    holders' = holders.union(Set(worker)),
    last' = { op: "acquire", worker: worker },
    served' = served.union(Set(worker)),
  }

  action release(worker: str): bool = all {
    holders.contains(worker),
    holders' = holders.exclude(Set(worker)),
    last' = { op: "release", worker: worker },
    served' = served,
  }

  // One step: the checker picks the worker and the action.
  action step = {
    nondet worker = WORKERS.oneOf()
    any { acquire(worker), release(worker) }
  }

  // INVARIANT: must hold in every reachable state of the model,
  // and must be violated in the control.
  val atMostOneHolder = holders.size() <= 1

  // WITNESS: written as "this never happens" and expected to be violated.
  // The counterexample is the proof that the model can hand the lease over,
  // so the invariant does not hold only because nothing ever happens.
  val handoverNeverHappens = served.size() < 2

  // SCRIPTED RUN: one scenario, executed by `quint test`. A quick check
  // while writing the model. It does not replace the checks in checks.json.
  run handoverTest =
    init.then(acquire("a")).then(release("a")).then(acquire("b")).expect(served == Set("a", "b"))
}

module model {
  import lease(guarded = true).*
}

module control {
  import lease(guarded = false).*
}
