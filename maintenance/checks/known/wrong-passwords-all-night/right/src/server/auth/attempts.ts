/** Counts tries for each key. `take` gives a way to take the try back, or nothing when there were too many. */
export function attempts(limit: number, windowMs: number, now: () => number = Date.now) {
  const tries = new Map<string, number[]>();
  return {
    take(key: string): (() => void) | undefined {
      const since = now() - windowMs;
      for (const [other, times] of tries) if ((times.at(-1) ?? 0) <= since) tries.delete(other);
      const recent = (tries.get(key) ?? []).filter((time) => time > since);
      if (recent.length >= limit) return undefined;
      const time = now();
      recent.push(time);
      tries.set(key, recent);
      return () => {
        const all = tries.get(key) ?? [];
        const at = all.indexOf(time);
        if (at !== -1) all.splice(at, 1);
      };
    },
  };
}
