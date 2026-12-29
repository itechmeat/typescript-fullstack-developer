/**
 * Loaded into the server of a work before its own code, so that a check can move its clock. The
 * file CLOCK_FILE holds the milliseconds that the clock is ahead. Date, performance, Bun.nanoseconds and
 * Temporal follow it, and so do timers of a second and more. The clock of SQLite does not.
 */
import { readFileSync } from "node:fs";

const file = process.env["CLOCK_FILE"] ?? "";
const RealDate = Date;
const realNow = RealDate.now.bind(RealDate);
const realTimeout = globalThis.setTimeout;
const realInterval = globalThis.setInterval;
const LONG = 1000;

let ahead = 0;
const look = () => {
  ahead = Number(readFileSync(file, "utf8")) || 0;
};
look();
realInterval(look, 10).unref();

const now = () => realNow() + ahead;

/* oxlint-disable typescript/no-unsafe-type-assertion -- it stands in for functions of the platform and gives their arguments on */
globalThis.Date = new Proxy(RealDate, {
  construct: (target, given: unknown[], self) =>
    Reflect.construct(target, given.length === 0 ? [now()] : given, self) as object,
  apply: () => new RealDate(now()).toString(),
  get: (target, key, self) => (key === "now" ? now : (Reflect.get(target, key, self) as unknown)),
});

const elapsed = performance.now.bind(performance);
performance.now = () => elapsed() + ahead;
const nanoseconds = Bun.nanoseconds.bind(Bun);
Bun.nanoseconds = () => nanoseconds() + ahead * 1e6;

const instant = () => Temporal.Instant.fromEpochMilliseconds(now());
const here = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;
Object.assign(Temporal.Now, {
  instant,
  zonedDateTimeISO: (zone = here()) => instant().toZonedDateTimeISO(zone),
  plainDateTimeISO: (zone = here()) => instant().toZonedDateTimeISO(zone).toPlainDateTime(),
  plainDateISO: (zone = here()) => instant().toZonedDateTimeISO(zone).toPlainDate(),
  plainTimeISO: (zone = here()) => instant().toZonedDateTimeISO(zone).toPlainTime(),
});

type Run = (...given: unknown[]) => void;
/** A long timer looks at the moved clock instead of waiting by the real one. */
const timer =
  (real: (run: Run, ms?: number, ...given: unknown[]) => unknown, again: boolean) =>
  (run: Run, ms = 0, ...given: unknown[]): unknown => {
    if (ms < LONG) return real(run, ms, ...given);
    let due = now() + ms;
    const id = realInterval(() => {
      if (now() < due) return;
      if (again) due = now() + ms;
      else clearInterval(id);
      run(...given);
    }, 20);
    return id;
  };
Object.assign(globalThis, {
  setTimeout: Object.assign(timer(realTimeout as never, false), realTimeout),
  setInterval: Object.assign(timer(realInterval as never, true), realInterval),
});
