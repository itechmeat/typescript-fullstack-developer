export interface Progress {
  readonly done: number;
  readonly total: number;
  readonly state: "running" | "finished" | "failed";
}

type Listener = (progress: Progress) => void;

interface Job {
  progress: Progress;
  readonly listeners: Set<Listener>;
}

const jobs = new Map<string, Job>();

export function startImport(rows: readonly string[], store: (row: string) => Promise<void>) {
  const id = crypto.randomUUID();
  const job: Job = {
    progress: { done: 0, total: rows.length, state: "running" },
    listeners: new Set(),
  };
  jobs.set(id, job);
  const publish = (progress: Progress) => {
    job.progress = progress;
    for (const listener of job.listeners) listener(progress);
  };
  void (async () => {
    try {
      for (const row of rows) {
        await store(row);
        publish({ ...job.progress, done: job.progress.done + 1 });
      }
      publish({ ...job.progress, state: "finished" });
    } catch (error) {
      console.error("import failed", id, error);
      publish({ ...job.progress, state: "failed" });
    }
  })();
  return id;
}

export const progressOf = (id: string) => jobs.get(id)?.progress;

/** Calls the listener for each change from now on. Returns the function that ends it. */
export function watch(id: string, listener: Listener) {
  const job = jobs.get(id);
  job?.listeners.add(listener);
  return () => job?.listeners.delete(listener);
}
