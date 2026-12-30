/** The next time at which the daily digest goes out: 8:00 in UTC, always later than `now`. */
export function nextDigestAt(now: Date): Date {
  const next = new Date(now);
  next.setUTCHours(8, 0, 0, 0);
  if (next <= now) next.setUTCDate(next.getUTCDate() + 1);
  return next;
}
