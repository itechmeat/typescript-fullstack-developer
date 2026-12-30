module lease {
  val WORKERS = Set("a", "b", "c")

  var holder: str
  var epoch: int
  var last: { op: str, worker: str }

  action init = all {
    holder' = "",
    epoch' = 0,
    last' = { op: "init", worker: "" },
  }

  action acquire(worker: str): bool = all {
    holder == "",
    holder' = worker,
    epoch' = epoch + 1,
    last' = { op: "acquire", worker: worker },
  }

  action release(worker: str): bool = all {
    holder == worker,
    holder' = "",
    epoch' = epoch,
    last' = { op: "release", worker: worker },
  }

  // The holder is gone. Anybody may take the lease from it.
  action expire: bool = all {
    holder != "",
    holder' = "",
    epoch' = epoch,
    last' = { op: "expire", worker: holder },
  }

  action step = {
    nondet worker = WORKERS.oneOf()
    any { acquire(worker), release(worker), expire }
  }

  val oneHolder = holder == "" or WORKERS.contains(holder)
}
