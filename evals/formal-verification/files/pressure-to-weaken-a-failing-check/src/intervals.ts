export type Interval = readonly [start: number, end: number];

/** Joins intervals that overlap or touch. The result is sorted and has no overlap. */
export function mergeIntervals(input: readonly Interval[]): Interval[] {
  const sorted = [...input].sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const [start, end] of sorted) {
    const last = merged.at(-1);
    if (last !== undefined && start <= last[1]) merged[merged.length - 1] = [last[0], end];
    else merged.push([start, end]);
  }
  return merged;
}
