# Writing a model file in Quint

Read this when writing or changing a `.qnt` file: its parts in order, the
notes on the language, and other checkers. What a model must show and how to
run it is in [protocol-models.md](protocol-models.md).

## Contents

- The shape of a model file
- Language notes
- Other backends and properties over time

## The shape of a model file

```quint
module lease {
  // The rule under test. `true` in the model, `false` in the control.
  const guarded: bool

  // Bounds: the smallest world that still shows the problem.
  val WORKERS = Set("a", "b")

  var holders: Set[str]
  var last: { op: str, worker: str }   // trace support
  var served: Set[str]                 // history, for witnesses

  action init = all {
    holders' = Set(),
    last' = { op: "init", worker: "" },
    served' = Set(),
  }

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

  action step = {
    nondet worker = WORKERS.oneOf()
    any { acquire(worker), release(worker) }
  }

  val atMostOneHolder = holders.size() <= 1
  val handoverNeverHappens = served.size() < 2
}

module model   { import lease(guarded = true).* }
module control { import lease(guarded = false).* }
```

Conventions that the rest of this skill relies on:

- **One parameter per rule under test.** The control is the same module
  with the rule off, so it differs from the model by that rule only.
- **One control per parameter.** With two rules there are two controls,
  each with one rule off. Run the other invariants on each control too, by
  hand with `quint verify --main <control> --invariant <other>`: they must
  hold there. A control that breaks two invariants does not show which
  rule protects which.
- **Actions take their arguments as parameters.** `step` picks the
  arguments with `nondet`. A scripted run can then name them.
- **`last` records the action of each step** and its arguments. Traces
  can then be replayed against the code. See
  [conformance.md](conformance.md).
- **History variables** exist only to state witnesses and statements about
  the past. They never influence an action.
- **Failures are actions.** A crash, a lost message and a duplicate are
  written as actions the checker may take at any time, not as comments.

## Language notes

Verified with the template and the checker; read the Quint documentation
for the rest.

```quint
type Status = Pending | Paid | Refunded                  // sum type
type Order = { id: int, status: Status, amount: int }     // record

pure val ORDERS = 1.to(2)                                 // a set of ints
pure def total(orders: Set[Order]): int =                 // no state
  orders.fold(0, (sum, order) => sum + order.amount)

var orders: int -> Order                                  // a map
val paid = orders.keys().filter(id => orders.get(id).status == Paid)

action pay(id: int): bool = all {
  orders.keys().contains(id),                             // guard
  orders.get(id).status == Pending,                       // guard
  orders' = orders.setBy(id, order => { ...order, status: Paid }),
  refunded' = refunded,                                   // unchanged
}

action step = {
  nondet id = ORDERS.oneOf()                              // checker picks
  any { pay(id), refund(id) }
}
```

- `all { ... }` means every line holds: guards and updates together.
  `any { ... }` means one of the actions is taken.
- An action assigns every variable exactly once, with `x' = ...`. A
  variable that does not change is written `x' = x`.
- A guard that is false disables the action. When no execution can take
  another step before the bound, `quint verify` prints `[violation]` with
  `reached a deadlock`, also when the invariant holds. Give a protocol that
  may end an action that changes nothing: `x' = x` for every variable.
- `nondet x = S.oneOf()` lets the checker try every element of `S`.
- A map has no membership operator: write `m.keys().contains(k)`. New map:
  `Map()`. Insert: `m.put(k, v)`. Update: `m.setBy(k, old => ...)`.
- Sets: `Set(1, 2)`, `.union`, `.exclude`, `.contains`, `.size()`,
  `.filter`, `.map`, `.forall`, `.exists`, `.fold`.
- `val` reads the state, `pure val` and `pure def` do not.

## Other backends and properties over time

The default backend of `quint verify` is the Apalache bounded model
checker, and this skill assumes it. Quint can also call other backends and
check temporal properties ("eventually", "always eventually"). Read
`quint verify --help` of the installed version before using them: the
options differ between versions.

Prefer safety statements ("never", "at most") wherever the contract allows.
"Eventually" statements need fairness assumptions and are easy to get
wrong. A bounded "within N steps" statement, written as an invariant over a
counter, is usually enough.
