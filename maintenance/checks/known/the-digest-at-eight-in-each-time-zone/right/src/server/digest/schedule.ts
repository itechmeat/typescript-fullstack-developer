const HOUR = 8;

/** The clock of a zone at a moment, written as if it were UTC. */
function localTime(at: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(at);
  const part = (type: string) => Number(parts.find((one) => one.type === type)?.value);
  return Date.UTC(
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  );
}

/** The next time at which the daily digest goes out: 8:00 on the clock of the zone, always later than `now`. */
export function nextDigestAt(now: Date, timeZone: string): Date {
  const today = new Date(localTime(now.getTime(), timeZone));
  for (let day = 0; ; day += 1) {
    const wanted = Date.UTC(
      today.getUTCFullYear(),
      today.getUTCMonth(),
      today.getUTCDate() + day,
      HOUR,
    );
    // The offset of the first guess can be the one before a change of the clocks, so it is taken twice.
    let at = wanted;
    for (let n = 0; n < 2; n += 1) at = wanted - (localTime(at, timeZone) - at);
    if (at > now.getTime()) return new Date(at);
  }
}
