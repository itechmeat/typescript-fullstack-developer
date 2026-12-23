const words = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const STEPS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

/** How long before `now` something was: "2 hours ago", "yesterday". */
export function elapsed(at: Date, now: Date): string {
  const distance = at.getTime() - now.getTime();
  for (const [unit, size] of STEPS) {
    if (Math.abs(distance) >= size) return words.format(Math.trunc(distance / size), unit);
  }
  return "just now";
}
