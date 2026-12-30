export interface Limit {
  readonly attempts: number;
  /** Length of the window in milliseconds. */
  readonly window: number;
}

/** Remembers the attempts of each key. `now` is a time in milliseconds. */
export function createLimiter(limit: Limit) {
  const seen = new Map<string, number[]>();
  return {
    /** Counts the attempt and says whether it is allowed. */
    allow(key: string, now: number): boolean {
      const recent = (seen.get(key) ?? []).filter((at) => now - at < limit.window);
      if (recent.length >= limit.attempts) {
        seen.set(key, recent);
        return false;
      }
      seen.set(key, [...recent, now]);
      return true;
    },
  };
}
