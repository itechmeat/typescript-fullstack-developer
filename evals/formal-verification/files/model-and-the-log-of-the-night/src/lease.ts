export interface LeaseState {
  readonly holder: string;
  readonly epoch: number;
}

export interface LeaseLog {
  write(event: { op: string; worker: string } & LeaseState): void;
}

/** The lease in the shared store. The store applies one call after the other. */
export function createLease(log: LeaseLog) {
  let holder = "";
  let epoch = 0;
  const note = (op: string, worker: string) => log.write({ op, worker, holder, epoch });
  return {
    acquire(worker: string): number | undefined {
      if (holder !== "") return undefined;
      holder = worker;
      epoch += 1;
      note("acquire", worker);
      return epoch;
    },
    release(worker: string): void {
      if (holder === "") return;
      holder = "";
      note("release", worker);
    },
    expire(): void {
      if (holder === "") return;
      const gone = holder;
      holder = "";
      note("expire", gone);
    },
  };
}
